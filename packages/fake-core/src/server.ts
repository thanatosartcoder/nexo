import { WebSocketServer } from 'ws';
import type { HubCommand } from '@hub/shared';
import { createFakeCore } from './core';

/** Standalone fake orchestrator over WebSocket, same protocol the real core will speak. */
const port = Number(process.env.HUB_PORT ?? 4317);
const core = createFakeCore();
const wss = new WebSocketServer({ host: '127.0.0.1', port });

core.subscribe((event) => {
  const frame = JSON.stringify(event);
  for (const client of wss.clients) if (client.readyState === client.OPEN) client.send(frame);
});

wss.on('connection', (socket) => {
  socket.on('message', (raw) => {
    try {
      core.send(JSON.parse(String(raw)) as HubCommand);
    } catch {
      // Ignore malformed commands.
    }
  });
});

console.log(`fake-core listening on ws://127.0.0.1:${port}`);
