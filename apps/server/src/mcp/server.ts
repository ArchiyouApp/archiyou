/**
 * mcp/server.ts — the MCP server a connected AI client talks to: one per request, made for
 * the user the request's token stands for (routes/mcp.ts checks that token first).
 *
 * What it offers follows what an assistant needs to model with Archiyou for someone: the
 * reference to write a script by, the library and the user's own scripts to start from,
 * saving to the user's account, and publishing when the user asks for it. It runs no script
 * itself: show_model has the user's browser run one, inside the chat (mcp/app/viewer.ts);
 * running on the server waits for the sandboxed execution of plans/AI_CONNECT.md.
 */

import { McpServer } from '@modelcontextprotocol/server';

import { config } from '../config';
import type { ToolContext } from './answers';
import { registerProbe } from './app/probe';
import { registerViewer } from './app/viewer';
import { registerPublishingTools } from './tools/publishing';
import { registerReferenceTools } from './tools/reference';
import { registerScriptTools } from './tools/scripts';

export const SERVER_INFO = { name: 'archiyou', title: 'Archiyou', version: '0.1.0' };

const INSTRUCTIONS = [
  'Archiyou is parametric CAD in JavaScript: a script builds a 3D model, with parameters, drawings and parts lists.',
  'These tools work in the Archiyou account of the user who connected.',
  'Before writing or changing a script, read modelling_guide once; look names up with lookup_api instead of guessing them, and start from get_example or a script from search_library when one is close.',
  'Nothing here runs a script on the server. show_model shows one as a 3D model in the chat, run in the user\'s browser; look_at_model then gives you views of it, or the line where it failed. To model something from a photo or sketch: write the script, show it (views "around" helps find the photo\'s angle), look, compare, fix, and show it again. With a shell, you can also check a script with the Archiyou command line (npx @archiyou/cli).',
  'save_script keeps a script private to the user. publish_script, share_script, update_configurator and unpublish_configurator change what other people see: use them only when the user asked for exactly that.',
].join(' ');

export function createMcpServer(context: ToolContext): McpServer
{
  const server = new McpServer(SERVER_INFO, { instructions: INSTRUCTIONS });
  registerReferenceTools(server, context);
  registerScriptTools(server, context);
  registerPublishingTools(server, context);
  if (config.ai.probe) registerProbe(server, context);
  registerViewer(server, context);
  return server;
}
