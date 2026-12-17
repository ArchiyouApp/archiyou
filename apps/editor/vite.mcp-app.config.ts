// The MCP App (src/apps/mcp-app): the pages the Archiyou MCP server shows in a conversation.
// Built into dist-mcp-app/, which the API serves under /mcp-app/ to the host's sandbox origin
// (apps/server/src/routes/mcpApp.ts). The page that loads it is written by the server, so
// these are modules, not HTML: `base: './'` keeps every import and asset relative to the
// module that asks, which is on our server. The Runner's worker is built apart, as one file
// (vite.mcp-worker.config.ts).
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

const pkg = JSON.parse(readFileSync(path.resolve(import.meta.dirname, 'package.json'), 'utf8')) as { version: string };

export default defineConfig({
  base: './',
  envDir: path.resolve(import.meta.dirname, '../..'),
  envPrefix: ['VITE_'],
  define: {
    __APP_VERSION__: JSON.stringify(process.env['VITE_APP_VERSION'] || pkg.version),
    // The API is on the server the page came from, which is known only when it runs: the
    // page is on the host's origin, where a relative /api leads nowhere. The page sets it
    // before this code loads (apps/server/src/mcp/app/viewer.ts).
    'import.meta.env.SERVER_API_BASE_URL': 'globalThis.__ARCHIYOU_API__',
  },
  assetsInclude: ['**/*.wasm'],
  resolve: {
    alias: { '@archiyou/editor/src': path.resolve(import.meta.dirname, 'src') },
  },
  worker: { format: 'es' as const },
  build: {
    outDir: path.resolve(import.meta.dirname, 'dist-mcp-app'),
    emptyOutDir: true,
    target: 'es2022',
    assetsInlineLimit: 0,
    modulePreload: false,
    chunkSizeWarningLimit: 4000,
    rollupOptions: {
      input: {
        viewer: path.resolve(import.meta.dirname, 'src/apps/mcp-app/main.ts'),
        kernel: path.resolve(import.meta.dirname, 'src/apps/mcp-app/kernel.ts'),
      },
      preserveEntrySignatures: 'exports-only',
      output: { entryFileNames: '[name].js', chunkFileNames: 'chunks/[name]-[hash].js', assetFileNames: 'assets/[name]-[hash][extname]' },
    },
  },
});
