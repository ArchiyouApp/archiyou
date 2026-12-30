/**
 * community — client for the catalogue of open designs (apps/server/src/routes/community.ts):
 * a page of designs, the tags, and one design; and for what people add to them
 * (routes/contributions.ts): builds, talk, moderation and the unsubscribe links of the mail.
 * Public, apart from moderating: no account needed.
 */

import type {
  CommunityContributionsPage, CommunityDesign, CommunityDesignsPage, CommunityNotificationSettings, CommunitySort, CommunityTag, ContributionKind,
  ContributionPhoto, ContributionStatus, ModeratedContribution, NewContributionRequest, NewContributionResponse, UnsubscribeInfo,
} from '@archiyou/types';

import { api } from './api.js';

interface Envelope<T> { success: boolean; error?: string; data?: T }

export interface CommunityListQuery
{
  tag?: string;
  q?: string;
  /** Only this author's designs. */
  author?: string;
  sort?: CommunitySort;
  limit?: number;
  offset?: number;
}

/** A page of designs, and how many match in all. */
export async function fetchCommunityDesigns(query: CommunityListQuery = {}): Promise<CommunityDesignsPage>
{
  const params = new URLSearchParams(
    Object.entries(query)
      .filter(([, value]) => value !== undefined && value !== '')
      .map(([key, value]) => [key, String(value)]),
  );
  const search = params.toString();
  const res = await api.get<Envelope<CommunityDesignsPage>>(`/community/designs${search ? `?${search}` : ''}`);
  return res.data ?? { total: 0, designs: [] };
}

/** The tags of the designs, most used first. */
export async function fetchCommunityTags(): Promise<CommunityTag[]>
{
  const res = await api.get<Envelope<CommunityTag[]>>('/community/tags');
  return res.data ?? [];
}

/** One design by its address. Throws ApiError 404 when it is not (or no longer) public. */
export async function fetchCommunityDesign(author: string, name: string): Promise<CommunityDesign>
{
  const res = await api.get<Envelope<CommunityDesign>>(
    `/community/designs/${encodeURIComponent(author)}/${encodeURIComponent(name)}`,
  );
  if (!res.data) throw new Error(res.error ?? 'The design was not found.');
  return res.data;
}

/** Where a design lives in the app. */
export function designPath(design: Pick<CommunityDesign, 'author' | 'name'>): string
{
  return `/designs/${encodeURIComponent(design.author)}/${encodeURIComponent(design.name)}`;
}

/** A design's address on a configuration: `/designs/maker/shelf?WIDTH=900`, the sizes of a build. */
export function designPathWith(design: Pick<CommunityDesign, 'author' | 'name'>, values: Record<string, unknown>): string
{
  const query = new URLSearchParams(
    Object.entries(values).map(([key, value]) => [key, typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value)]),
  ).toString();
  return `${designPath(design)}${query ? `?${query}` : ''}`;
}

/** A configuration from an address's query (`WIDTH=900&MATERIAL=oak`), as the script's values:
 *  numbers and booleans where they read as one. Leaves out the keys in `skip`. */
export function valuesFromQuery(search: string, skip: string[] = []): Record<string, unknown>
{
  return [...new URLSearchParams(search).entries()]
    .filter(([key]) => !skip.includes(key) && key !== 'embed')
    .reduce<Record<string, unknown>>((acc, [key, raw]) =>
    {
      const number = raw.trim() !== '' && Number.isFinite(Number(raw)) ? Number(raw) : null;
      return { ...acc, [key]: number ?? (raw === 'true' ? true : raw === 'false' ? false : raw) };
    }, {});
}

// ── Contributions: builds and talk (apps/server/src/routes/contributions.ts) ──

/** The header that proves a request comes from a contribution's sender. */
const TOKEN_HEADER = 'X-Contribution-Token';
/** Where this browser keeps the tokens of what it sent, by contribution id: they let the
 *  sender hide it again. Nowhere else: a token is not tied to an account. */
const TOKENS_KEY = 'archiyou:contribution-tokens';

function keptTokens(): Record<string, string>
{
  try
  {
    return JSON.parse(localStorage.getItem(TOKENS_KEY) ?? '{}') as Record<string, string>;
  }
  catch
  {
    return {};
  }
}

/** Keep the sender's token of a contribution with this browser (best effort). */
export function keepContributionToken(id: string, token: string): void
{
  try
  {
    localStorage.setItem(TOKENS_KEY, JSON.stringify({ ...keptTokens(), [id]: token }));
  }
  catch
  {
    /* storage unavailable: hiding it later goes through the author */
  }
}

/** The token this browser kept for a contribution it sent, if any. */
export function contributionToken(id: string): string | null
{
  return keptTokens()[id] ?? null;
}

/** Send a build, a question or remark, or a reply. Returns its id and the sender's token. */
export async function postContribution(request: NewContributionRequest): Promise<NewContributionResponse>
{
  const res = await api.post<Envelope<NewContributionResponse>>('/contributions', request);
  if (!res.data) throw new Error(res.error ?? 'The contribution could not be sent.');
  return res.data;
}

/** Add a photo (already made smaller in the browser) to the sender's build. */
export async function uploadContributionPhoto(id: string, token: string, photo: Blob): Promise<ContributionPhoto>
{
  const res = await api.postBinary<Envelope<ContributionPhoto>>(
    `/contributions/${encodeURIComponent(id)}/photos`, photo, photo.type || 'image/jpeg', { [TOKEN_HEADER]: token },
  );
  if (!res.data) throw new Error(res.error ?? 'The photo could not be added.');
  return res.data;
}

/** What is shown on a design: builds, talk, or both, newest first. */
export async function fetchContributions(author: string, name: string,
  query: { kind?: ContributionKind; limit?: number; offset?: number } = {}): Promise<CommunityContributionsPage>
{
  const params = new URLSearchParams(
    Object.entries(query).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)]),
  ).toString();
  const res = await api.get<Envelope<CommunityContributionsPage>>(
    `/community/designs/${encodeURIComponent(author)}/${encodeURIComponent(name)}/contributions${params ? `?${params}` : ''}`,
  );
  return res.data ?? { total: 0, contributions: [] };
}

/** Hide or show again: as the design's author or the operator (signed in), or as the sender
 *  with their token. */
export async function setContributionStatus(id: string, status: ContributionStatus, token?: string): Promise<ModeratedContribution>
{
  const res = await api.patch<Envelope<ModeratedContribution>>(
    `/contributions/${encodeURIComponent(id)}`, { status }, token ? { [TOKEN_HEADER]: token } : undefined,
  );
  if (!res.data) throw new Error(res.error ?? 'The contribution could not be changed.');
  return res.data;
}

/** Tell the operator this does not belong here. */
export async function reportContribution(id: string): Promise<void>
{
  await api.post(`/contributions/${encodeURIComponent(id)}/report`, {});
}

/** Everything sent to the signed-in author's designs (or one of them), hidden ones too:
 *  the questions they have not answered first. */
export async function fetchMyContributions(query: { fileId?: string; status?: ContributionStatus; limit?: number; offset?: number } = {}):
  Promise<{ total: number; contributions: ModeratedContribution[] }>
{
  const params = new URLSearchParams(
    Object.entries(query).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)]),
  ).toString();
  const res = await api.get<Envelope<{ total: number; contributions: ModeratedContribution[] }>>(
    `/contributions/mine${params ? `?${params}` : ''}`,
  );
  return res.data ?? { total: 0, contributions: [] };
}

/** The signed-in author's community mail: on or off, and the designs switched off one by one. */
export async function fetchNotificationSettings(): Promise<CommunityNotificationSettings>
{
  const res = await api.get<Envelope<CommunityNotificationSettings>>('/community/notifications');
  if (!res.data) throw new Error(res.error ?? 'The settings could not be loaded.');
  return res.data;
}

/** Switch the mail about all designs ('all') or one (its file id) on or off. */
export async function setNotification(scope: string, on: boolean): Promise<CommunityNotificationSettings>
{
  const res = await api.put<Envelope<CommunityNotificationSettings>>('/community/notifications', { scope, on });
  if (!res.data) throw new Error(res.error ?? 'The setting could not be changed.');
  return res.data;
}

/** What an unsubscribe link stops. Throws ApiError 404 for a link that is not valid. */
export async function fetchUnsubscribe(token: string): Promise<UnsubscribeInfo>
{
  const res = await api.get<Envelope<UnsubscribeInfo>>(`/unsubscribe?token=${encodeURIComponent(token)}`);
  if (!res.data) throw new Error(res.error ?? 'This link is not valid.');
  return res.data;
}

/** Stop the mail the link is about. */
export async function confirmUnsubscribe(token: string): Promise<UnsubscribeInfo>
{
  const res = await api.post<Envelope<UnsubscribeInfo>>(`/unsubscribe?token=${encodeURIComponent(token)}`, {});
  if (!res.data) throw new Error(res.error ?? 'This link is not valid.');
  return res.data;
}
