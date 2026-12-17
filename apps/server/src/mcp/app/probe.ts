/**
 * mcp/app/probe.ts — a page shown inside the conversation that measures what the host's
 * sandbox allows (plans/MCP_APP.md, stage A).
 *
 * Whether Archiyou can run a script inside a chat depends on things hosts do not document:
 * eval (the Runner compiles a script with AsyncFunction), compiling WebAssembly (the kernel),
 * workers, WebGL, loading 8 MB from us. The page (probe.html) tries each and shows the
 * results; it sends them back with `probe_report`, a tool only the page may call, and the
 * assistant reads them with `probe_results`. Nothing here runs a user's script.
 */

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { McpServer } from '@modelcontextprotocol/server';
import { RESOURCE_MIME_TYPE, registerAppResource, registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';

import { config } from '../../config';
import { answer, needScope, say, type ToolContext } from '../answers';

import { PROBE_WORKER_SOURCE, kernelFiles } from './files';

export const PROBE_URI = 'ui://archiyou/probe.html';

const HERE = dirname(fileURLToPath(import.meta.url));

/**
 * The SDK's app side as a script to put inline: a page in a sandbox may run inline scripts,
 * and this way the probe does not depend on loading one from us, which is one of the things
 * it measures. The bundle ends in one `export {…}`; it becomes a `McpApps` object.
 */
function inlineAppSdk(): string
{
  const source = readFileSync(createRequire(import.meta.url).resolve('@modelcontextprotocol/ext-apps/app-with-deps'), 'utf8');
  const exports = source.match(/export\s*\{([^}]*)\}\s*;?\s*$/);
  if (!exports || /<\/script/i.test(source)) throw new Error('mcp-app: the ext-apps bundle is not in the expected form');
  const members = exports[1].split(',').map((entry) =>
  {
    const [local, exported] = entry.trim().split(/\s+as\s+/);
    return `${exported ?? local}: ${local}`;
  });
  return `${source.slice(0, exports.index)}\nconst McpApps = { ${members.join(', ')} };`;
}

let page: string | null = null;

/** The probe page, with the SDK and where to find our files filled in. */
export function probePage(): string
{
  page ??= readFileSync(resolve(HERE, 'probe.html'), 'utf8')
    .replace('/*__APP_SDK__*/', () => inlineAppSdk())
    .replace('__ARCHIYOU_BASE__', () => JSON.stringify(config.ai.publicUrl))
    .replace('__ARCHIYOU_KERNEL__', () => JSON.stringify(kernelFiles()))
    .replace('__ARCHIYOU_WORKER__', () => JSON.stringify(PROBE_WORKER_SOURCE));
  return page;
}

/** What the page may load and fetch, beyond itself: only this server. */
export function appCsp(): { connectDomains: string[]; resourceDomains: string[] }
{
  return { connectDomains: [config.ai.publicUrl], resourceDomains: [config.ai.publicUrl] };
}

interface ProbeReport
{
  received: string;
  results: Array<{ name: string; ok: boolean; ms?: number; detail?: string }>;
  environment: Record<string, unknown>;
}

/** The last reports per user, newest first: a probe is run by hand, a few times. */
const reports = new Map<string, ProbeReport[]>();
const KEEP = 5;

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

export function registerProbe(server: McpServer, context: ToolContext): void
{
  const { principal } = context;

  registerAppResource(server, 'Archiyou sandbox probe', PROBE_URI, {
    description: 'A page that measures what this chat lets Archiyou run: eval, WebAssembly, workers, WebGL.',
    mimeType: RESOURCE_MIME_TYPE,
  }, async () => ({
    contents: [{ uri: PROBE_URI, mimeType: RESOURCE_MIME_TYPE, text: probePage(), _meta: { ui: { csp: appCsp(), prefersBorder: true } } }],
  }));

  registerAppTool(server, 'sandbox_probe', {
    title: 'Test what this chat can run',
    description: 'Shows a page that tests whether Archiyou models can run inside this chat: eval, WebAssembly, '
      + 'the 8 MB mesh kernel, workers, WebGL. Use it when the user asks to test this. The page reports its '
      + 'results to Archiyou; read them afterwards with probe_results.',
    inputSchema: z.object({}),
    annotations: READ_ONLY,
    _meta: { ui: { resourceUri: PROBE_URI } },
  }, () => answer(context, 'sandbox_probe', async () =>
  {
    needScope(principal, 'scripts:read');
    return say(
      'The probe page is shown to the user, if this app shows pages; it takes up to a minute.',
      'When it is done, call probe_results to read what it measured.',
      'An app that shows no pages (Claude Code, for one) cannot run it.',
    );
  }));

  registerAppTool(server, 'probe_report', {
    title: 'Probe results (from the page)',
    description: 'Called by the probe page with what it measured.',
    inputSchema: z.object({
      results: z.array(z.object({
        name: z.string().max(100),
        ok: z.boolean(),
        ms: z.number().optional(),
        detail: z.string().max(400).optional(),
      })).max(40),
      environment: z.record(z.string(), z.unknown()),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    _meta: { ui: { visibility: ['app'] } },
  }, ({ results, environment }) => answer(context, 'probe_report', async () =>
  {
    needScope(principal, 'scripts:read');
    // Kept small: what the page says about its host, not anything it chooses to send.
    const small = JSON.stringify(environment).length <= 4000;
    const report: ProbeReport = { received: new Date().toISOString(), results, environment: small ? environment : { dropped: 'more than 4000 characters' } };
    reports.set(principal.username, [report, ...(reports.get(principal.username) ?? [])].slice(0, KEEP));
    context.fastify.log.info({ user: principal.username, probe: report }, 'mcp-app: probe report');
    return say(`Received ${results.length} results.`);
  }));

  server.registerTool('probe_results', {
    title: 'Read the probe results',
    description: 'What the sandbox probe page measured the last times it ran for this user (newest first).',
    inputSchema: z.object({}),
    annotations: READ_ONLY,
  }, () => answer(context, 'probe_results', async () =>
  {
    needScope(principal, 'scripts:read');
    const mine = reports.get(principal.username) ?? [];
    if (mine.length === 0) return say('No probe has reported yet. Call sandbox_probe, and wait until its page says it is done.');
    return say(...mine.flatMap((report, index) => [
      `${index === 0 ? 'Latest' : 'Earlier'} probe, ${report.received}:`,
      ...report.results.map((r) => `- ${r.ok ? 'OK' : 'FAILED'} ${r.name}${r.ms !== undefined ? ` (${r.ms} ms)` : ''}${r.detail ? `: ${r.detail}` : ''}`),
      `Environment: ${JSON.stringify(report.environment)}`,
      '',
    ]));
  }));
}
