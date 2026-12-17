/**
 * oauth/errors.ts — an OAuth error as the protocol names it (RFC 6749 §5.2, RFC 7591 §3.2.2).
 * The routes answer these as `{ error, error_description }`, which is what clients parse.
 */

export type OAuthFlowErrorCode =
  | 'invalid_request'
  | 'invalid_client'
  | 'invalid_grant'
  | 'invalid_scope'
  | 'invalid_target'
  | 'access_denied'
  | 'unsupported_grant_type'
  | 'unsupported_response_type'
  | 'invalid_redirect_uri'
  | 'invalid_client_metadata';

export class OAuthFlowError extends Error
{
  constructor(public readonly code: OAuthFlowErrorCode, message: string, public readonly status = 400)
  {
    super(message);
  }
}
