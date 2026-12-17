/**
 * routes/mcpApp.ts — the files of the MCP App (mcp/app/files.ts): what a page we show inside a
 * conversation loads from us, such as the mesh kernel.
 *
 * The page runs in the host's sandbox, on an origin of its own (Claude: a subdomain of
 * claudemcpcontent.com), so every file answers any origin (config.ts, isOpenToAnyOrigin),
 * without credentials: they are public code, like the editor's. Only the files listed there
 * are served; an address is never mapped onto the disk.
 */

import { createReadStream, existsSync, statSync } from 'node:fs';

import type { FastifyInstance } from 'fastify';

import { APP_FILES_PATH, appFiles, viewerFiles } from '../mcp/app/files';

export async function registerMcpAppRoutes(fastify: FastifyInstance): Promise<void>
{
  const files = appFiles();
  if (!viewerFiles()) fastify.log.warn('mcp-app: not built, so pages in a conversation cannot run scripts (pnpm --filter @archiyou/editor build:mcp-app)');

  fastify.get(`${APP_FILES_PATH}/*`, async (request, reply) =>
  {
    const file = files.get((request.params as { '*': string })['*']);
    if (!file || ('path' in file && !existsSync(file.path))) return reply.code(404).send({ success: false, error: 'Not found' });
    reply
      .type(file.type)
      // Loaded from the host's sandbox origin: say outright that another origin may use it.
      .header('cross-origin-resource-policy', 'cross-origin')
      .header('cache-control', 'public, max-age=3600');
    if ('text' in file) return reply.send(file.text);
    reply.header('content-length', statSync(file.path).size);
    return reply.send(createReadStream(file.path));
  });
}
