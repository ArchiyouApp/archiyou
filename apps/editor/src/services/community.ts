/**
 * community — client for the catalogue of open designs (apps/server/src/routes/community.ts):
 * a page of designs, the tags, and one design. Public: no account needed.
 */

import type { CommunityDesign, CommunityDesignsPage, CommunitySort, CommunityTag } from '@archiyou/types';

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
