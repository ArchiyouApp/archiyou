/**
 * community — client for the catalogue of open designs (apps/server/src/routes/community.ts):
 * a page of designs, the tags, and one design; and for what people add to them
 * (routes/contributions.ts): builds, talk, moderation and the unsubscribe links of the mail.
 * Public, apart from moderating: no account needed.
 */

import type {
  CommunityContributionsPage, CommunityDesign, CommunityDesignsPage, CommunitySort, CommunityTag, ContributionKind,
  ContributionPhoto, ContributionStatus, ModeratedContribution, NewContributionRequest, NewContributionResponse, UnsubscribeInfo,
} from '@archiyou/types';

import { api } from './api.js';

interface Envelope<T> { success: boolean; error?: string; data?: T }

export interface CommunityListQuery
{
  tag?: string;
  q?: string;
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

// ── Contributions: builds and talk (apps/server/src/routes/contributions.ts) ──

/** The header that proves a request comes from a contribution's sender. */
const TOKEN_HEADER = 'X-Contribution-Token';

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
