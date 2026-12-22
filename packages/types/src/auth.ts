/**
 * auth.ts — shared auth DTOs (TypeBox schemas + derived TS types).
 *
 * Single source of truth for the request/response shapes exchanged between
 * apps/editor and apps/server. The server validates requests with these
 * schemas (Check/Errors from 'typebox/value'); the editor imports the derived
 * types for its API client.
 */

import { Type, type Static } from 'typebox';

//// REQUESTS ////

export const RegisterRequestSchema = Type.Object({
  email: Type.String({ format: 'email', minLength: 3 }),
  password: Type.String({ minLength: 8, maxLength: 200 }),
  name: Type.Optional(Type.String({ maxLength: 200 })),
});
export type RegisterRequest = Static<typeof RegisterRequestSchema>;

export const LoginRequestSchema = Type.Object({
  // Login identifier: an email address OR a username handle. Kept named `email`
  // for backward compatibility with the editor client.
  email: Type.String({ minLength: 3 }),
  password: Type.String({ minLength: 1 }),
});
export type LoginRequest = Static<typeof LoginRequestSchema>;

/** Request a password-reset email. Always answered with 200 (no account enumeration). */
export const ForgotPasswordRequestSchema = Type.Object({
  email: Type.String({ minLength: 3 }),
});
export type ForgotPasswordRequest = Static<typeof ForgotPasswordRequestSchema>;

/** Complete a reset with the emailed token + a new password. Returns an AuthResponse
 *  (the user is signed straight in). */
export const ResetPasswordRequestSchema = Type.Object({
  token: Type.String({ minLength: 1 }),
  password: Type.String({ minLength: 8, maxLength: 200 }),
});
export type ResetPasswordRequest = Static<typeof ResetPasswordRequestSchema>;

/** Confirm an email address with the token from the verification email. */
export const VerifyEmailRequestSchema = Type.Object({
  token: Type.String({ minLength: 1 }),
});
export type VerifyEmailRequest = Static<typeof VerifyEmailRequestSchema>;

//// SETTINGS ////

/** A language as the settings keep it: a base code ('nl', 'pt'), never a region. */
const SettingsLocaleSchema = Type.String({ pattern: '^[a-z]{2,3}$' });

/**
 * A person's settings (apps/editor/src/state/settings.ts). Kept in the browser for
 * everyone, and on the account when signed in, so they follow the person to another
 * browser. A missing key is the default: the browser's language, the units the script
 * was written in, the system's theme.
 */
export const UserSettingsSchema = Type.Object({
  /** Language of Archiyou and the default of configurators, help and documents */
  locale: Type.Optional(SettingsLocaleSchema),
  /** Units a configurator shows its model in, whatever its script uses */
  unitSystem: Type.Optional(Type.Union([Type.Literal('metric'), Type.Literal('imperial')])),
  theme: Type.Optional(Type.Union([Type.Literal('light'), Type.Literal('dark'), Type.Literal('system')])),
}, { additionalProperties: false });
export type UserSettings = Static<typeof UserSettingsSchema>;

/** PATCH /auth/me/settings: the keys to change; null takes a key back to its default */
export const UserSettingsPatchSchema = Type.Object({
  locale: Type.Optional(Type.Union([SettingsLocaleSchema, Type.Null()])),
  unitSystem: Type.Optional(Type.Union([Type.Literal('metric'), Type.Literal('imperial'), Type.Null()])),
  theme: Type.Optional(Type.Union([Type.Literal('light'), Type.Literal('dark'), Type.Literal('system'), Type.Null()])),
}, { additionalProperties: false });
export type UserSettingsPatch = Static<typeof UserSettingsPatchSchema>;

//// RESPONSES ////

/** The safe, client-facing view of a user (never includes passwordHash). */
export const PublicUserSchema = Type.Object({
  id: Type.String(),
  email: Type.Union([Type.String(), Type.Null()]),
  name: Type.Union([Type.String(), Type.Null()]),
  avatarUrl: Type.Union([Type.String(), Type.Null()]),
  emailVerified: Type.Boolean(),
  /** Ids of the gated script modules this account may use (see modules/README.md).
   *  Lets the editor show a module as unlocked; it is never the authority — the
   *  server re-checks the database on every bundle fetch and module call. */
  modules: Type.Array(Type.String()),
  /** Operator account: the editor shows the Admin entry and lets /admin render.
   *  Presentation only — every admin route re-reads the column (routes/admin.ts),
   *  so a stale value here buys nothing. */
  isAdmin: Type.Boolean(),
  /** The account's settings. Only in the view of yourself (login, /auth/me); optional so
   *  a user shape from elsewhere (the people picker) needs none. */
  settings: Type.Optional(UserSettingsSchema),
});
export type PublicUser = Static<typeof PublicUserSchema>;

export const AuthResponseSchema = Type.Object({
  token: Type.String(),
  user: PublicUserSchema,
});
export type AuthResponse = Static<typeof AuthResponseSchema>;

/** JWT payload we sign for our own session tokens. */
export interface AuthTokenClaims {
  sub: string; // user id
  email: string | null;
  name: string | null;
}

/** JWT payload for a password-reset link — a distinct, short-lived token kind.
 *  `pfp` fingerprints the password hash at issue time so the link is single-use. */
export interface ResetTokenClaims {
  sub: string;      // user id
  type: 'reset';
  pfp: string;      // fingerprint of the password hash at issue time
}

/** JWT payload for an email-verification link. `type` keeps it from being usable
 *  as a session or reset token, and `email` binds it to the address that was
 *  confirmed, so a pending link stops working if the address changes. */
export interface VerifyTokenClaims {
  sub: string;      // user id
  type: 'verify';
  email: string;    // address being confirmed
}
