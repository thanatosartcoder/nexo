English · [Español](ESTADO.md)

# Project status

A phase list for Nexo (formerly "Hub IA") and what was verified when each one was closed. The detail of each phase is in the plans under [`docs/`](.) and the decisions under [`docs/decisions/`](decisions/). Those internal documents are still written in Spanish.

- [x] Phase 0: design system, shell, Map (clay city) and Kanban with simulated data, plus the switch notice with Undo
- [x] Phase 1 (acceptance verified with real CLIs: Claude → Gemini):
  - [x] Claude Code adapter
  - [x] Context Hub MCP (6 tools, hybrid search, CONTEXT.md sync)
  - [x] Orchestrator, worktrees, Pass the baton (*Pasar la posta*), `usage_events`, real quota
  - [x] Detail panel with terminal
  - [x] Antigravity CLI adapter (`agy acp`), replacing Gemini CLI on individual plans
  - [x] The desktop app launches and supervises the orchestrator (picks the folder, restarts, closes with the app)
- [x] Phase 2 (acceptance verified live: simulate 95% → notice → automatic switch after 6 s → Claude continues with the context → Undo):
  - [x] Router: heuristics + cheap classifier, editable table in Settings, quota-based selection
  - [x] Quota projection with effort-based messages, popover and Quotas screen
  - [x] Provider switch with a 6 s notice, Stay and Undo; additional-usage (overage) notice
  - [x] Menu bar / tray icon with the quota view
  - [x] Drag-and-drop Kanban
- [x] Phase 3 (acceptance verified live: "Full feature" end to end on a test repo, each node advancing on the canvas, diff and merge):
  - [x] Workflows in `.hub/flujos/*.yaml` with zod validation (errors with line numbers), watcher and the 4 templates
  - [x] Step-by-step execution with handoff, per-step fallback, budgets (80% warning, 100% pause or fallback), pause/resume/cancel
  - [x] Manual, by-level and scheduled (cron) triggers; PR and Arena come later
  - [x] Workflow editor (steps, YAML, triggers, budget, options) and generation from a description
  - [x] Agent canvas with React Flow: palette, nodes, Context Hub, token timeline and inspector; live view
  - [x] Worktree diff, merge (`--no-ff`) or discard
  - [x] Safe commands for agents (editable list in Settings, ADR-0008)
- [x] Phase 4 (acceptance verified live: a real workflow in `src/usuarios` added a floor, "+120 XP" and the "Primer piso" (first floor) achievement with its statue):
  - [x] `@hub/city`: modules, LOC, churn, import graph, force-directed grid layout, stable positions in `city_buildings`
  - [x] The city recomputes when files or branches change; streets = imports; "Reorganize the city"
  - [x] `@hub/gamification`: XP for efficiency only (never for tokens), levels, ranks, streaks, 8 achievements, weekly goals, cosmetics
  - [x] Achievements screen; statue, fountain, park, viewpoint, drone, skyline, crown, night mode and golden hard hat on the map
  - [x] Arena: 2–3 models in parallel in their own worktrees, side-by-side comparison and winner selection; also available as a workflow step
- [x] Phase 5 · Quota and money savings: per-provider budget, quota-based queue, reusing earlier work, weekly report and cost/quality per role ([PLAN-2](PLAN-2.md), ADR-0017, ADR-0018)
- [x] Phase 6 · Workflows and agents: live per-step model, human approval, conditions and retry, parallel steps, export/import, triggers by commit and by CI failure ([PLAN-2](PLAN-2.md), ADR-0019)
- [x] Phase 7 · Code and git: clean up worktrees, open the worktree, tests as a traffic light, conflict-resolution agent, PR review as a local draft ([PLAN-2](PLAN-2.md), ADR-0020)
- [x] Phase 8 · Context Hub: memory explorer, import documents, per-module memory ([PLAN-2](PLAN-2.md), ADR-0021)
- [x] Phase 9 · Usage experience: notifications, ⌘K palette, menu bar icon, several repos at once ([PLAN-2](PLAN-2.md), ADR-0022, ADR-0023)
- [x] Living city and exploration: heat map, building search, cars, GPU-saving mode, 6 themes and entering a building ([PLAN-3-DRILLDOWN](PLAN-3-DRILLDOWN.md), ADR-0024)
- [x] Phase 10 · Smart city: language breakdown, impact X-ray, map layers, minimap and "Follow agent" ([PLAN-4](PLAN-4.md))
- [x] Phase 11 · Real agent control: live command approval, checklists in tasks, workflow from `CLAUDE.md`, importing Jira / GitHub Issues / Linear tickets ([PLAN-4](PLAN-4.md))
- [x] Phase 12 · Lightweight IDE: split/unified diff with comments to the agent and a terminal per worktree ([PLAN-4](PLAN-4.md))
- [x] Phase 13 · Quota analytics and workspace profiles ([PLAN-4](PLAN-4.md))
- [x] Phase 14 · Native desktop: global quick capture, actionable notifications and sounds, onboarding and Doctor ([PLAN-4](PLAN-4.md))
- [x] Phase 15 · GitHub PR and CI panel through `gh` ([design](superpowers/specs/2026-12-15-github-prs-ci-panel-design.md))
- [x] Phase 16 · Library of reusable prompts and rules ([design](superpowers/specs/2026-12-17-prompts-and-rules-library-design.md))
- [x] Phase 17 · Code graph per building: key files for agents and the `key_files`, `find_files`, `related_files` MCP tools ([design](superpowers/specs/2026-12-17-code-graph-design.md))
- [x] Phase 17b · Building plan: Constellation and Floor plan views ([design](superpowers/specs/2026-12-17-building-plan-design.md))
- [x] Phase 18 · English UI: the whole interface, the tray and menu, and every core message in English and Spanish; follows the system language and can be changed in Settings → Language. Built-in workflow templates follow the UI language, text written for agents is in English, and a strict `check:i18n` keeps untranslated text out ([design](superpowers/specs/2026-12-18-i18n-english-design.md))
- [x] Phase 19 · Model priority and local AI: ordered priority chains per level (1–5 models, strict order, restore defaults, live "would use now" preview), local OpenAI-compatible provider (Ollama, LM Studio) as an OpenCode agent and for internal work, connection test with machine-aware estimates and recommended models, dynamic Gemini models from `agy models`, and new Doctor checks ([design](superpowers/specs/2026-12-26-model-priority-and-local-ai-design.md))
- [x] Phase 20 · Settings by section and Lumi: Settings split into 7 sections with a vertical sidebar; Lumi, the octopus mascot, floating in a corner (draggable to any corner, minimizable, lifts out of the way on the PRs screen), with notification bubbles, a status panel, a "First steps" checklist with celebrations, empty-state poses and a 3D appearance in the city; Welcome 2.0 on first launch (6 animated steps: hello, feature stories, AI orbit with priority presets, project mini-city, quick setup with live theme and language picker, first step with starter ideas); first exploration of a repository with starter suggestions (StarterCard); welcome and checklist texts in lazily loaded i18n namespaces; the PR screen no longer overflows the window with many CI checks ([design](superpowers/specs/2026-12-27-settings-sections-and-lumi-design.md)). Verified: desktop tests 355, 14/14 turbo tasks. Size budgets: CSS 89301 B (hard limit 90 kB); eager index + Lumi chunk 167976 B against a 168000 B cap, raised during the phase from 164.2 kB to 168 kB by ruling (hard limit 450 kB). Reopen the welcome with `localStorage.removeItem('nexo:onboarding-seen')` on a repo with no tasks.
  - Deferred or parked: Lumi's art polish (success arms, sleeping pose, tentacle posing), tentacle aiming during the 3D hand-off, the welcome reveal firing unseen on the Connect-an-AI path, the story timer restarting in full on resume, a user-confirmed switch also showing a bubble, bubbles not reachable by keyboard, and a list of minors (full list in the spec's implementation notes, §11).
- [x] Phase 21 · Brand knot and theme sweep: one brand mark, the knot (app icon on bronze, tray and in-app logo, with a theme-aware accent); the welcome opens with the knot drawing itself, a spark that becomes Lumi, the spark travelling through the steps and a closing pulse on the logo (it also plays with the mascot off); text colours per theme; terminals, agent canvas and the city's buildings, roofs, streets, minimap and glows follow the theme; toolbar groups wrap instead of overlapping; city labels never stack; Lumi's panel always fits the window; the 3D City is now lazy-loaded ([design](superpowers/specs/2026-12-27-brand-knot-design.md)). Verified: desktop tests 393, 14/14 turbo tasks. Size budgets: CSS 89788 B against the 90000 B cap, very little headroom left; eager index + Lumi chunk 138990 B against a 168500 B cap (set by ruling for this phase), down because the City is no longer eager through MapScreen (hard limit 450 kB).
  - Deferred or parked: the Logo test does not check the per-theme CSS vars; the `make` helper in `welcomeLogic.test.ts` is still `as never`; the MiniCity `started` ref is set on empty data or under StrictMode; the label pass allocates a closure, a sort and a Set per frame (about 50 labels, rendered frames only); espresso roads are slightly lighter than before.
- [x] Phase 22 · Lumi aware and auto mode: Lumi says what matters on each screen (on the PRs screen, one message about the PR you open, once per PR state and remembered across restarts; tasks awaiting approval, quotas, flows, city impact) and how much she talks is configurable; errors (failed CI, failed task, failed tests, merge conflicts) carry a "Send to an agent" button through the new `automation.fix` command, and the agent fixes them in its isolated worktree and stops at "In review" (it never pushes, merges or comments on GitHub); optional auto mode, off by default, with a switch per error kind, a daily cap per repo (default 3), scope (my PRs or all), a loop guard and a quota check; new settings section "Lumi & automation" ([design](superpowers/specs/2026-12-27-lumi-aware-design.md)). Verified: core tests 313 (1 skipped), desktop tests 502, 24/24 turbo tasks. Size budgets: CSS 89788 B, unchanged, against the 90000 B cap; eager index + Lumi chunk 139367 B against a 168500 B cap (hard limit 450 kB). The shared `store-*.js` chunk loaded at startup grew from 44972 B to about 51429 B: the screen summaries stay eager because loading them lazily would make the bubble order asynchronous.
  - Deferred or parked: a dirty PR worktree committed as `beforeConflicts` stays on `hub/<task>` even after a clean merge; `fixPrConflicts` does not check `openWorkflowFor` and a `startRun` throw leaves the merge half done (a retry recovers); `mergeAutomation` only validates `dailyCap`; the race test only covers the same tick; a task in `running` with no active run (a flow between steps) does not block; the CI path does not sync the PR worktree to the head and the fetch fallback may fast-forward to the local `headRef` branch; a cancelled PR-conflict fix leaves the merge open and a re-click resumes without a local-changes note; the per-kind loop guard history (superseded by the any-kind guard); `capReached` is not re-sent the same day after raising the cap and the seen-failures memory is not persisted across restarts; `autoPrHeads` is never pruned; a PR with no task is quota-checked at level 3; a `tests.failed` bubble offers the button even when the flow will retry; `lumiMergeable` keeps closed PR numbers until a repo switch; the failed-task bubble also shows on quota, unreachable or paused-flow failures; one bubble per `pr.listed`; merge-conflict toast plus bubble; automation bubbles from other repos are dropped; count-only keys (`tasks:review:n`, `prs:ci:<n>`) stay silent for the same count or a re-red; an evicted error bubble loses its screen sentence; ready-to-merge ignores `mergeStateStatus` CLEAN; PR sentences count all PRs, not only mine; same-family suppression can drop a startup red PR's screen sentence while an unrelated error bubble shows; a disabled Toggle has no visual state of its own; the `LumiSection` test mocks call Pill/TextInput as plain functions; `IconRail.tsx` and `PrCiPipeline.tsx` still inline the failed-check predicate.
  - Known limits: the daily cap is per repo (N repos give N times the cap); "never push" is enforced by the core, but for the agent CLI it relies on the prompt and the CLI's own permission settings.

## Pending

- Tested packaging on Linux and Windows support (see [PACKAGING.md](PACKAGING.md)).
- "Night autopilot mode" and per-task budget (backlog in [PLAN-4](PLAN-4.md)).
