/**
 * apps/mcp-app/main.ts — the model inside a conversation: the page the Archiyou MCP server
 * shows with its `show_model` tool (apps/server/src/mcp/app/viewer.ts, plans/MCP_APP.md).
 *
 * It is the published configurator (<page-configurator>): the same viewer, parameters and
 * metrics as a configurator page, running the script with the mesh kernel in the user's own
 * browser. What differs is where it lives:
 *
 *  - The host (Claude) shows it in a sandboxed frame on an origin of its own. The tool's
 *    result brings the script; the page asks nothing of our API itself.
 *  - The Runner's worker starts from a blob: URL (a worker from our origin is refused there),
 *    from runner-worker.js and the kernel's WASM, both on our server.
 *  - What a run shows is told to the model (updateModelContext), so the assistant knows the
 *    model works, or where it fails, when the user next writes; a failure can be sent to it
 *    as a message, with the user's go-ahead. A sheet of views of every run goes to the
 *    server, where the assistant looks at it in its own turn (look_at_model, views.ts).
 *  - The user's own components come with the tool's result: the page has no login to fetch
 *    them with. Other authors' shared ones it fetches from the public library.
 *
 * The server writes where our files are into `window.__ARCHIYOU_MCP_APP__` before this module.
 */

import webawesomeCss from '@awesome.me/webawesome/dist/styles/webawesome.css?inline';
import '@awesome.me/webawesome/dist/webawesome.js';
import { App, type McpUiHostContext } from '@modelcontextprotocol/ext-apps/app-with-deps';

import { applyDesignTokens } from '../../styles/design-tokens.js';
import { overrideTheme } from '../../styles/dark-theme.js';
import '../../icons.js';
import { setLinkedComponents, setWorkerFactory } from '../../services/execution-service';
import { openSharedScript } from '../../state/workspace';
import { applyConfiguratorParamsFromQuery } from '../../state/configurator-url';
import '@archiyou/ui/configurator/configurator.js';

import type { ShownModel, McpAppBar } from './app-bar.js';
import './app-bar.js';

interface Boot
{
  /** Our server, as the page reaches it. */
  base: string;
  /** Addresses on it: the Runner's worker as one file, the mesh kernel's WASM, and the folder
   *  of the worker's other files (ending in a slash). */
  worker: string;
  wasm: string;
  assets: string;
}

const boot = (window as unknown as { __ARCHIYOU_MCP_APP__: Boot }).__ARCHIYOU_MCP_APP__;

const style = document.createElement('style');
style.textContent = webawesomeCss;
document.head.appendChild(style);
applyDesignTokens();

const app = new App({ name: 'archiyou-model', version: '0.1.0' }, {});

/** The worker's code, fetched once; every worker (a stopped run makes a new one) is a blob of it. */
const workerSource = fetch(`${boot.base}${boot.worker}`).then((response) =>
{
  if (!response.ok) throw new Error(`The Archiyou runner could not be loaded (HTTP ${response.status})`);
  return response.text();
});

function useBlobWorkers(source: string): void
{
  const preamble = `self.__AY_MESHUP_WASM__ = ${JSON.stringify(`${boot.base}${boot.wasm}`)};\n`
    + `self.__AY_ASSETS__ = ${JSON.stringify(`${boot.base}${boot.assets}`)};\n`;
  const url = URL.createObjectURL(new Blob([preamble, source], { type: 'text/javascript' }));
  setWorkerFactory(() => new Worker(url, { type: 'module' }));
}

function applyHostContext(context: McpUiHostContext | undefined): void
{
  if (context?.theme) overrideTheme(context.theme);
}

/** Show what the tool's result brought: load the script, set its values, mount the configurator. */
function show(model: ShownModel): void
{
  // Before the script: its first run needs them
  setLinkedComponents(model.componentScripts ?? []);
  openSharedScript(model.script as Record<string, unknown>);
  const values = Object.entries(model.values ?? {}).map(([name, value]) => [name, typeof value === 'string' ? value : JSON.stringify(value)]);
  if (values.length > 0) applyConfiguratorParamsFromQuery(`?${new URLSearchParams(values)}`);

  const frame = document.getElementById('archiyou-frame') as HTMLElement;
  frame.replaceChildren(document.createElement('page-configurator'));
  const bar = document.querySelector('mcp-app-bar') as McpAppBar;
  bar.app = app;
  bar.model = model;
}

function fail(message: string): void
{
  const frame = document.getElementById('archiyou-frame') as HTMLElement;
  const text = document.createElement('p');
  text.className = 'archiyou-failed';
  text.textContent = message;
  frame.replaceChildren(text);
}

app.ontoolresult = (result) =>
{
  const model = result.structuredContent as ShownModel | undefined;
  if (result.isError || !model?.script) return fail('Archiyou could not show this model; the assistant has the reason.');
  workerSource.then((source) => { useBlobWorkers(source); show(model); })
    .catch((err: Error) => fail(err.message));
};
app.onhostcontextchanged = (context) => applyHostContext(context);

app.connect()
  .then(() => applyHostContext(app.getHostContext()))
  .catch((err: Error) => fail(`Not connected to the chat: ${err.message}`));
