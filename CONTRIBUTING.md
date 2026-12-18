# Contributing to Nexo

Thanks for wanting to help! This guide covers how to set up your environment, how we work with branches and pull requests, and what we check before merging.

Before starting something big (a new screen, an adapter, Windows support…), open an issue to discuss it. That avoids duplicated work or changes that don't fit the plan.

## 1. Set up your environment

Requirements: Node 22.13+, pnpm 11, stable Rust (1.92+) and, for the desktop app, the Tauri dependencies for your system (see [docs/PACKAGING.md](docs/PACKAGING.md)).

```bash
git clone https://github.com/thanatosartcoder/nexo.git
cd nexo
pnpm install
pnpm test && pnpm typecheck      # everything green before you touch anything
pnpm app                         # desktop app in development mode
```

To work only on the interface you don't need Rust: `pnpm --filter @hub/desktop dev` opens the UI at <http://localhost:1420> with a simulated orchestrator. More details in the [README](README.md#getting-started-development).

You don't need API keys or to spend quota for most changes: the tests use a simulated CLI and the UI has a simulated orchestrator.

## 2. Branches and pull requests

**`main` is protected.** Nobody (including the maintainer) can push directly to `main`. A GitHub rule prevents it, and in addition:

- every change goes in through a **pull request**;
- `push --force` on `main` is not allowed;
- `main` cannot be deleted.

The workflow is:

1. Fork the repo (or create a branch, if you have access) from an up-to-date `main`.
2. Name the branch after the type of change:

   | Prefix | For |
   |---|---|
   | `feat/…` | a new feature (`feat/linux-tray`) |
   | `fix/…` | a bug fix (`fix/plan-door-labels`) |
   | `docs/…` | documentation only (`docs/readme`) |
   | `refactor/…` | internal changes with no behavior change |
   | `perf/…` | performance improvements |
   | `test/…` | tests only |
   | `chore/…` | dependencies, configuration, scripts |

3. Open the pull request against `main` and fill in the template (checklist included).
4. Keep the PR small and focused on one thing. If it grows, split it.

## 3. Commits

- **In English**, using the *conventional commits* style the repo already follows: `type(scope): description in the imperative`.

  ```text
  feat(desktop): connect constellation doors to their files
  fix(core): only record run metrics module for eligible runs
  docs: add building plan design spec
  ```

  Usual scopes: `desktop`, `core`, `city`, `context-hub`, `db`, `shared`, `workflows`, `router`, `adapters`, `gamification`, `ui`.
- One commit per logical change; each commit should build and pass the tests if possible.
- **Sign off your commits** with `git commit -s` (see [section 7](#7-licensing-of-contributions)).

## 4. Language and code style

Rules from [AGENTS.md](AGENTS.md), which also apply to people:

- **Display name:** the app is called **Nexo**. Do not change the inherited internal paths (`~/.hub-ia`, `.hub/`, `hub/<task>` branches, `@hub/*` packages).
- **Language:** code, comments, commits and public documentation (README, contributing guide, templates) in **English**. The app UI is currently in Spanish; UI strings will move to i18n. Internal design documents under `docs/` may still be in Spanish.
- **Architecture:** before changing something structural, read `docs/SPEC.md`, the plans in `docs/` and the decisions in `docs/decisions/`. If you make a new architecture decision, add an ADR.
- Strict TypeScript; no new `any` without justification. Each package keeps its tests next to the code (`*.test.ts`).
- Add or update tests for the behavior you change.

## 5. Performance checklist (mandatory)

After any change to the UI, WebGL, state, IPC or the core, apply [docs/PERFORMANCE.md](docs/PERFORMANCE.md). In short:

- Popovers, menus and modals over the 3D map: `bg-panel-solid` + `animate-[menu-in_.11s_ease-out]`; never `animate-[pop_…]` or `backdrop-blur-*` on top of the `<Canvas>`.
- Stable Zustand selectors (`useHub`): no `s.foo ?? []` and no `.filter()`/`.map()` inside the selector; use `EMPTY` constants and `useMemo`.
- New screens and modals with `React.lazy`; heavy dependencies (> 100 kB) in deferred chunks.
- `React.memo` on repeated 3D nodes; no `new THREE.*` inside `useFrame` without memoizing.
- Frequent streams batched per frame; Tauri `invoke(...)` calls deduplicated; SQLite writes batched inside a transaction.
- Budgets: `dist/assets/index-*.js` **≤ 450 kB** (≤ 140 kB gzip), initial CSS ≤ 90 kB, 0 Vite chunk warnings.

Check with:

```bash
pnpm --filter @hub/desktop build   # check the size of index-*.js
pnpm test && pnpm typecheck
```

## 6. What we check in a pull request

- [ ] `pnpm test && pnpm typecheck` green.
- [ ] `pnpm --filter @hub/desktop build` with no warnings and within the budgets in [docs/PERFORMANCE.md](docs/PERFORMANCE.md) (state the size of `index-*.js` in the PR).
- [ ] Performance checklist reviewed.
- [ ] Code, comments and commits in English; any new UI text follows the current UI language (Spanish) until i18n lands.
- [ ] Screenshots or a GIF if anything visible changes.
- [ ] Documentation updated (README, `docs/`, ADR if applicable).
- [ ] Commits signed off with `Signed-off-by`.

## 7. Licensing of contributions

Nexo is released under the [PolyForm Noncommercial License 1.0.0](LICENSE). By submitting a pull request:

- you agree that your contribution is published under that same license, and that the maintainer may distribute it under it;
- you confirm that you wrote it or have the right to contribute it (no code copied under an incompatible license, and none from your employer without permission).

You confirm this by signing off each commit with `git commit -s`, which adds a line like this (in the style of the [Developer Certificate of Origin](https://developercertificate.org/)):

```text
Signed-off-by: Your Name <you@example.com>
```

If you forgot to sign off, fix it with `git commit --amend -s` (last commit) or `git rebase --signoff main` (the whole branch) and push the branch again.

## 8. Reporting bugs and suggesting ideas

Open an issue at <https://github.com/thanatosartcoder/nexo/issues> with:

- what you did, what you expected and what happened;
- operating system and version, Node version (`node -v`) and which AI CLIs you use (Claude Code, Antigravity, OpenCode);
- the output of **Doctor** (Settings → Run Doctor; *Ajustes → Ejecutar Doctor* in the UI) if it relates to CLIs or setup;
- the last lines of `~/.hub-ia/logs/core.log` and, if it is visual, a screenshot.

Check that the log contains no paths or names you don't want to publish.

For security issues (for example, anything that exposes the orchestrator token or allows running commands without approval), do not open a public issue: contact the maintainer directly through their GitHub profile.
