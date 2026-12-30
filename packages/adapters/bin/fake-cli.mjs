#!/usr/bin/env node
// Fake provider CLI for integration tests: replays a recorded stream fixture.
//   FAKE_CLI_FIXTURE   path to a .jsonl file to print, one line at a time
//   FAKE_CLI_DELAY_MS  delay between lines (default 5)
//   FAKE_CLI_EXIT      exit code (default 0)
//   FAKE_CLI_ARGS_OUT  if set, writes the received argv as JSON there
//   FAKE_CLI_STDIN_OUT if set, writes what arrives through stdin there
//   FAKE_CLI_HANG      if "1", never exits after printing (for cancel tests)
//   FAKE_CLI_APPEND    relative path: appends "// <model>" to it in the cwd (worktree diff tests)
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
if (args[0] === '--version') {
  console.log('0.0.0 (fake-cli)');
  process.exit(0);
}
if (process.env.FAKE_CLI_ARGS_OUT) writeFileSync(process.env.FAKE_CLI_ARGS_OUT, JSON.stringify(args));
if (process.env.FAKE_CLI_STDIN_OUT) writeFileSync(process.env.FAKE_CLI_STDIN_OUT, readFileSync(0));

if (process.env.FAKE_CLI_APPEND) {
  const model = args[args.indexOf('--model') + 1] ?? 'model';
  appendFileSync(process.env.FAKE_CLI_APPEND, `// ${model}\n`);
}

const fixture = process.env.FAKE_CLI_FIXTURE;
const lines = fixture ? readFileSync(fixture, 'utf8').split('\n').filter(Boolean) : [];
const delay = Number(process.env.FAKE_CLI_DELAY_MS ?? 5);

for (const line of lines) {
  process.stdout.write(line + '\n');
  await new Promise((r) => setTimeout(r, delay));
}
if (process.env.FAKE_CLI_HANG === '1') {
  setTimeout(() => {}, 60_000); // Longer than any test, but a run nobody stopped must not live forever.
} else {
  process.stderr.write(process.env.FAKE_CLI_STDERR ?? '');
  process.exit(Number(process.env.FAKE_CLI_EXIT ?? 0));
}
