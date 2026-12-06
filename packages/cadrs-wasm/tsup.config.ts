import { defineConfig } from 'tsup';

/**
 *  Build config for the published @archiyou/cadrs-wasm package.
 *
 *  ESM only. `splitting` is load-bearing, as in meshup: ts/index.ts reaches both the base64 WASM
 *  (~10 MB) and the wasm-bindgen glue through dynamic imports, so they land in lazy chunks. In a
 *  browser the kernel comes from pkg/cadrs_wasm_bg.wasm, via the literal
 *  `new URL('../pkg/cadrs_wasm_bg.wasm', import.meta.url)` in ts/index.ts, which esbuild leaves
 *  as is and which resolves from dist/ to the same file; the base64 chunk is only the fallback.
 *  So pkg/cadrs_wasm_bg.wasm ships (package.json `files`): consumers' bundlers resolve that URL at
 *  build time. The glue's own default URL is patched out by build.sh.
 */
export default defineConfig({
  entry: ['ts/index.ts'],
  format: ['esm'],
  target: 'es2022',
  dts: true,
  splitting: true,
  sourcemap: false,
  clean: true,
});
