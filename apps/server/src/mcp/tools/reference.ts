/**
 * mcp/tools/reference.ts — what an assistant reads while it writes a script: the modelling
 * guide, the API, the documentation and the example scripts. The same texts the command line
 * gives (packages/cli/src/reference.ts), read from the repository this server runs in.
 */

import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod';

import { apiAnswer, docsAnswer, exampleAnswer, type Answer, type ReferencePaths } from '@archiyou/cli/src/reference';

import { answer, refuse, say, type ToolContext } from '../answers';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../..');

/** In the repository, as the command line reads them from source. */
export const REFERENCE: ReferencePaths & { skill: string } = {
  api: resolve(ROOT, 'packages/ui/src/editor/help/api.generated.json'),
  guide: resolve(ROOT, 'help/guide/en'),
  tutorials: resolve(ROOT, 'help/tutorials/en'),
  examples: ['designs', 'components', 'fixtures/scripts'].map((dir) => resolve(ROOT, 'packages/core/tests', dir)),
  skill: resolve(ROOT, 'packages/cli/skill/SKILL.md'),
};

/** How to ask for more, in the hints of an answer: by tool name. */
const COMMANDS = { api: 'lookup_api', docs: 'read_docs', examples: 'get_example' };

const READ_ONLY = { readOnlyHint: true, openWorldHint: false };

const told = (found: Answer) => (found.found ? say(found.text) : refuse(found.text));

/** The modelling skill, with what is different for a reader that has tools instead of a shell. */
function modellingGuide(): string
{
  const skill = readFileSync(REFERENCE.skill, 'utf8').replace(/^---\n[\s\S]*?\n---\n/, '').trim();
  return [
    'Read this before writing an Archiyou script. It was written for an agent with the `archiyou`',
    'command line; through this connection:',
    '- `archiyou api`, `archiyou docs` and `archiyou examples` are the tools lookup_api, read_docs and get_example.',
    '- `archiyou run` and `archiyou check` are not available here: this connection cannot run a script.',
    '  With a shell, run them there (`npx @archiyou/cli`). Without one, save the script with save_script',
    '  and give the user the editor link: the editor runs it and shows the model and any error.',
    '',
    skill,
  ].join('\n');
}

export function registerReferenceTools(server: McpServer, context: ToolContext): void
{
  server.registerTool('modelling_guide', {
    title: 'Modelling guide',
    description: 'How to write an Archiyou script: the conventions, parameters, how parts are placed and checked. Read this once before writing or changing a script.',
    inputSchema: z.object({}),
    annotations: READ_ONLY,
  }, () => answer(context, 'modelling_guide', async () =>
    (existsSync(REFERENCE.skill) ? say(modellingGuide()) : refuse('The modelling guide is not installed on this server. Use read_docs and get_example instead.'))));

  server.registerTool('lookup_api', {
    title: 'Look up the API',
    description: 'The Archiyou scripting API. A function or method name gives its signature, parameters and an example ("box", "Mesh.fillet"); a class name lists its members ("Mesh", "Curve").',
    inputSchema: z.object({ query: z.string().min(1).max(100).describe('A function, method or class name, e.g. "box", "Mesh.fillet", "Mesh"') }),
    annotations: READ_ONLY,
  }, ({ query }) => answer(context, 'lookup_api', async () => told(apiAnswer(REFERENCE, COMMANDS, query.trim()))));

  server.registerTool('read_docs', {
    title: 'Read the documentation',
    description: 'The Archiyou guide and tutorials. Without a topic: the list of pages. With one: that page as Markdown.',
    inputSchema: z.object({ topic: z.string().max(100).optional().describe('A page from the list, e.g. "modeling/csg"; leave out for the list') }),
    annotations: READ_ONLY,
  }, ({ topic }) => answer(context, 'read_docs', async () => told(docsAnswer(REFERENCE, COMMANDS, topic?.trim() || undefined))));

  server.registerTool('get_example', {
    title: 'Example scripts',
    description: 'Complete example scripts that run. Without a name: the list, one line each. With one: that script.',
    inputSchema: z.object({ name: z.string().max(100).optional().describe('An example from the list; leave out for the list') }),
    annotations: READ_ONLY,
  }, ({ name }) => answer(context, 'get_example', async () => told(exampleAnswer(REFERENCE, COMMANDS, name?.trim() || undefined))));
}
