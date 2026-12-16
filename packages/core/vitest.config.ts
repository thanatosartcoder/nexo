import { defineConfig } from 'vitest/config';

// Orchestrator tests drive real git (worktrees, merges): on a busy machine they need more than 5 s.
export default defineConfig({ test: { testTimeout: 20_000 } });
