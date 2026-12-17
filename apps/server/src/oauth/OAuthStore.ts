/**
 * oauth/OAuthStore.ts — the state of the authorization server: clients, grants, codes, tokens.
 *
 * A GRANT is one approval by a user of a client, with scopes. Everything else hangs off it: a
 * code is exchanged once for a pair of tokens of that grant, a refresh token is replaced on
 * every use, and revoking the grant (the user in "Connected apps", or the client itself) ends
 * all of it in one write, because every check of a token reads its grant.
 *
 * Codes and tokens are random and opaque, and only their SHA-256 is stored: nothing in the
 * database signs anyone in, and a token can be ended at once, which a signed token cannot.
 */

import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';

import { and, desc, eq, gt, inArray, isNull, lt, notInArray, or } from 'drizzle-orm';

import { config } from '../config';
import { db } from '../db/client';
import { oauthClients, oauthCodes, oauthGrants, oauthTokens, type OAuthClientRow, type OAuthGrantRow } from '../db/schema';

import { checkClientMetadata, isClientDocumentUrl, matchesRedirectUri, readClientDocument, type ClientMetadata } from './clients';
import { OAuthFlowError } from './errors';
import { narrowScopes, parseScopes, type Scope } from './scopes';

export const ACCESS_PREFIX = 'ay_at_';
export const REFRESH_PREFIX = 'ay_rt_';
const CODE_PREFIX = 'ay_ac_';

const hash = (secret: string) => createHash('sha256').update(secret).digest('hex');
const mint = (prefix: string) => prefix + randomBytes(32).toString('base64url');
const later = (seconds: number) => new Date(Date.now() + seconds * 1000);

/** The parameters of an authorization request, as they arrive in the query string. */
export interface AuthorizationParams
{
  response_type?: string;
  client_id?: string;
  redirect_uri?: string;
  code_challenge?: string;
  code_challenge_method?: string;
  state?: string;
  scope?: string;
  resource?: string;
}

/** An authorization request that passed every check: what the consent page shows. */
export interface AuthorizationRequest
{
  client: OAuthClientRow;
  redirectUri: string;
  challenge: string;
  state: string | null;
  scopes: Scope[];
  resource: string;
}

export interface TokenSet
{
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  refresh_token: string;
  scope: string;
}

/** What a valid access token stands for. */
export interface AccessGrant
{
  grantId: string;
  username: string;
  clientId: string;
  scopes: Scope[];
  resource: string;
  expires: Date;
}

/** The address tokens are for: the MCP endpoint. */
export const mcpResource = () => `${config.ai.publicUrl}/mcp`;

const sameResource = (a: string, b: string) => a.replace(/\/$/, '') === b.replace(/\/$/, '');

export class OAuthStore
{
  //// Clients ////

  /** A client that names itself (RFC 7591). The id is ours; the name is only what it said. */
  async registerClient(body: unknown): Promise<OAuthClientRow>
  {
    const metadata = checkClientMetadata(body, 'invalid_client_metadata');
    const [row] = await db.insert(oauthClients)
      .values({ id: `ay_client_${randomBytes(16).toString('base64url')}`, kind: 'dcr', ...metadata })
      .returning();
    return row;
  }

  /**
   * The client behind a client id. A metadata document is read at most once a day; when it
   * cannot be read, the copy from last time still counts, so a client's site being down does
   * not sign its users out.
   */
  async resolveClient(clientId: string | undefined): Promise<OAuthClientRow>
  {
    if (!clientId) throw new OAuthFlowError('invalid_request', 'client_id is missing.');
    const [known] = await db.select().from(oauthClients).where(eq(oauthClients.id, clientId)).limit(1);
    if (!isClientDocumentUrl(clientId))
    {
      if (!known || known.kind !== 'dcr') throw new OAuthFlowError('invalid_client', 'Unknown client.', 401);
      return known;
    }
    if (known && Date.now() - known.fetched.getTime() < config.ai.clientDocument.cacheMs) return known;

    let metadata: ClientMetadata;
    try { metadata = await readClientDocument(clientId); }
    catch (err)
    {
      if (known) return known;
      throw err;
    }
    const [row] = await db.insert(oauthClients)
      .values({ id: clientId, kind: 'cimd', ...metadata })
      .onConflictDoUpdate({ target: oauthClients.id, set: { ...metadata, fetched: new Date() } })
      .returning();
    return row;
  }

  //// Authorization ////

  /**
   * Check an authorization request. Anything wrong is an error for the consent page to show:
   * nothing is sent back to a redirect URI before the client and that URI have been checked,
   * and after that there is little left that can be wrong.
   */
  async checkAuthorization(params: AuthorizationParams): Promise<AuthorizationRequest>
  {
    const client = await this.resolveClient(params.client_id);
    const redirectUri = params.redirect_uri;
    if (!redirectUri || !matchesRedirectUri(client.redirectUris, redirectUri))
    {
      throw new OAuthFlowError('invalid_request', 'redirect_uri is not one this client listed.');
    }
    if (params.response_type !== 'code')
    {
      throw new OAuthFlowError('unsupported_response_type', "response_type must be 'code'.");
    }
    const challenge = params.code_challenge ?? '';
    if (params.code_challenge_method !== 'S256' || !/^[A-Za-z0-9_-]{43,128}$/.test(challenge))
    {
      throw new OAuthFlowError('invalid_request', 'A PKCE code_challenge with method S256 is required.');
    }
    const resource = mcpResource();
    if (params.resource && !sameResource(params.resource, resource))
    {
      throw new OAuthFlowError('invalid_target', `resource must be ${resource}.`);
    }
    if (params.state && params.state.length > 2000)
    {
      throw new OAuthFlowError('invalid_request', 'state is too long.');
    }
    return { client, redirectUri, challenge, state: params.state || null, scopes: parseScopes(params.scope), resource };
  }

  /**
   * The user approved: record the grant and make the one-use code the client exchanges. Every
   * approval is a grant of its own, also for a client the user connected before: the same
   * client on a second machine is a second connection, and ending one leaves the other.
   */
  async approve(username: string, request: AuthorizationRequest, chosen: readonly string[]): Promise<string>
  {
    const scopes = narrowScopes(request.scopes, chosen);
    const grantId = randomUUID();
    await db.insert(oauthGrants).values({
      id: grantId,
      username,
      clientId: request.client.id,
      clientName: request.client.name,
      resource: request.resource,
      scopes,
    });

    const code = mint(CODE_PREFIX);
    await db.insert(oauthCodes).values({
      hash: hash(code),
      grantId,
      clientId: request.client.id,
      redirectUri: request.redirectUri,
      challenge: request.challenge,
      expires: later(config.ai.codeTtl),
    });
    return code;
  }

  //// Tokens ////

  private async issue(grant: OAuthGrantRow): Promise<TokenSet>
  {
    const access = mint(ACCESS_PREFIX);
    const refresh = mint(REFRESH_PREFIX);
    await db.insert(oauthTokens).values([
      { hash: hash(access), grantId: grant.id, kind: 'access', expires: later(config.ai.accessTtl) },
      { hash: hash(refresh), grantId: grant.id, kind: 'refresh', expires: later(config.ai.refreshTtl) },
    ]);
    await db.update(oauthClients).set({ lastUsed: new Date() }).where(eq(oauthClients.id, grant.clientId));
    return { access_token: access, token_type: 'Bearer', expires_in: config.ai.accessTtl, refresh_token: refresh, scope: grant.scopes.join(' ') };
  }

  private async liveGrant(grantId: string): Promise<OAuthGrantRow>
  {
    const [grant] = await db.select().from(oauthGrants).where(and(eq(oauthGrants.id, grantId), isNull(oauthGrants.revoked))).limit(1);
    if (!grant) throw new OAuthFlowError('invalid_grant', 'This connection was ended.');
    return grant;
  }

  private async endGrant(grantId: string): Promise<void>
  {
    await db.update(oauthGrants).set({ revoked: new Date() }).where(and(eq(oauthGrants.id, grantId), isNull(oauthGrants.revoked)));
    await db.delete(oauthTokens).where(eq(oauthTokens.grantId, grantId));
  }

  /**
   * A code for tokens. Claimed in one write, so two exchanges cannot both win; a code offered
   * a second time means someone else has a copy, and the grant it made is ended.
   */
  async exchangeCode(body: { code?: string; client_id?: string; redirect_uri?: string; code_verifier?: string; resource?: string }): Promise<TokenSet>
  {
    if (!body.code || !body.code_verifier || !body.client_id)
    {
      throw new OAuthFlowError('invalid_request', 'code, code_verifier and client_id are required.');
    }
    const codeHash = hash(body.code);
    const [claimed] = await db.update(oauthCodes).set({ used: new Date() })
      .where(and(eq(oauthCodes.hash, codeHash), isNull(oauthCodes.used)))
      .returning();
    if (!claimed)
    {
      const [spent] = await db.select().from(oauthCodes).where(eq(oauthCodes.hash, codeHash)).limit(1);
      if (spent) await this.endGrant(spent.grantId);
      throw new OAuthFlowError('invalid_grant', 'This authorization code is unknown or was used already.');
    }
    if (claimed.expires.getTime() < Date.now()) throw new OAuthFlowError('invalid_grant', 'This authorization code has expired.');
    if (claimed.clientId !== body.client_id) throw new OAuthFlowError('invalid_grant', 'This authorization code was made for another client.');
    if (body.redirect_uri !== undefined && body.redirect_uri !== claimed.redirectUri)
    {
      throw new OAuthFlowError('invalid_grant', 'redirect_uri differs from the authorization request.');
    }
    const proof = createHash('sha256').update(body.code_verifier).digest();
    const expected = Buffer.from(claimed.challenge, 'base64url');
    if (proof.length !== expected.length || !timingSafeEqual(proof, expected))
    {
      throw new OAuthFlowError('invalid_grant', 'code_verifier does not match the code_challenge.');
    }
    const grant = await this.liveGrant(claimed.grantId);
    if (body.resource && !sameResource(body.resource, grant.resource))
    {
      throw new OAuthFlowError('invalid_target', `resource must be ${grant.resource}.`);
    }
    return this.issue(grant);
  }

  /**
   * A refresh token for a new pair; the old one is done. Offered again much later, it is a
   * copy someone kept, and the grant is ended: neither party can tell which of the two is the
   * thief. Offered again within seconds it is a client that lost the answer, and gets one.
   */
  async refresh(body: { refresh_token?: string; client_id?: string; resource?: string }): Promise<TokenSet>
  {
    if (!body.refresh_token) throw new OAuthFlowError('invalid_request', 'refresh_token is required.');
    const tokenHash = hash(body.refresh_token);
    const [token] = await db.select().from(oauthTokens).where(and(eq(oauthTokens.hash, tokenHash), eq(oauthTokens.kind, 'refresh'))).limit(1);
    if (!token || token.expires.getTime() < Date.now())
    {
      throw new OAuthFlowError('invalid_grant', 'This refresh token is unknown or has expired.');
    }
    const grant = await this.liveGrant(token.grantId);
    if (body.client_id !== undefined && body.client_id !== grant.clientId)
    {
      throw new OAuthFlowError('invalid_grant', 'This refresh token belongs to another client.');
    }
    if (body.resource && !sameResource(body.resource, grant.resource))
    {
      throw new OAuthFlowError('invalid_target', `resource must be ${grant.resource}.`);
    }
    if (token.replaced && Date.now() - token.replaced.getTime() > config.ai.refreshRetryGrace * 1000)
    {
      await this.endGrant(grant.id);
      throw new OAuthFlowError('invalid_grant', 'This refresh token was used before. The connection was ended; connect again.');
    }
    if (!token.replaced)
    {
      // Replaced tokens stay for the length of the retry grace, then go with the purge.
      await db.update(oauthTokens).set({ replaced: new Date() }).where(and(eq(oauthTokens.hash, tokenHash), isNull(oauthTokens.replaced)));
    }
    return this.issue(grant);
  }

  /** What an access token stands for, or null: unknown, expired, or of a grant that ended. */
  async verifyAccess(token: string): Promise<AccessGrant | null>
  {
    if (!token.startsWith(ACCESS_PREFIX)) return null;
    const [row] = await db.select({ token: oauthTokens, grant: oauthGrants })
      .from(oauthTokens)
      .innerJoin(oauthGrants, eq(oauthGrants.id, oauthTokens.grantId))
      .where(and(eq(oauthTokens.hash, hash(token)), eq(oauthTokens.kind, 'access'), isNull(oauthGrants.revoked)))
      .limit(1);
    if (!row || row.token.expires.getTime() < Date.now()) return null;
    // For "last used" in Connected apps: to the minute is plenty, and one write a minute at most.
    const stale = new Date(Date.now() - 60_000);
    void db.update(oauthGrants).set({ lastUsed: new Date() })
      .where(and(eq(oauthGrants.id, row.grant.id), or(isNull(oauthGrants.lastUsed), lt(oauthGrants.lastUsed, stale))))
      .catch(() => undefined);
    return {
      grantId: row.grant.id,
      username: row.grant.username,
      clientId: row.grant.clientId,
      scopes: row.grant.scopes as Scope[],
      resource: row.grant.resource,
      expires: row.token.expires,
    };
  }

  /**
   * The client hands a token back (RFC 7009): a refresh token ends the grant, an access token
   * only itself. An unknown token is no error, as the outcome asked for already holds.
   */
  async revokeToken(token: string | undefined): Promise<void>
  {
    if (!token) return;
    const [row] = await db.select().from(oauthTokens).where(eq(oauthTokens.hash, hash(token))).limit(1);
    if (!row) return;
    if (row.kind === 'refresh') await this.endGrant(row.grantId);
    else await db.delete(oauthTokens).where(eq(oauthTokens.hash, row.hash));
  }

  //// Connected apps ////

  /** The user's connections that can still do something: not ended, and with a token left. */
  async listGrants(username: string): Promise<OAuthGrantRow[]>
  {
    const live = db.select({ id: oauthTokens.grantId }).from(oauthTokens).where(gt(oauthTokens.expires, new Date()));
    return db.select().from(oauthGrants)
      .where(and(eq(oauthGrants.username, username), isNull(oauthGrants.revoked), inArray(oauthGrants.id, live)))
      .orderBy(desc(oauthGrants.created));
  }

  /** The clients behind a list of grants, by id; one that was forgotten is simply absent. */
  async clientsById(ids: readonly string[]): Promise<Map<string, OAuthClientRow>>
  {
    if (ids.length === 0) return new Map();
    const rows = await db.select().from(oauthClients).where(inArray(oauthClients.id, [...new Set(ids)]));
    return new Map(rows.map((row) => [row.id, row]));
  }

  /** The user ends a connection. False when it is not theirs, or gone already. */
  async revokeGrant(username: string, grantId: string): Promise<boolean>
  {
    const [grant] = await db.select().from(oauthGrants)
      .where(and(eq(oauthGrants.id, grantId), eq(oauthGrants.username, username), isNull(oauthGrants.revoked))).limit(1);
    if (!grant) return false;
    await this.endGrant(grant.id);
    return true;
  }

  //// Housekeeping ////

  /**
   * Forget what can no longer be used: expired codes and tokens, grants that have neither left
   * (ended, run out, or approved and never collected), and clients that registered themselves
   * and have no grant. Returns how many rows went.
   */
  async purge(): Promise<number>
  {
    const now = new Date();
    const codes = await db.delete(oauthCodes).where(lt(oauthCodes.expires, now)).returning({ hash: oauthCodes.hash });
    const tokens = await db.delete(oauthTokens).where(lt(oauthTokens.expires, now)).returning({ hash: oauthTokens.hash });
    const withTokens = db.select({ id: oauthTokens.grantId }).from(oauthTokens);
    const withCodes = db.select({ id: oauthCodes.grantId }).from(oauthCodes);
    const grants = await db.delete(oauthGrants)
      .where(and(notInArray(oauthGrants.id, withTokens), notInArray(oauthGrants.id, withCodes)))
      .returning({ id: oauthGrants.id });
    const cutoff = new Date(now.getTime() - config.ai.unusedClientDays * 24 * 3600_000);
    const granted = db.select({ id: oauthGrants.clientId }).from(oauthGrants);
    const clients = await db.delete(oauthClients)
      .where(and(eq(oauthClients.kind, 'dcr'), lt(oauthClients.created, cutoff), notInArray(oauthClients.id, granted)))
      .returning({ id: oauthClients.id });
    return codes.length + tokens.length + grants.length + clients.length;
  }
}

export const oauthStore = new OAuthStore();

