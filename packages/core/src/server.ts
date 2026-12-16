import type { IncomingMessage } from 'node:http';
import { WebSocketServer } from 'ws';
import type { HubCommand } from '@hub/shared';
import type { CoreTarget } from './workspace';
import { allowedOrigin, sameToken } from './token';

/**
 * Local WebSocket bus (ADR-0002). Binds to loopback only, and every connection
 * must come from the app's own origin and carry the core token (ADR-0012):
 * the agents it can launch run commands in the user's repos.
 */
export function serve(target: CoreTarget, port: number, token: string): WebSocketServer {
  const wss = new WebSocketServer({
    host: '127.0.0.1',
    port,
    verifyClient: ({ origin, req }: { origin?: string; req: IncomingMessage }) => {
      if (!allowedOrigin(origin)) return false;
      const given = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams.get('token');
      return sameToken(given, token);
    },
  });

  target.subscribe((event) => {
    const frame = JSON.stringify(event);
    for (const client of wss.clients) if (client.readyState === client.OPEN) client.send(frame);
  });

  wss.on('connection', (socket) => {
    socket.on('message', (raw) => {
      let cmd: HubCommand;
      try {
        cmd = JSON.parse(String(raw)) as HubCommand;
      } catch {
        return;
      }
      // hello is answered to this socket only; everything else is broadcast.
      if (cmd.c === 'hello') {
        socket.send(JSON.stringify({ t: 'snapshot', snapshot: target.snapshot() }));
        return;
      }
      void target.handle(cmd);
    });
  });

  return wss;
}
