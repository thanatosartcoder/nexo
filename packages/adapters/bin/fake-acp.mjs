#!/usr/bin/env node
// Fake `agy` for adapter tests. `acp` speaks a scripted ACP session:
//   FAKE_ACP_FIXTURE  JSONL script replayed on session/prompt. Each line is one of
//                     {"update": {...}}       → session/update notification
//                     {"permission": {...}}   → session/request_permission request (waits for the reply)
//                     {"request": {"method", "params"}} → any other agent→client request (waits for the reply)
//                     {"result": {...}}       → session/prompt response
//                     {"error": {...}}        → session/prompt error response
//                     {"hang": true}          → stop replaying until session/cancel
//                     {"next": true}          → end this turn (end_turn); the next prompt resumes after it
//   FAKE_ACP_LOG      file receiving every message the client sent (JSONL)
//   FAKE_ACP_FAIL_NEW error message for session/new (e.g. not signed in)
//   FAKE_ACP_ENV      names of env vars to record in the log as {"env": {...}} at start
// `models` prints FAKE_MODELS (a file), like `opencode models`.
// `-p /usage --output-format json` prints FAKE_USAGE (a file) or exits 1.
import { appendFileSync, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const argv = process.argv.slice(2);
if (argv[0] === '--version') { console.log('0.0.0-fake'); process.exit(0); }
if (argv[0] === '-p') {
  if (!process.env.FAKE_USAGE) process.exit(1);
  process.stdout.write(readFileSync(process.env.FAKE_USAGE, 'utf8'));
  process.exit(0);
}
if (argv[0] === 'models') {
  if (!process.env.FAKE_MODELS) process.exit(1);
  process.stdout.write(readFileSync(process.env.FAKE_MODELS, 'utf8'));
  process.exit(0);
}
if (argv[0] !== 'acp') process.exit(2);

const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
const log = (m) => process.env.FAKE_ACP_LOG && appendFileSync(process.env.FAKE_ACP_LOG, JSON.stringify(m) + '\n');
const SID = 'sess-fake-1';
if (process.env.FAKE_ACP_ENV) log({ env: Object.fromEntries(process.env.FAKE_ACP_ENV.split(',').map((k) => [k, process.env[k]])) });
const script = process.env.FAKE_ACP_FIXTURE
  ? readFileSync(process.env.FAKE_ACP_FIXTURE, 'utf8').replaceAll('/WT', JSON.stringify(process.cwd()).slice(1, -1)).split('\n').filter(Boolean).map((l) => JSON.parse(l))
  : [];
let reqId = 1000;
const waiting = new Map();
let onCancel;

let pos = 0;
async function replay(promptId) {
  while (pos < script.length) {
    const step = script[pos++];
    if (step.next) break;
    if (step.update) send({ method: 'session/update', params: { sessionId: SID, update: step.update } });
    else if (step.permission) {
      const id = ++reqId;
      const reply = new Promise((r) => waiting.set(id, r));
      send({ id, method: 'session/request_permission', params: { sessionId: SID, ...step.permission } });
      await reply;
    } else if (step.request) {
      const id = ++reqId;
      const reply = new Promise((r) => waiting.set(id, r));
      send({ id, method: step.request.method, params: { sessionId: SID, ...step.request.params } });
      await reply;
    } else if (step.hang) {
      await new Promise((r) => (onCancel = r));
      return send({ id: promptId, result: { stopReason: 'cancelled' } });
    } else if (step.error) return send({ id: promptId, error: step.error });
    else if (step.result) return send({ id: promptId, result: step.result });
    await new Promise((r) => setTimeout(r, 2));
  }
  send({ id: promptId, result: { stopReason: 'end_turn' } });
}

createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  log(m);
  if (m.method === undefined && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); return; }
  switch (m.method) {
    case 'initialize': return send({ id: m.id, result: { protocolVersion: 1, agentCapabilities: {} } });
    case 'session/new':
      if (process.env.FAKE_ACP_FAIL_NEW) return send({ id: m.id, error: { code: -32000, message: process.env.FAKE_ACP_FAIL_NEW } });
      return send({ id: m.id, result: { sessionId: SID } });
    case 'session/set_model': return send({ id: m.id, result: {} });
    case 'session/prompt': return void replay(m.id);
    case 'session/cancel': return onCancel?.();
  }
});
