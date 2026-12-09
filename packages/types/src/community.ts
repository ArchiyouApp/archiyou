/**
 * Community — the open designs anyone can browse at /community, change to their size at
 * /designs/:author/:name, and (later) show builds of and talk about. The wire shapes of
 * GET /community/designs, /community/tags and /community/designs/:author/:name
 * (apps/server/src/routes/community.ts).
 *
 * A design is a published configurator that its author made public (`published.public`):
 * one per script file, shown as its newest published version.
 */

/** How the catalogue is ordered: by when a design first appeared, or when it last changed. */
export type CommunitySort = 'newest' | 'updated';

export const COMMUNITY_SORTS: readonly CommunitySort[] = ['newest', 'updated'];

/** One design: what a card and the design page show of it, without its code. */
export interface CommunityDesign
{
  fileId: string;
  /** The author's handle. */
  author: string;
  /** The script's name: with the author, the design's address. */
  name: string;
  /** The newest published version ('1.4.0'). */
  version: string;
  /** What the author called it when publishing, else the name. */
  title: string;
  description: string;
  tags: string[];
  /** CC licence id ('CC-BY-SA-4.0'), or null when the author set none. */
  licence: string | null;
  /** URL of its preview image, or null. */
  thumbnail: string | null;
  /** ISO: when its first public version was published. */
  created: string;
  /** ISO: when its newest public version changed. */
  updated: string;
}

/** GET /community/designs */
export interface CommunityDesignsPage
{
  /** All designs that match, over every page. */
  total: number;
  designs: CommunityDesign[];
}

/** GET /community/tags: the tags of the designs, most used first. */
export interface CommunityTag
{
  tag: string;
  count: number;
}
