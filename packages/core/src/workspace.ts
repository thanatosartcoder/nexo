import { existsSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { newId, now, openDb, type GlobalDb, type HubDb } from '@hub/db';
import type { Embedder } from '@hub/context-hub';
import type { BrowserWindows } from './browser-session';
import { HubError, errorEvent, msg, noticeEvent, type HubCommand, type HubEvent, type HubSettings, type ProviderAdapter, type RepoRef, type Snapshot, type WorkspaceProfile } from '@hub/shared';
import { saveCatalog, savedCatalog, type CatalogData } from './catalog';
import { Orchestrator } from './orchestrator';
import { PromptLibrary, applyLibraryCommand, isLibraryCommand } from './prompt-library';
import { weeklyReportMulti } from './report';

/** Shared contract served over the local WebSocket bus (Orchestrator or Workspace). */
export interface CoreTarget {
  snapshot(): Snapshot;
  subscribe(listener: (e: HubEvent) => void): () => void;
  handle(cmd: HubCommand): Promise<void>;
  close(): void;
}

export interface WorkspaceConfig {
  /** Initial repository path (--repo). */
  initialRepo: string;
  /** Shared SQLite DB (~/.hub-ia/global.sqlite) for quotas, prices, shared settings and open repos. */
  globalDb: GlobalDb;
  /** Bundled Context Hub MCP server (packages/context-hub/dist/context-hub.mjs). */
  contextHubEntry: string;
  modelsDir?: string;
  adapters: ProviderAdapter[];
  embedder?: Embedder;
  worktrees?: boolean;
  watchCity?: boolean;
  switchCountdownMs?: number;
  quotaPollMs?: number;
  prPollMs?: number;
  commitPollMs?: number;
  ghBin?: string;
  /** Windows for browser steps, one set for the whole process (Fase 27). */
  browser?: BrowserWindows;
}

interface RepoEntry {
  path: string;
  name: string;
  db: HubDb;
  orchestrator: Orchestrator;
  unsub: () => void;
}

/**
 * Multi-repo Workspace (Plan 2, Fase 9.4, ADR-0022).
 * Hosts one Orchestrator per open repository inside a single core process:
 * - Quotas, quota history, model prices and router/UI settings are shared via globalDb.
 * - Tasks, runs, worktrees, flows and Context Hub stay isolated per repository.
 * - Weekly report and quota token projections aggregate across all open repositories.
 */
export class Workspace implements CoreTarget {
  private readonly entries = new Map<string, RepoEntry>();
  private readonly listeners = new Set<(e: HubEvent) => void>();
  private activePath: string;
  private pollTimer?: ReturnType<typeof setInterval>;
  private resetTimer?: ReturnType<typeof setInterval>;
  /** Saved repos still being opened after start-up, listed in the UI from the first snapshot. */
  private readonly pending = new Set<string>();
  /** Repos being opened right now, so two requests for the same one share the work. */
  private readonly opening = new Map<string, Promise<RepoEntry>>();
  /** Opening the other repos and refreshing the catalog after start-up; never rejects. */
  private background: Promise<void> = Promise.resolve();
  /** Last catalog read by any repo, or last session's until the CLIs answer. */
  private catalog?: CatalogData;
  private catalogRefresh?: Promise<void>;
  /** Bumped by every repo change: a switch that had to wait gives up if a newer one came. */
  private switchSeq = 0;
  private closed = false;
  /** One library for every open repo: it lives in global.sqlite (Plan 5, Fase 16). */
  readonly promptLibrary: PromptLibrary;

  constructor(private readonly cfg: WorkspaceConfig) {
    this.activePath = resolve(cfg.initialRepo);
    this.promptLibrary = new PromptLibrary(cfg.globalDb);
  }

  /**
   * Opens the active repo and returns, so the UI can connect. The other saved repos open afterwards
   * (see `settled`); models come from last session's list until the CLIs answer.
   */
  async init(): Promise<void> {
    const initial = resolve(this.cfg.initialRepo);
    if (!isDir(initial)) throw new HubError(msg('workspace.folderMissing', { path: initial }));
    const saved = this.savedRepos();
    const validSaved = saved.filter((r) => isDir(r.path));
    for (const stale of saved) {
      if (!isDir(stale.path)) {
        this.cfg.globalDb.prepare('DELETE FROM workspace_repos WHERE path = ?').run(stale.path);
      }
    }

    // If initialRepo was already part of the workspace, restore whichever repo was active last;
    // if initialRepo is brand new, make it active right away.
    const initialWasSaved = validSaved.some((r) => resolve(r.path) === initial);
    const savedActive = validSaved.find((r) => r.active)?.path;
    let active = initialWasSaved && savedActive ? resolve(savedActive) : initial;

    this.catalog = savedCatalog(this.cfg.globalDb, this.cfg.adapters);
    const fromLastSession = !!this.catalog;
    try {
      await this.openEntry(active);
    } catch (err) {
      if (active === initial) throw err;
      console.error(`hub workspace · could not open ${active}:`, err);
      active = initial;
      await this.openEntry(initial);
    }
    this.saveRepoRow(initial);
    this.setActiveRow(active);

    for (const p of [initial, ...validSaved.map((r) => resolve(r.path))]) if (!this.entries.has(p)) this.pending.add(p);
    if (fromLastSession) this.catalogRefresh = this.refreshSharedCatalog().finally(() => (this.catalogRefresh = undefined));
    this.background = this.finishStart();
  }

  /** Resolves when the work left for after start-up is done. */
  settled(): Promise<void> {
    return this.background;
  }

  private async finishStart(): Promise<void> {
    // One at a time: reading a city is CPU work and the UI is already talking to us.
    for (const p of [...this.pending]) {
      if (this.closed) return;
      if (!this.pending.has(p)) continue;
      try {
        await this.openEntry(p);
      } catch (err) {
        if (this.closed) return;
        console.error(`hub workspace · could not open ${p}:`, err);
        this.pending.delete(p);
        this.emit({ t: 'workspace.profiles', profiles: this.profiles(), repos: this.repos() });
      }
    }
    await this.catalogRefresh;
    if (!this.closed) this.startPolling();
  }

  /** Asks the CLIs once and gives the answer to every open repo. */
  private async refreshSharedCatalog(): Promise<void> {
    const entry = this.active();
    try {
      await entry.orchestrator.refreshCatalog();
    } catch (err) {
      if (!this.closed) console.warn(`[workspace] models: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }
    if (this.closed) return;
    for (const e of this.entries.values()) if (e !== entry && this.catalog) e.orchestrator.adoptCatalog(this.catalog);
    // The user moved to another repo meanwhile: its screen still shows the old list.
    if (entry.path !== this.activePath) this.emitSnapshot();
  }

  /** Single shared quota polling loop across the whole workspace. Starts with every repo open: quotas wake waiting tasks in all of them. */
  private startPolling(): void {
    const pollMs = this.cfg.quotaPollMs ?? 300_000;
    if (pollMs <= 0) return;
    void this.active().orchestrator.handle({ c: 'cli.refresh' }).catch(() => undefined);
    void this.active().orchestrator.pollQuotas().catch(() => undefined);
    this.pollTimer = setInterval(() => {
      void this.active().orchestrator.pollQuotas().catch(() => undefined);
    }, pollMs);
    this.pollTimer.unref?.();
    this.resetTimer = setInterval(() => {
      void this.checkQuotaResetsAll().catch(() => undefined);
    }, 60_000);
    this.resetTimer.unref?.();
  }

  private async checkQuotaResetsAll(): Promise<void> {
    await this.active().orchestrator.checkQuotaResets();
    for (const [p, entry] of this.entries) {
      if (p !== this.activePath) await entry.orchestrator.startWaiting().catch(() => undefined);
    }
  }

  private savedRepos(): { path: string; name: string; active: number }[] {
    return this.cfg.globalDb
      .prepare('SELECT path, name, active FROM workspace_repos ORDER BY added_at')
      .all() as { path: string; name: string; active: number }[];
  }

  private saveRepoRow(repoPath: string): void {
    this.cfg.globalDb
      .prepare('INSERT OR IGNORE INTO workspace_repos (path, name, added_at, active) VALUES (?, ?, ?, 0)')
      .run(repoPath, basename(repoPath), now());
  }

  private setActiveRow(repoPath: string): void {
    this.activePath = repoPath;
    this.cfg.globalDb.prepare('UPDATE workspace_repos SET active = CASE WHEN path = ? THEN 1 ELSE 0 END').run(repoPath);
  }

  private openEntry(repoPath: string): Promise<RepoEntry> {
    const resolved = resolve(repoPath);
    const existing = this.entries.get(resolved);
    if (existing) return Promise.resolve(existing);
    let opening = this.opening.get(resolved);
    if (!opening) {
      opening = this.open(resolved).finally(() => this.opening.delete(resolved));
      this.opening.set(resolved, opening);
    }
    return opening;
  }

  private async open(resolved: string): Promise<RepoEntry> {
    if (!isDir(resolved)) throw new HubError(msg('workspace.folderMissing', { path: resolved }));

    const dbPath = join(resolved, '.hub', 'hub.sqlite');
    const db = openDb(dbPath);
    const orchestrator = new Orchestrator({
      repoPath: resolved,
      db,
      globalDb: this.cfg.globalDb,
      tokensSince: (provider, since) => this.tokensSince(provider, since),
      profileAllowedCommands: () => this.profileCommandsFor(resolved),
      promptLibrary: this.promptLibrary,
      profileIdsForRepo: () => this.profileIdsFor(resolved),
      dbPath,
      contextHubEntry: this.cfg.contextHubEntry,
      modelsDir: this.cfg.modelsDir,
      adapters: this.cfg.adapters,
      embedder: this.cfg.embedder,
      worktrees: this.cfg.worktrees,
      watchCity: this.cfg.watchCity,
      switchCountdownMs: this.cfg.switchCountdownMs,
      // Workspace owns the single quota polling loop so CLIs are never polled N times.
      quotaPollMs: 0,
      prPollMs: this.cfg.prPollMs,
      commitPollMs: this.cfg.commitPollMs,
      ghBin: this.cfg.ghBin,
      browser: this.cfg.browser,
      startCatalog: () => this.catalog,
      onCatalog: (data) => {
        if (this.closed) return;
        this.catalog = data;
        saveCatalog(this.cfg.globalDb, data);
      },
      catalogReady: () => this.catalogRefresh,
    });

    try {
      await orchestrator.init();
      if (this.closed) throw new Error('the workspace closed while opening the repository');
    } catch (err) {
      orchestrator.close();
      db.close();
      throw err;
    }

    const name = basename(resolved);
    const unsub = orchestrator.subscribe((e) => this.onOrchestratorEvent(resolved, name, e));
    const entry: RepoEntry = { path: resolved, name, db, orchestrator, unsub };
    this.entries.set(resolved, entry);
    this.pending.delete(resolved);
    // The CLIs may have answered while this repo was opening.
    if (this.catalog) orchestrator.adoptCatalog(this.catalog);
    return entry;
  }

  private onOrchestratorEvent(repoPath: string, name: string, e: HubEvent): void {
    // Global quota recovery in one repo wakes waiting tasks/flows in all other open repos.
    if (e.t === 'quota.updated' && !e.window.stale && e.window.usedPct < 90) {
      for (const [p, entry] of this.entries) {
        if (p !== repoPath) void entry.orchestrator.startWaiting().catch(() => undefined);
      }
    }

    if (repoPath === this.activePath) {
      this.emit(e);
      return;
    }

    // Inactive repo: forward only global events so active UI repo state is never polluted. The route preview is
    // left out: it belongs to the active repo, which re-emits it after settings, quota and catalog changes.
    if (e.t === 'quota.updated' || e.t === 'forecast.updated') {
      this.emit(e);
    } else if (e.t === 'settings.updated') {
      this.emit({ ...e, settings: this.withActiveRepoSettings(e.settings) });
    } else if (e.t === 'notice') {
      this.emit({ ...e, repo: name });
    } else if (e.t === 'automation.result' || e.t === 'automation.launched' || e.t === 'automation.capReached' || e.t === 'automation.skipped') {
      // The automatic mode runs in every open repo; the desktop must hear its launches wherever they happen.
      this.emit({ ...e, repoPath: e.repoPath ?? repoPath });
    } else if (e.t === 'workflow.finished') {
      this.emit(noticeEvent('info', msg('workspace.flowFinished', { repo: name, flow: e.slug })));
    }
  }

  /** Settings reported by an inactive repo: the shared values stay, the per-repository ones are the active repo's. */
  private withActiveRepoSettings(reported: HubSettings): HubSettings {
    const { testCommand: _test, browser: _browser, ...shared } = reported;
    const { testCommand, browser } = this.active().orchestrator.routing.settings();
    return { ...shared, ...(testCommand ? { testCommand } : {}), ...(browser ? { browser } : {}) };
  }

  /** A new snapshot carries no route preview, so the active repo's one follows it. */
  private emitSnapshot(): void {
    this.emit({ t: 'snapshot', snapshot: this.snapshot() });
    this.emit({ t: 'routing.preview', preview: this.active().orchestrator.routing.routePreview() });
  }

  private emit(e: HubEvent): void {
    for (const l of this.listeners) l(e);
  }

  /** Sums provider tokens since an epoch across all open repos for accurate quota projections. */
  tokensSince(provider: string, since: number): number {
    let total = 0;
    for (const entry of this.entries.values()) total += entry.orchestrator.localTokensSince(provider, since);
    return total;
  }

  active(): RepoEntry {
    const entry = this.entries.get(this.activePath) ?? [...this.entries.values()][0];
    if (!entry) throw new HubError(msg('workspace.noRepoOpen'));
    return entry;
  }

  /** Direct access to an open repo's Orchestrator (tests and diagnostics). */
  orchestratorFor(repoPath: string): Orchestrator | undefined {
    return this.entries.get(resolve(repoPath))?.orchestrator;
  }

  /** Lists saved workspace profiles from ~/.hub-ia/global.sqlite (Plan 4, Fase 13.2). */
  profiles(): WorkspaceProfile[] {
    const rows = this.cfg.globalDb
      .prepare('SELECT id, name, color, repos_json, allowed_commands_json, favorite_flows_json FROM workspace_profiles ORDER BY name')
      .all() as {
      id: string;
      name: string;
      color: string | null;
      repos_json: string;
      allowed_commands_json: string;
      favorite_flows_json: string;
    }[];
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      ...(r.color ? { color: r.color } : {}),
      repos: parseJsonArray(r.repos_json),
      allowedCommands: parseJsonArray(r.allowed_commands_json),
      favoriteFlows: parseJsonArray(r.favorite_flows_json),
    }));
  }

  /** Safe commands inherited by `repoPath` from any profile it belongs to. */
  profileCommandsFor(repoPath: string): string[] {
    const resolved = resolve(repoPath);
    const out = new Set<string>();
    for (const p of this.profiles()) {
      if (p.repos.some((r) => resolve(r) === resolved)) {
        for (const cmd of p.allowedCommands ?? []) {
          const clean = cmd.trim();
          if (clean) out.add(clean);
        }
      }
    }
    return [...out];
  }

  /** Profiles `repoPath` belongs to, for profile-scoped rules and prompts. */
  profileIdsFor(repoPath: string): string[] {
    const resolved = resolve(repoPath);
    return this.profiles()
      .filter((p) => p.repos.some((r) => resolve(r) === resolved))
      .map((p) => p.id);
  }

  saveProfile(input: {
    id?: string;
    name: string;
    color?: string;
    repos: string[];
    allowedCommands?: string[];
    favoriteFlows?: string[];
  }): WorkspaceProfile {
    const name = input.name.trim();
    if (!name) throw new HubError(msg('workspace.profileNameEmpty'));
    const id = input.id?.trim() || newId('prof');
    const repos = [...new Set(input.repos.map((r) => resolve(r)))];
    const allowedCommands = [...new Set((input.allowedCommands ?? []).map((c) => c.trim()).filter(Boolean))];
    const favoriteFlows = [...new Set((input.favoriteFlows ?? []).map((f) => f.trim()).filter(Boolean))];

    // Each repo belongs to at most one profile at a time so grouping stays clean.
    const others = this.profiles().filter((p) => p.id !== id);
    const repoSet = new Set(repos);
    this.cfg.globalDb.exec('BEGIN');
    try {
      for (const other of others) {
        const filtered = other.repos.filter((r) => !repoSet.has(resolve(r)));
        if (filtered.length !== other.repos.length) {
          this.cfg.globalDb
            .prepare('UPDATE workspace_profiles SET repos_json = ?, updated_at = ? WHERE id = ?')
            .run(JSON.stringify(filtered), now(), other.id);
        }
      }
      this.cfg.globalDb
        .prepare(
          `INSERT INTO workspace_profiles (id, name, color, repos_json, allowed_commands_json, favorite_flows_json, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET name = excluded.name, color = excluded.color,
             repos_json = excluded.repos_json, allowed_commands_json = excluded.allowed_commands_json,
             favorite_flows_json = excluded.favorite_flows_json, updated_at = excluded.updated_at`,
        )
        .run(id, name, input.color ?? null, JSON.stringify(repos), JSON.stringify(allowedCommands), JSON.stringify(favoriteFlows), now());
      this.cfg.globalDb.exec('COMMIT');
    } catch (err) {
      this.cfg.globalDb.exec('ROLLBACK');
      throw err;
    }

    const profiles = this.profiles();
    const saved = profiles.find((p) => p.id === id)!;
    this.emit({ t: 'workspace.profiles', profiles, repos: this.repos() });
    return saved;
  }

  deleteProfile(profileId: string): void {
    this.cfg.globalDb.prepare('DELETE FROM workspace_profiles WHERE id = ?').run(profileId);
    this.emit({ t: 'workspace.profiles', profiles: this.profiles(), repos: this.repos() });
  }

  repos(): RepoRef[] {
    const profileByRepo = new Map<string, WorkspaceProfile>();
    for (const p of this.profiles()) {
      for (const r of p.repos) profileByRepo.set(resolve(r), p);
    }
    // Same order while the rest of the repos open: as they were added, whichever is ready first.
    const order = new Map(this.savedRepos().map((r, i) => [r.path, i]));
    const rank = (p: string) => order.get(p) ?? order.size;
    const paths = [...new Set([...this.entries.keys(), ...this.pending])].sort((a, b) => rank(a) - rank(b));
    return paths.map((path) => {
      const prof = profileByRepo.get(path);
      return {
        path,
        name: basename(path),
        active: path === this.activePath,
        runningCount: this.entries.get(path)?.orchestrator.activeCount ?? 0,
        ...(prof ? { profileId: prof.id, profileName: prof.name, profileColor: prof.color } : {}),
      };
    });
  }

  snapshot(): Snapshot {
    return {
      ...this.active().orchestrator.snapshot(),
      repos: this.repos(),
      profiles: this.profiles(),
      rules: this.promptLibrary.listRules(),
      prompts: this.promptLibrary.listPrompts(),
    };
  }

  subscribe(listener: (e: HubEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async addRepo(repoPath: string): Promise<void> {
    const resolved = resolve(repoPath);
    const already = this.entries.has(resolved) || this.pending.has(resolved);
    const seq = ++this.switchSeq;
    const entry = await this.openEntry(resolved);
    this.saveRepoRow(resolved);
    if (seq !== this.switchSeq) {
      // The user chose another repo while this one opened: only list it.
      this.emit({ t: 'workspace.profiles', profiles: this.profiles(), repos: this.repos() });
      return;
    }
    if (resolved !== this.activePath) {
      this.entries.get(this.activePath)?.orchestrator.stopPrWatch();
    }
    this.setActiveRow(resolved);
    this.emitSnapshot();
    if (!already) {
      this.emit(noticeEvent('info', msg('workspace.repoAdded', { repo: entry.name })));
    }
  }

  async switchRepo(repoPath: string): Promise<void> {
    const resolved = resolve(repoPath);
    const seq = ++this.switchSeq;
    if (this.pending.has(resolved)) {
      await this.openEntry(resolved);
      if (seq !== this.switchSeq) return;
    }
    if (!this.entries.has(resolved)) throw new HubError(msg('workspace.repoNotOpen', { repo: resolved }));
    if (resolved === this.activePath) return;
    this.entries.get(this.activePath)?.orchestrator.stopPrWatch();
    this.setActiveRow(resolved);
    this.emitSnapshot();
  }

  removeRepo(repoPath: string): void {
    const resolved = resolve(repoPath);
    const entry = this.entries.get(resolved);
    if (!entry) throw new HubError(msg('workspace.repoNotOpen', { repo: resolved }));
    if (this.entries.size <= 1) throw new HubError(msg('workspace.lastRepo'));
    if (entry.orchestrator.activeCount > 0) {
      throw new HubError(msg('workspace.repoBusy', { repo: entry.name }));
    }

    entry.unsub();
    entry.orchestrator.close();
    entry.db.close();
    this.entries.delete(resolved);
    this.cfg.globalDb.prepare('DELETE FROM workspace_repos WHERE path = ?').run(resolved);

    if (this.activePath === resolved) {
      const next = [...this.entries.keys()][0]!;
      this.setActiveRow(next);
    }
    this.emitSnapshot();
    this.emit(noticeEvent('info', msg('workspace.repoRemoved', { repo: entry.name })));
  }

  async handle(cmd: HubCommand): Promise<void> {
    try {
      switch (cmd.c) {
        case 'hello':
          this.emitSnapshot();
          return;
        case 'workspace.addRepo':
          await this.addRepo(cmd.path);
          return;
        case 'workspace.switchRepo':
          await this.switchRepo(cmd.path);
          return;
        case 'workspace.removeRepo':
          // Closing one needs it open, and the rest too: the last one can't be removed.
          await this.background;
          this.removeRepo(cmd.path);
          return;
        case 'workspace.saveProfile':
          this.saveProfile(cmd.profile);
          return;
        case 'workspace.deleteProfile':
          this.deleteProfile(cmd.profileId);
          return;
        case 'task.create': {
          if (cmd.repoPath) {
            const path = resolve(cmd.repoPath);
            const target = this.pending.has(path) ? await this.openEntry(path) : this.entries.get(path);
            if (target && target.path !== this.activePath) {
              await target.orchestrator.handle({ ...cmd, repoPath: undefined });
              this.emit(noticeEvent('info', msg('workspace.taskCreated', { title: cmd.title.trim(), repo: target.name })));
              return;
            }
          }
          await this.active().orchestrator.handle(cmd);
          return;
        }
        case 'settings.update':
        case 'models.refresh':
          await this.active().orchestrator.handle(cmd);
          // The adapters are shared: when the active repo reloads its catalog, the others must follow.
          if (cmd.c === 'models.refresh' || cmd.patch.local !== undefined) await this.reloadInactiveCatalogs();
          // The automation settings are global: every repo's open-PR poll starts or stops with them.
          if (cmd.c === 'settings.update' && cmd.patch.automation !== undefined) {
            for (const [p, entry] of this.entries) if (p !== this.activePath) entry.orchestrator.syncAutomation();
          }
          return;
        case 'report.get': {
          // The report adds up every repo.
          await this.background;
          const active = this.active();
          const sources = [...this.entries.values()].map((e) => ({ name: e.name, db: e.db }));
          this.emit({
            t: 'report.ready',
            report: weeklyReportMulti(sources, (id) => active.orchestrator.modelRef(id), Date.now(), cmd.days ?? 7),
          });
          return;
        }
        default:
          if (isLibraryCommand(cmd)) {
            const res = applyLibraryCommand(this.promptLibrary, cmd);
            if (res.notice) this.emit(noticeEvent('info', res.notice));
            this.emit({ t: 'library.updated', rules: this.promptLibrary.listRules(), prompts: this.promptLibrary.listPrompts() });
            return;
          }
          await this.active().orchestrator.handle(cmd);
      }
    } catch (err) {
      this.emit(errorEvent(err));
    }
  }

  /** Reloads the catalog of every open repo but the active one, silently (only the active repo talks to the UI). */
  private async reloadInactiveCatalogs(): Promise<void> {
    for (const [p, entry] of this.entries) {
      if (p === this.activePath) continue;
      await entry.orchestrator.reloadCatalog().catch((err) => console.warn(`[workspace] catalog of ${entry.name}: ${err instanceof Error ? err.message : String(err)}`));
    }
  }

  async idle(): Promise<void> {
    await this.background;
    await Promise.all([...this.entries.values()].map((e) => e.orchestrator.idle()));
  }

  close(): void {
    this.closed = true;
    if (this.pollTimer) clearInterval(this.pollTimer);
    if (this.resetTimer) clearInterval(this.resetTimer);
    for (const entry of this.entries.values()) {
      entry.unsub();
      entry.orchestrator.close();
      entry.db.close();
    }
    this.entries.clear();
  }
}

function isDir(p: string): boolean {
  try {
    return existsSync(p) && statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function parseJsonArray(raw: string): string[] {
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}
