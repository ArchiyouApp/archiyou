/**
 * Community — the open designs anyone can browse at /community, change to their size at
 * /designs/:author/:name, and (later) show builds of and talk about. The wire shapes of
 * GET /community/designs, /community/tags and /community/designs/:author/:name
 * (apps/server/src/routes/community.ts).
 *
 * A design is a published configurator that its author made public (`published.public`):
 * one per script file, shown as its newest published version.
 */

/** How the catalogue is ordered: by when a design first appeared, when it last changed, or
 *  by how many builds of it people showed. */
export type CommunitySort = 'newest' | 'updated' | 'built';

export const COMMUNITY_SORTS: readonly CommunitySort[] = ['newest', 'updated', 'built'];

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
  /** Builds people showed of it (shown ones). */
  builds: number;
  /** Questions and remarks on it (shown ones, without the replies). */
  talk: number;
  /** The average rating of its builds, 1–5 to one decimal, or null when none rated it. */
  rating: number | null;
  /** How many builds gave a rating. */
  ratings: number;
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

// ── Contributions (builds and talk) ─────────────────────────────────────────────────────

/** A build (photos of what someone made) or talk (a question or remark, or a reply to one). */
export type ContributionKind = 'build' | 'talk';
export const CONTRIBUTION_KINDS: readonly ContributionKind[] = ['build', 'talk'];

/** Trust first: everything starts 'shown'; the author, the operator or the sender hides it. */
export type ContributionStatus = 'shown' | 'hidden';
export const CONTRIBUTION_STATUSES: readonly ContributionStatus[] = ['shown', 'hidden'];

/** Where it came from: the QR code on the plans, the design page, or the fediverse. */
export type ContributionSource = 'qr' | 'web' | 'fediverse';

/** Most photos one build takes. */
export const CONTRIBUTION_MAX_PHOTOS = 6;
/** Longest text kept. */
export const CONTRIBUTION_TEXT_MAX = 4000;

export interface ContributionPhoto
{
  id: string;
  width: number;
  height: number;
  /** Relative to the API, like thumbnails: resolve it with the editor's assetUrl(). */
  url: string;
}

/** A contribution as anyone may see it: no address, no token. */
export interface CommunityContribution
{
  id: string;
  kind: ContributionKind;
  parentId: string | null;
  author: string;
  name: string;
  /** The version it was made from, when known. */
  version: string | null;
  /** The params the maker built it with. */
  values: Record<string, unknown>;
  text: string;
  /** 1–5, builds only. */
  rating: number | null;
  /** What the sender called themselves, or their handle when signed in, or null. */
  displayName: string | null;
  username: string | null;
  /** Sent by the design's own author: an answer. */
  byAuthor: boolean;
  source: ContributionSource;
  photos: ContributionPhoto[];
  created: string;
  /** Talk: the replies, oldest first. */
  replies?: CommunityContribution[];
}

/** For the design's author and the operator, who moderate it. */
export interface ModeratedContribution extends CommunityContribution
{
  status: ContributionStatus;
  hiddenBy: 'author' | 'operator' | 'sender' | null;
  reports: number;
  /** Whether the sender left an address to hear about an answer (the address is never served). */
  wantsAnswer: boolean;
  /** A question or remark: whether the design's author answered it. Null for builds and replies. */
  answered: boolean | null;
}

/** POST /contributions */
export interface NewContributionRequest
{
  author: string;
  name: string;
  version?: string | null;
  kind: ContributionKind;
  parentId?: string | null;
  text?: string;
  rating?: number | null;
  displayName?: string | null;
  email?: string | null;
  values?: Record<string, unknown>;
  source?: 'qr' | 'web';
  /** When the form was opened (ms since epoch): a form sent within seconds is a bot's. */
  startedAt: number;
  /** Left empty by people: a field they do not see. */
  website?: string;
}

/** POST /contributions answers with the token that adds photos to it and lets the sender
 *  hide it again; keep it with the page, it is not shown anywhere else. */
export interface NewContributionResponse
{
  id: string;
  token: string;
}

/** GET /community/designs/:author/:name/contributions */
export interface CommunityContributionsPage
{
  total: number;
  contributions: CommunityContribution[];
}

/** GET /unsubscribe/:token: what an unsubscribe link stops. */
export interface UnsubscribeInfo
{
  /** The address or handle, partly hidden ('ma…@example.com'). */
  recipient: string;
  /** 'all', or the design it is about. */
  scope: 'all' | 'design';
  design: { author: string; name: string; title: string } | null;
  /** Already unsubscribed. */
  done: boolean;
}

/** GET /community/notifications: a signed-in author's community mail. */
export interface CommunityNotificationSettings
{
  /** Email me about builds and questions on my designs. */
  all: boolean;
  /** The designs (script file ids) the author switched off one by one. */
  mutedDesigns: string[];
}
