// The Runner's worker for the MCP App (src/apps/mcp-app/runner.worker.ts), as ONE file: the
// app starts it from a blob: URL, where a chunk's relative imports cannot be resolved.
// Built after vite.mcp-app.config.ts, into the same folder.
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';

/** What one file cannot afford to carry, as it has no chunks to load only when needed:
 *  - meshup's WASM inlined as base64 (11 MB), its fallback when not told where the file is.
 *    This worker always tells it.
 *  - The brep kernel (10 MB inlined): the app runs the mesh kernel only (plans/MCP_APP.md). */
const STUBS: Array<{ match: (source: string) => boolean; id: string; code: string }> = [
  {
    match: (source) => source.endsWith('meshup-js-binary'),
    id: '\0no-inlined-mesh-kernel',
    // Not thrown at once: one file evaluates every module it holds when it loads. It throws
    // when the copy is read, which never happens once meshup is given the WASM's address.
    code: 'export const WASM_BASE64 = { toString() { throw new Error("The mesh kernel has no inlined copy here: it loads from the address the page gives."); } };',
  },
  {
    match: (source) => source === '@archiyou/cadrs-wasm',
    id: '\0no-brep-kernel',
    code: 'export async function init() { throw new Error("The brep kernel is not available in the chat: open the script in Archiyou for it."); }',
  },
];

const leaveOut: Plugin = {
  name: 'archiyou-mcp-worker-leave-out',
  enforce: 'pre',
  resolveId(source)
  {
    return STUBS.find((stub) => stub.match(source))?.id ?? null;
  },
  load(id)
  {
    return STUBS.find((stub) => stub.id === id)?.code ?? null;
  },
};

export default defineConfig({
  plugins: [leaveOut],
  // The worker's own files (textures, the collada WASM) are on our server; from a blob: URL
  // a relative address resolves nowhere, so each is made absolute at run time from the
  // address the page writes in front of the code (apps/mcp-app/main.ts).
  experimental: {
    renderBuiltUrl: (filename) => ({ runtime: `(self.__AY_ASSETS__ + ${JSON.stringify(filename)})` }),
  },
  resolve: {
    alias: { '@archiyou/editor/src': path.resolve(import.meta.dirname, 'src') },
  },
  build: {
    outDir: path.resolve(import.meta.dirname, 'dist-mcp-app'),
    emptyOutDir: false,
    target: 'es2022',
    assetsInlineLimit: 0,
    modulePreload: false,
    rollupOptions: {
      input: { 'runner-worker': path.resolve(import.meta.dirname, 'src/apps/mcp-app/runner.worker.ts') },
      preserveEntrySignatures: false,
      output: { format: 'es', inlineDynamicImports: true, entryFileNames: '[name].js', assetFileNames: 'worker-[name]-[hash][extname]' },
    },
  },
});
