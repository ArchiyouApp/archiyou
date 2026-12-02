import { defineConfig } from 'vite';
import path from 'node:path';
import { readFileSync } from 'node:fs';

// The editor's own package.json version is the single source of truth for the
// version shown in the UI (bump it with `pnpm version` in apps/editor). A CI or
// deploy script can override it per build with VITE_APP_VERSION, e.g. to append
// a git short-sha: VITE_APP_VERSION=0.1.0+a1b2c3d pnpm build.
const pkg = JSON.parse(readFileSync(path.resolve(import.meta.dirname, 'package.json'), 'utf8')) as { version: string };
const appVersion = process.env['VITE_APP_VERSION'] || pkg.version;

// What the sandbox page and its workers may do (plans/SAFE_EXEC.md §4): run code, start
// their own workers, load their own files, and make no request anywhere else. In
// production the server sets this for the whole sandbox site (Caddyfile); here the dev
// server sets it on the sandbox page and on its worker scripts (a worker takes its
// policy from its own script's response).
const SANDBOX_CSP_DEV = "default-src 'none'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval' blob:; worker-src 'self' blob:; "
  + "style-src 'unsafe-inline'; connect-src 'self' blob: data:; base-uri 'none'; form-action 'none'";

export default defineConfig(() => {
  // APP env var selects a single app for dev/build:
  //   APP=workspace pnpm build
  // When unset, all apps are included. There is currently one app; the
  // standalone `viewer` entry was removed in the open-source release cleanup
  // because it was a stub importing a `viewer-3d` component that was never
  // written. The real viewer lives in packages/ui/src/viewer/model-viewer.ts
  // and is used by the configurator route inside the workspace app.
  const app = process.env['APP'];

  const allInputs: Record<string, string> = {
    workspace: 'index.html',
    // The page scripts of other people run on, served from its own origin (src/sandbox)
    sandbox: 'sandbox.html',
  };

  // The sandbox belongs to the workspace app: it is built whenever that is
  const inputs = (app && app !== 'workspace') ? { [app]: allInputs[app] } : allInputs;

  return {
    // The repository's one .env, at the root, which also holds the server's secrets.
    // So the browser gets VITE_* and exactly SERVER_API_BASE_URL — never a SERVER_
    // prefix, which would put SERVER_JWT_SECRET and friends into the bundle.
    envDir: path.resolve(import.meta.dirname, '../..'),
    envPrefix: ['VITE_', 'SERVER_API_BASE_URL'],

    // Build-time constant; declared in src/vite-env.d.ts, read via settings.ts.
    define: {
      __APP_VERSION__: JSON.stringify(appVersion),
    },

    // WASM files served as assets; consumers use `?url` imports
    assetsInclude: ['**/*.wasm'],

    build: {
      target: 'es2022',
      rollupOptions: {
        input: inputs,
        output: {
          manualChunks: {
            codemirror: ['codemirror', '@codemirror/view', '@codemirror/state', '@codemirror/lang-javascript', '@codemirror/autocomplete', '@codemirror/language'],
            three:      ['three'],
          },
        },
      },
    },

    resolve: {
      alias: {
        // packages/ui reaches back into this app's source for shared state and
        // services (state/workspace, services/publishing, ...). That used to
        // resolve through a `@archiyou/editor: workspace:*` dependency in
        // packages/ui, but declaring it made ui and editor depend on each other,
        // and turbo refuses to build a cyclic package graph — `pnpm build` and
        // `pnpm test` both died on "Cyclic dependency detected" before running
        // anything. The import is a dev-time source alias, not a package
        // dependency (ui has no build output, this app is private), so the alias
        // lives here instead. Both tsconfigs carry the matching `paths` entry.
        // Remove this once that shared state moves down into a package both
        // sides can depend on.
        '@archiyou/editor/src': path.resolve(import.meta.dirname, 'src'),
      },
    },

    plugins: [
      {
        name: 'archiyou-sandbox-csp',
        configureServer(server)
        {
          server.middlewares.use((req, res, next) =>
          {
            const url = req.url ?? '';
            const sandboxFile = url.startsWith('/sandbox.html')
              || (url.startsWith('/src/sandbox/') && url.includes('worker_file'));
            if (sandboxFile) res.setHeader('Content-Security-Policy', SANDBOX_CSP_DEV);
            next();
          });
        },
      },
      // Help content (help/ at the repository root, see src/state/help.ts) lies outside
      // this app, where the dev server does not look for new files. Watch it, so a new
      // tutorial or image shows up without restarting.
      {
        name: 'archiyou-watch-help',
        configureServer(server)
        {
          server.watcher.add(path.resolve(import.meta.dirname, '../../help'));
        },
      },
    ],

    // Workers must be ES modules so they can use dynamic imports and top-level await
    worker: {
      format: 'es' as const,
    },

    server: {
      // By address, so the dev server answers on both `localhost` and `127.0.0.1`: two
      // origins to a browser, one of which is the editor's sandbox (src/sandbox)
      host: '127.0.0.1',
      port: 5173,
      // Backend calls go directly to apps/server via SERVER_API_BASE_URL (see the
      // root .env). The server enables CORS for local origins, so no dev proxy is needed.
    },
  };
});
