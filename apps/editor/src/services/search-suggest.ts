/**
 * search-suggest — the suggestions of a 'search' param while the user types.
 *
 * The script names the suggestion source (`suggest`: a URL with {q}, and where in its JSON
 * answer the suggestions are). Any host can be one, so the request goes through the API's
 * asset proxy, as $import() does: the page's Content-Security-Policy only lets it reach its
 * own origin, and the source need not send CORS headers.
 *
 * Answers are kept per URL for the page's lifetime (a few KB each, capped), so typing back
 * over the same letters, or a second search param with the same source, asks nothing again.
 */

import { assetProxyUrlFor } from '@archiyou/core/src/utils';
import { readSuggestions, searchSuggestUrl, type SearchSuggestion } from '@archiyou/core/src/execution/ScriptParam';

import { netFetch } from './network.js';

const API_BASE = (import.meta.env.SERVER_API_BASE_URL as string | undefined) ?? '';

/** Answers kept, by URL; the oldest dropped first */
const KEEP = 200;
const answers = new Map<string, unknown>();

export class SuggestError extends Error
{
  constructor(message: string, public readonly status?: number)
  {
    super(message);
    this.name = 'SuggestError';
  }
}

/** The suggestions for what was typed. Throws a SuggestError when the source does not
 *  answer (with its status), an AbortError when `signal` cancelled it */
export async function fetchSuggestions(
  config: { url: string, items?: string, id?: string, label?: string, detail?: string, pick?: string },
  q: string,
  signal?: AbortSignal,
): Promise<Array<SearchSuggestion>>
{
  const url = searchSuggestUrl(config, q.trim());
  if (!answers.has(url))
  {
    const res = await netFetch(assetProxyUrlFor(url, API_BASE), { signal });
    if (!res.ok) throw new SuggestError(`the suggestions did not come (${res.status})`, res.status);
    let answer: unknown;
    try { answer = await res.json(); }
    catch { throw new SuggestError('the suggestions are not JSON'); }
    answers.set(url, answer);
    if (answers.size > KEEP) answers.delete(answers.keys().next().value as string);
  }
  return readSuggestions(answers.get(url), config);
}
