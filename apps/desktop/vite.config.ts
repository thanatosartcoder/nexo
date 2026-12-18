import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/**
 * Dev only: the browser UI gets the core token (ADR-0012) from the dev server,
 * read fresh on each request. Only same-origin requests get it, so other
 * websites cannot read it.
 */
function coreToken(): Plugin {
  const file = process.env.HUB_TOKEN_FILE ?? join(homedir(), '.hub-ia', 'core-token');
  return {
    name: 'hub-core-token',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__hub/token', (req, res) => {
        if (req.headers['sec-fetch-site'] !== 'same-origin') {
          res.statusCode = 403;
          return res.end();
        }
        try {
          res.setHeader('Cache-Control', 'no-store');
          res.end(process.env.HUB_TOKEN ?? readFileSync(file, 'utf8').trim());
        } catch {
          res.statusCode = 404;
          res.end();
        }
      });
    },
  };
}

// Tauri expects a fixed port and no screen clearing (https://v2.tauri.app/start/frontend/vite/).
export default defineConfig({
  plugins: [react(), tailwindcss(), coreToken()],
  clearScreen: false,
  server: { port: 1420, strictPort: true, watch: { ignored: ['**/src-tauri/**'] } },
  envPrefix: ['VITE_', 'TAURI_ENV_*'],
  build: {
    target: 'safari16',
    chunkSizeWarningLimit: 1600,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'vendor-three', test: /[\\/]node_modules[\\/](three|@react-three|postprocessing|n8ao|three-stdlib|maath|troika)/ },
            { name: 'vendor-flow', test: /[\\/]node_modules[\\/](@xyflow|d3-)/ },
            { name: 'vendor-xterm', test: /[\\/]node_modules[\\/]@xterm/ },
            { name: 'vendor-zod', test: /[\\/]node_modules[\\/]zod/ },
            { name: 'vendor-react', test: /[\\/]node_modules[\\/](react|react-dom|scheduler|zustand|lucide-react)/ },
          ],
        },
      },
    },
  },
});
