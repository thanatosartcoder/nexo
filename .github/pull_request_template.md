## What changes

<!-- Brief summary of the change and why. Link the issue if there is one: "Closes #123". -->

## How to test it

<!-- Steps to verify it by hand (test repo, simulated CLI, a specific screen…). -->

## Screenshots

<!-- Required if anything visible changes: before and after screenshots or a GIF. -->

## Checklist

- [ ] The branch comes from `main` and uses a prefix (`feat/`, `fix/`, `docs/`, `refactor/`, `perf/`, `test/`, `chore/`).
- [ ] `pnpm test && pnpm typecheck` pass.
- [ ] `pnpm --filter @hub/desktop build` has no warnings; `index-*.js` is within the budget in [docs/PERFORMANCE.md](../docs/PERFORMANCE.md) (≤ 450 kB). Current size: ___ kB.
- [ ] I reviewed the performance checklist (popovers without `pop`/`backdrop-blur` over the map, stable `useHub` selectors, `React.lazy` on new screens, batched SQLite transactions).
- [ ] Code, comments, commits and public docs are in English; any new UI text follows the current UI language (Spanish) until i18n lands.
- [ ] I added or updated tests for the behavior that changes.
- [ ] I updated the documentation (README, `docs/`, ADR if it is an architecture decision).
- [ ] All commits are signed off (`git commit -s`) and I agree that my contribution is published under the project license (PolyForm Noncommercial 1.0.0).
