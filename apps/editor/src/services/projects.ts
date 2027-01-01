/**
 * projects.ts — the professional's projects, clients and configurations
 * (apps/server/src/routes/projects.ts; plans/PROJECTS.md).
 *
 * A configuration is a snapshot of a script plus its parameter values. Adding one takes
 * whatever script is on screen (the editor's, or a configurator's), the values as they
 * are now, and a picture of the model when there is one.
 */

import type {
  ClientData, ClientInput, ConfigurationData, DeliveryData, DeliveryOffer, DeliveryResponse, DeliveryView,
  ProjectData, ProjectFileData, ProjectList, ProjectStatus,
} from '@archiyou/types';
import type { ScriptData, ScriptMeta } from '@archiyou/core/src/execution/types';
import type { RunnerScriptExecutionRequest } from '@archiyou/core/src/runner/types';
import { Script } from '@archiyou/core/src/Script';
import { currentManifest } from '@archiyou/core/src/execution/manifest';

import { configuratorUrl } from '@archiyou/ui/editor/publish-constants.js';

import { api, assetUrl } from './api.js';
import { runScript } from './execution-service.js';
import { scriptRef, sendSignal } from './signals.js';
import { fulfillmentExports, outputsToFiles, type FulfillmentFile } from './fulfillment.js';
import { editorPathFor } from './script-links.js';
import { renderThumbnailPng, glbOf, scenegraphOf } from './thumbnails.js';
import {
  executionResult, scripts, openScript, importScriptFromData, bumpScript, saveCore, encodeParamValues, encodeParamFragment, userState,
} from '../state/workspace';

interface Envelope<T>
{
  success: boolean;
  data: T;
}

/** What gets added: the script, its values and how they were looked at. */
export interface ConfigurationInput
{
  script: ScriptData;
  values: Record<string, unknown>;
  unitSystem?: 'metric' | 'imperial' | null;
  lang?: string | null;
  label?: string | null;
  sourceVersionId?: string | null;
}

//// PROJECTS ////

export async function listProjects(filter: { status?: ProjectStatus; archived?: boolean; q?: string } = {}): Promise<ProjectList>
{
  const query = new URLSearchParams({ limit: '200' });
  if (filter.status) query.set('status', filter.status);
  if (filter.archived) query.set('archived', 'true');
  if (filter.q) query.set('q', filter.q);
  return api.get<ProjectList>(`/projects?${query}`);
}

export async function fetchProject(id: string): Promise<ProjectData>
{
  return (await api.get<Envelope<ProjectData>>(`/projects/${encodeURIComponent(id)}`)).data;
}

/** The project createProject just made, as the server returned it. */
let _created: ProjectData | null = null;

/** The project just made here, once: its page opens with it instead of asking the server
 *  again (a new project has no client activity to mark seen). */
export function takeCreatedProject(id: string): ProjectData | null
{
  const created = _created?.id === id ? _created : null;
  _created = null;
  return created;
}

/** A new project; with `configuration` it starts with that as v1 (one request, so a failed
 *  configuration never leaves an empty project behind). */
export async function createProject(input: {
  title?: string | null;
  clientId?: string | null;
  client?: ClientInput | null;
  configuration?: ConfigurationInput | null;
} = {}): Promise<ProjectData>
{
  _created = (await api.post<Envelope<ProjectData>>('/projects', input)).data;
  return _created;
}

export async function updateProject(
  id: string,
  patch: { title?: string; status?: ProjectStatus; note?: string | null; archived?: boolean; clientId?: string | null },
): Promise<ProjectData>
{
  return (await api.put<Envelope<ProjectData>>(`/projects/${encodeURIComponent(id)}`, patch)).data;
}

export async function deleteProject(id: string): Promise<void>
{
  await api.delete(`/projects/${encodeURIComponent(id)}`);
}

//// CONFIGURATIONS ////

export async function addConfiguration(projectId: string, input: ConfigurationInput): Promise<ConfigurationData>
{
  return (await api.post<Envelope<ConfigurationData>>(`/projects/${encodeURIComponent(projectId)}/configurations`, input)).data;
}

/** One configuration with its script snapshot. */
export async function fetchConfiguration(projectId: string, id: string): Promise<ConfigurationData>
{
  return (await api.get<Envelope<ConfigurationData>>(
    `/projects/${encodeURIComponent(projectId)}/configurations/${encodeURIComponent(id)}`,
  )).data;
}

export async function setConfigurationLabel(projectId: string, id: string, label: string | null): Promise<ConfigurationData>
{
  return (await api.put<Envelope<ConfigurationData>>(
    `/projects/${encodeURIComponent(projectId)}/configurations/${encodeURIComponent(id)}`,
    { label },
  )).data;
}

/**
 * Give a configuration the picture of the model on screen (the last run's GLB). Best
 * effort: a configuration without a picture is still a configuration.
 */
export async function uploadConfigurationThumbnail(projectId: string, id: string, scriptName?: string): Promise<string | null>
{
  const result = executionResult.get();
  const png = await renderThumbnailPng(glbOf(result), scenegraphOf(result), scriptName);
  if (!png) return null;
  try
  {
    const res = await api.putBinary<{ thumbnail?: string }>(
      `/projects/${encodeURIComponent(projectId)}/configurations/${encodeURIComponent(id)}/thumbnail`,
      png,
      'image/png',
    );
    return res.thumbnail ?? null;
  }
  catch (err)
  {
    console.warn('projects: thumbnail upload failed:', err);
    return null;
  }
}

/** A script's current parameter values: the value set in the editor, else the default. */
export function currentValues(script: ScriptData): Record<string, unknown>
{
  return Object.fromEntries(Object.entries(script.params ?? {})
    .map(([name, p]) => [name, p._value !== undefined ? p._value : p.default]));
}

//// OPENING A CONFIGURATION ////

/** The configurator a configuration came from, at its values — or null when it was no
 *  published configurator. A path on this origin, for Router.go(). */
export async function configuratorPathFor(projectId: string, configuration: ConfigurationData): Promise<string | null>
{
  const source = configuration.configurator;
  if (!source) return null;
  const full = await fetchConfiguration(projectId, configuration.id);
  const script = Script.fromData(full.script as Record<string, unknown>);
  const params = script ? Object.values(script.params) : [];
  const query = encodeParamValues('', params, full.values);
  // a geometry file too large for the query goes in the fragment, as the configurator writes it
  const fragment = encodeParamFragment('', params, full.values);
  const { pathname } = new URL(configuratorUrl(source.author, source.name, source.version), window.location.origin);
  return `${pathname}${query ? `?${query}` : ''}${fragment ? `#${fragment}` : ''}`;
}

/**
 * How a configuration opens in the editor, without leaving copies behind:
 *   'source'  the professional's own script is still in My Scripts — open that file
 *   'changed' …but its code is no longer the snapshot's: the caller asks which one
 *   'copy'    the source is gone (or someone else's): only a copy can be opened
 */
export async function editorOpening(projectId: string, configuration: ConfigurationData):
  Promise<{ kind: 'source' | 'changed' | 'copy'; snapshot: ConfigurationData }>
{
  const snapshot = await fetchConfiguration(projectId, configuration.id);
  const me = userState.get().id;
  const own = scripts.get().find(s => s.fileId === configuration.sourceFileId && (!s.author || s.author === me));
  if (!own) return { kind: 'copy', snapshot };
  return { kind: own.code === (snapshot.script as { code?: string } | undefined)?.code ? 'source' : 'changed', snapshot };
}

/** Open the source file with the configuration's values in its parameters. Returns the
 *  editor path, or null when the file is not in My Scripts any more. */
export function openSourceWithValues(snapshot: ConfigurationData): string | null
{
  const script = snapshot.sourceFileId ? openScript(snapshot.sourceFileId) : null;
  if (!script) return null;
  Object.entries(snapshot.values).forEach(([name, value]) =>
  {
    if (script.params[name]) script.params[name]._value = value;
  });
  bumpScript();
  saveCore();
  return editorPathFor(script);
}

/** Open the snapshot itself as a new script of the professional's, at its values. */
export function openSnapshotCopy(snapshot: ConfigurationData): string | null
{
  const data = snapshot.script as Record<string, any> | undefined;
  if (!data) return null;
  const params = Object.fromEntries(Object.entries(data.params ?? {})
    .map(([name, p]) => [name, { ...(p as object), _value: snapshot.values[name] }]));
  const copy = importScriptFromData({ ...data, params, published: null, shared: null, version: null });
  return copy ? editorPathFor(copy) : null;
}

//// DELIVERIES ////

export interface DeliveryInput
{
  configurationId: string;
  /** Not for an internal delivery (the server names it). */
  title?: string;
  /** For the professional's own use: the files are made and kept, nobody is emailed. */
  internal?: boolean;
  message?: string | null;
  offer?: DeliveryOffer | null;
  recipientEmail?: string | null;
  recipientName?: string | null;
  allowAdjust?: boolean;
}

/** What goes into a client's delivery besides the 3D model, which always does; or, for an
 *  internal one, the output paths to make (a fulfillment's `exports`). */
/** What a delivery is made of. For a client: the model always, documents and spreadsheets when
 *  asked, and the HTML pages of the tables of these pipelines (an offer to play with: its
 *  numbers and alternatives change on the page). Internal: the output paths given. */
export type DeliveryOutputs = { documents: boolean; sheets: boolean; pages?: string[] } | string[];

const projectPath = (projectId: string) => `/projects/${encodeURIComponent(projectId)}`;
const deliveryPath = (projectId: string, id: string) => `${projectPath(projectId)}/deliveries/${encodeURIComponent(id)}`;

export async function createDelivery(projectId: string, input: DeliveryInput): Promise<DeliveryData>
{
  return (await api.post<Envelope<DeliveryData>>(`${projectPath(projectId)}/deliveries`, input)).data;
}

export async function uploadDeliveryFile(projectId: string, id: string, file: FulfillmentFile): Promise<DeliveryData>
{
  const body = typeof file.data === 'string' ? new TextEncoder().encode(file.data) : file.data;
  return (await api.putBinary<Envelope<DeliveryData>>(
    `${deliveryPath(projectId, id)}/files/${encodeURIComponent(file.name)}`, body, 'application/octet-stream',
  )).data;
}

/** A copy of a dossier file goes with a draft (the server copies it in). */
export async function attachProjectFile(projectId: string, id: string, fileId: string): Promise<DeliveryData>
{
  return (await api.post<Envelope<DeliveryData>>(`${deliveryPath(projectId, id)}/attachments`, { fileId })).data;
}

/** Send a draft: the server freezes it, gives it its link and emails the client (an
 *  internal one is only kept). */
export async function sendDelivery(projectId: string, id: string): Promise<DeliveryData>
{
  return (await api.post<Envelope<DeliveryData>>(`${deliveryPath(projectId, id)}/send`, {})).data;
}

export async function revokeDelivery(projectId: string, id: string): Promise<DeliveryData>
{
  return (await api.post<Envelope<DeliveryData>>(`${deliveryPath(projectId, id)}/revoke`, {})).data;
}

export async function deleteDelivery(projectId: string, id: string): Promise<void>
{
  await api.delete(deliveryPath(projectId, id));
}

/** A file name the server takes: plain letters, digits, `.`, `_` and `-`. */
function safeFileName(name: string): string
{
  const dot = name.lastIndexOf('.');
  const stem = (dot > 0 ? name.slice(0, dot) : name).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w.-]+/g, '-').replace(/^[^A-Za-z0-9]+/, '');
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
  return `${(stem || 'file').slice(0, 70)}${ext ? `.${ext}` : ''}`;
}

/**
 * Make a delivery's files from a configuration: run its script snapshot at its values
 * (here, in the professional's browser — the server runs no scripts) and turn the outputs
 * into files, as a configurator's download does. For a client: the 3D model always,
 * documents as PDF and tables and metrics as spreadsheets when asked, the tables of the
 * pipelines asked as pages, and a picture of the model. Internal: just the output paths given.
 */
export async function generateDeliveryFiles(
  projectId: string,
  configuration: ConfigurationData,
  outputs: DeliveryOutputs,
): Promise<FulfillmentFile[]>
{
  const snapshot = await fetchConfiguration(projectId, configuration.id);
  const script = snapshot.script as unknown as ScriptData;
  const internal = Array.isArray(outputs);
  const exports = fulfillmentExports({
    name: 'delivery',
    exports: internal
      ? outputs
      : [
        'default/model/glb',
        ...(outputs.documents ? ['default/docs/*/pdf'] : []),
        ...(outputs.sheets ? ['default/tables/*/xlsx', 'default/metrics/*/xlsx'] : []),
        ...(outputs.pages ?? []).map(pipeline => `${pipeline}/tables/*/html`),
      ],
    delivery: 'anonymous download',
  });
  const paths = exports.map(e => e.path).filter((p, i, all) => all.indexOf(p) === i);
  const unitSystem = snapshot.unitSystem ?? script.units ?? undefined;
  const result = await runScript({
    outputs: paths,
    messages: ['error'],
    script,
    params: snapshot.values,
    unitSystem,
    docUnitSystem: unitSystem,
  } as RunnerScriptExecutionRequest);
  if (!result || result.status === 'error')
  {
    const detail = result?.errors?.[0]?.message;
    if (result)
    {
      sendSignal({
        type: 'output.failed',
        source: 'editor',
        script: scriptRef(script),
        scriptVersionId: script.id ?? undefined,
        message: detail ?? 'The model could not be made',
        line: result.errors?.[0]?.lineStart,
        data: { delivery: true, formats: paths.join(', ').slice(0, 200) },
      });
    }
    throw new Error(detail ? `The model could not be made: ${detail}` : 'The model could not be made.');
  }

  const base = script.name || 'design';
  const files = (await outputsToFiles(result.outputs ?? [], base, exports))
    .map(f => ({ ...f, name: safeFileName(f.name) }));
  if (internal)
  {
    if (!files.length) throw new Error('The outputs made no files.');
    return files;
  }
  const png = await renderThumbnailPng(glbOf(result), scenegraphOf(result), script.name);
  return png ? [...files, { name: 'preview.png', data: new Uint8Array(png), mime: 'image/png' }] : files;
}

/** What a configuration's script has (its pipelines, tables and docs), for choosing
 *  outputs: from the manifest kept with it, else one run of its snapshot at its values.
 *  Null when that run fails. */
export async function configurationMeta(projectId: string, configuration: ConfigurationData): Promise<Pick<ScriptMeta, 'pipelines' | 'tables' | 'docs' | 'metrics'> | null>
{
  const snapshot = await fetchConfiguration(projectId, configuration.id);
  const script = snapshot.script as unknown as ScriptData;
  const manifest = currentManifest(script);
  if (manifest) return manifest;
  const unitSystem = snapshot.unitSystem ?? script.units ?? undefined;
  const result = await runScript({
    outputs: ['default/model/glb'],
    messages: ['error'],
    script,
    params: snapshot.values,
    unitSystem,
  } as RunnerScriptExecutionRequest);
  return result && result.status !== 'error' ? result.meta ?? null : null;
}

//// DOSSIER ////

/** What a dossier takes (the server's list in ProjectFileStore.ts), for a file picker. */
export const PROJECT_FILE_ACCEPT = [
  'pdf', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'heic', 'txt', 'csv', 'md', 'rtf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx',
  'odt', 'ods', 'odp', 'dxf', 'dwg', 'step', 'stp', 'stl', 'obj', 'glb', '3dm', 'ifc', 'skp', 'zip',
].map(ext => `.${ext}`).join(',');

/** Keep a file with the project, under its own name. */
export async function uploadProjectFile(projectId: string, file: File): Promise<ProjectFileData>
{
  return (await api.postBinary<Envelope<ProjectFileData>>(
    `${projectPath(projectId)}/files/${encodeURIComponent(file.name)}`, file, 'application/octet-stream',
  )).data;
}

export async function deleteProjectFile(projectId: string, fileId: string): Promise<void>
{
  await api.delete(`${projectPath(projectId)}/files/${encodeURIComponent(fileId)}`);
}

/** Save a dossier file on this computer under its own name. */
export async function downloadProjectFile(projectId: string, file: ProjectFileData): Promise<void>
{
  const blob = await api.blob(`${projectPath(projectId)}/files/${encodeURIComponent(file.id)}`);
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: file.name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

//// THE CLIENT'S PAGE ////

/** A delivery as its client sees it, by its link. A revoked one throws (410) with the
 *  sender's name in the error body. */
export async function fetchDeliveryView(token: string): Promise<DeliveryView>
{
  return (await api.get<Envelope<DeliveryView>>(`/d/${encodeURIComponent(token)}`)).data;
}

/** A delivery file's address; `download` makes it a saved file (and counts it). */
export function deliveryFileUrl(token: string, name: string, download = false): string
{
  return assetUrl(`/d/${encodeURIComponent(token)}/files/${encodeURIComponent(name)}${download ? '?download=1' : ''}`) ?? '';
}

export async function respondToDelivery(token: string, response: DeliveryResponse, note: string | null): Promise<void>
{
  await api.post(`/d/${encodeURIComponent(token)}/respond`, { response, note });
}

/** The client opened the configurator from a delivery ("Adjust this design"). Best effort:
 *  the professional seeing it is nice, the client's page never waits for it. */
export function reportAdjustOpened(token: string): void
{
  api.post(`/d/${encodeURIComponent(token)}/events`, { type: 'adjust.opened' })
    .catch((err) => console.warn('projects: could not report the adjust page:', err));
}

//// ORDERS ////

/** A visitor's order of a configurator's product (POST /orders, public). */
export interface OrderInput
{
  versionId: string;
  /** The ordered product; empty for changes to a delivery. */
  fulfillment?: string;
  values: Record<string, unknown>;
  unitSystem?: 'metric' | 'imperial' | null;
  lang?: string | null;
  /** Not needed for changes to a delivery: the link says who it is. */
  contact?: { email: string; name?: string | null; phone?: string | null };
  message?: string | null;
  /** Honeypot: people never see it, so it stays empty. */
  website?: string;
  /** Changes to a delivered design ("Adjust this design"): they go to that delivery's project. */
  deliveryToken?: string;
  /** The product's access code, when it has one. */
  code?: string | null;
}

/** Send an order, with a picture of the configured model when there is one. */
export async function sendOrder(input: OrderInput): Promise<void>
{
  const result = executionResult.get();
  const png = await renderThumbnailPng(glbOf(result), scenegraphOf(result)).catch(() => null);
  await api.post('/orders', { ...input, thumbnail: png ? toBase64(png) : null });
}

function toBase64(buffer: ArrayBuffer): string
{
  const bytes = new Uint8Array(buffer);
  const CHUNK = 0x8000;
  const parts = Array.from({ length: Math.ceil(bytes.length / CHUNK) },
    (_, i) => String.fromCharCode(...bytes.subarray(i * CHUNK, (i + 1) * CHUNK)));
  return btoa(parts.join(''));
}

//// CLIENTS ////

/** The client list; `all` also has the clients kept for one project only. */
export async function listClients(q?: string, all = false): Promise<ClientData[]>
{
  const params = new URLSearchParams({ ...(q ? { q } : {}), ...(all ? { all: '1' } : {}) });
  const query = params.size ? `?${params}` : '';
  return (await api.get<Envelope<ClientData[]>>(`/clients${query}`)).data;
}

export async function createClient(input: ClientInput): Promise<ClientData>
{
  return (await api.post<Envelope<ClientData>>('/clients', input)).data;
}

export async function updateClient(id: string, input: ClientInput): Promise<ClientData>
{
  return (await api.put<Envelope<ClientData>>(`/clients/${encodeURIComponent(id)}`, input)).data;
}
