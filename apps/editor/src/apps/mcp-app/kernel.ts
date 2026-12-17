/**
 * apps/mcp-app/kernel.ts — the mesh kernel alone, as one browser module: what the sandbox
 * probe of the MCP server (apps/server/src/mcp/app/probe.ts) imports to check it runs.
 */

export { init, Solid, setQuality } from '@archiyou/meshup';
