/**
 * apps/mcp-app/runner.worker.ts — the Runner's worker as the MCP App starts it: from a blob: URL.
 *
 * A host shows the app on a sandbox origin of its own, and a browser refuses a worker loaded
 * from another origin (ours). A worker made from a blob: URL is allowed (the probe of
 * plans/MCP_APP.md showed it in Claude), so the app fetches this file's text and starts it
 * from a blob. That has two consequences, handled here:
 *
 *  - It is built as one file (vite.mcp-worker.config.ts): a blob has no address to resolve
 *    the imports of a chunk against.
 *  - meshup cannot find its WASM next to itself (a blob: URL), so the app writes the address
 *    into `self.__AY_MESHUP_WASM__` in front of this code, and the kernel is loaded from
 *    there before the Runner asks for it. The worker's other files (textures) are found
 *    through `self.__AY_ASSETS__`, the folder they are in (see renderBuiltUrl in the config). Until then the Runner's messages wait: a message
 *    that arrives before the worker listens would be lost.
 */

const held: MessageEvent[] = [];
const hold = (event: MessageEvent): void => { held.push(event); };
self.addEventListener('message', hold);

try
{
  const meshup = await import('@archiyou/meshup');
  await meshup.init({ wasm: (self as unknown as { __AY_MESHUP_WASM__: string }).__AY_MESHUP_WASM__ });
}
catch (err)
{
  // The Runner tries again itself, and its error reaches the page through its init().
  console.error('mcp-app worker: the mesh kernel did not load:', err);
}

await import('@archiyou/core/src/runner/worker/runner.worker');
self.removeEventListener('message', hold);
held.forEach((event) => self.dispatchEvent(new MessageEvent('message', { data: event.data, ports: [...event.ports] })));

// A module, for the top-level awaits above.
export {};
