/**
 * publishing — client for publishing a script as a configurator.
 *
 *  - publishScript(): append a published version (concrete semver + the published
 *    metadata: title/description/public/licence/fulfillments) for the active file.
 *    Ensures the file exists server-side first (mirrors sharing.ts). With it go the texts
 *    its documents show (published.texts), which the server translates with the rest.
 *  - fetchPublishedScript(): the latest published version of a file (author/name),
 *    used to prefill the publish menu (last version + description/licence/fulfillments).
 *  - fetchPublishedConfigurators(): the published library as this user may see it, for the
 *    browser: public, their own and those shared with them; code only of their own.
 *
 * The published library GET wraps its payload in `{ success, data }`; the
 * owner-scoped `/scripts/{user}/…/publish` endpoint returns the ScriptData raw.
 *
 * See sharing.ts for the parallel sharing client.
 */

import { Script } from '@archiyou/core/src/Script';
import type { ScriptData } from '@archiyou/core/src/execution/types';

import { api } from './api.js';
import { authService } from './auth-service.js';
import { syncSaveNow } from './scripts-sync.js';
import { executionResult, runOutputs } from '../state/core';
import { documentTexts } from '@archiyou/core/src/i18n/docTexts';
import type { DocData } from '@archiyou/core/src/docs/types';

interface Envelope<T> { success: boolean; error?: string; data?: T }

function handle(): string | undefined {
  return authService.getUser()?.id ?? undefined;
}

/** The latest published version of a file (author/name), or null if never published.
 *  Used to prefill the publish menu (last version + description/licence/fulfillments). */
export async function fetchPublishedScript(author: string, name: string): Promise<ScriptData | null> {
  try {
    const res = await api.get<Envelope<ScriptData>>(
      `/scripts/published/${encodeURIComponent(author)}/${encodeURIComponent(name)}`,
    );
    return res.data ?? null;
  } catch {
    return null;
  }
}

/** The latest published version of every configurator this user may see, across all authors —
 *  the browser's Configurators section: public ones, their own and those of scripts shared
 *  with them (the server decides). `code` is empty for someone else's. */
export async function fetchPublishedConfigurators(): Promise<ScriptData[]> {
  const res = await api.get<Envelope<ScriptData[]>>('/scripts/published');
  return res.data ?? [];
}

/** A published script by `user` and `name[:version]` (the URL segment used by the
 *  configurator route). No version ⇒ latest. Returns null when not found. */
export async function fetchPublishedScriptVersion(user: string, scriptAndVersion: string): Promise<ScriptData | null> {
  const [name, version] = scriptAndVersion.split(':');
  const segment = version
    ? `${encodeURIComponent(name)}:${encodeURIComponent(version)}`
    : encodeURIComponent(name);
  try {
    const res = await api.get<Envelope<ScriptData>>(
      `/scripts/published/${encodeURIComponent(user)}/${segment}`,
    );
    return res.data ?? null;
  } catch {
    return null;
  }
}

/** Every published version owned by the signed-in user (one entry per published
 *  version, newest first) — powers the "manage configurators" list. Empty when
 *  anonymous. */
export async function fetchMyConfigurators(): Promise<ScriptData[]> {
  if (!handle()) return [];
  // Author comes from the JWT server-side (static path avoids the :fileId clash).
  return api.get<ScriptData[]>('/scripts/configurators');
}

/** Un-publish a single version (clears its `published` metadata server-side).
 *  `versionId` is the row/version id (`ScriptData.id`). */
export async function unpublishConfigurator(versionId: string): Promise<void> {
  if (!handle()) throw new Error('Sign in to manage configurators');
  await api.delete<void>(`/scripts/configurators/${encodeURIComponent(versionId)}`);
}

/** Edit an existing configurator: update just this version's `published` metadata
 *  in place (version + code snapshot unchanged). `script.id` identifies the version.
 *  Returns the stored ScriptData. */
export async function updateConfigurator(script: ScriptData): Promise<ScriptData> {
  if (!handle()) throw new Error('Sign in to edit configurators');
  if (!script.id) throw new Error('Configurator has no version id');
  return api.put<ScriptData>(`/scripts/configurators/${encodeURIComponent(script.id)}`, script);
}

/** Publish the active file: append a version carrying `version` + the ScriptPublished
 *  metadata. Ensures the file exists server-side first (publish is a no-op on an
 *  unknown file). Returns the stored ScriptData. */
export async function publishScript(script: Script): Promise<ScriptData> {
  const user = handle();
  if (!user) throw new Error('Sign in to publish a script');
  const fileId = script.fileId;
  if (!fileId) throw new Error('Script has no fileId');

  // Guarantee the file exists on the server before appending a published version.
  await syncSaveNow(script);

  // The preview is not part of this: it is attached afterwards, in the background, by
  // services/thumbnails.ts — so publishing never waits on (or fails because of) a picture.
  const data = script.toData() as ScriptData;
  if (data.published)
  {
    const texts = await publishedDocumentTexts();
    data.published = { ...data.published, texts: Object.keys(texts).length ? texts : undefined };
  }
  return api.post<ScriptData>(`/scripts/${user}/${fileId}/publish`, data);
}

/** The texts the script's documents show, to translate with the rest of the published copy:
 *  read from the data of every document (core's i18n/docTexts.ts), made by one run as the script
 *  writes them (without the Documents tool's output language). A normal run makes only the
 *  document on screen. Nothing when it fails: the configurator shows its documents as written. */
async function publishedDocumentTexts(): Promise<Record<string, string>>
{
  try
  {
    const pipelines = ['default', ...(executionResult.get()?.meta?.pipelines ?? [])];
    const result = await runOutputs([...new Set(pipelines)].map(p => `${p}/docs/*/json`), { asWritten: true });
    const docs = (result?.outputs ?? [])
      .filter(o => o.path?.category === 'docs' && o.output && typeof o.output === 'object')
      .map(o => o.output as DocData | Record<string, DocData>); // one document, or several by name
    return documentTexts(docs);
  }
  catch (err)
  {
    console.warn('publishing: the texts of the documents could not be read; they stay untranslated', err);
    return {};
  }
}
