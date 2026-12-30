/**
 * Central route configuration.
 *
 * Routes are public and login is opt-in via the nav-bar Sign in button — with one
 * exception: /admin redirects anyone who is not an operator. That guard is a
 * courtesy, not a control. It only keeps a non-operator from landing on a screen
 * whose every request would 403; the actual gate is requireAdmin on the server
 * (apps/server/src/routes/admin.ts), which re-reads users.is_admin per request.
 */

import { Router, type Route } from '@vaadin/router';

import { userState } from '../../state/core.js';
import { authReady } from '../../services/auth-service.js';
import { sendPageView, visitPath } from '../../services/signals.js';

export const routes: Route[] = [
  // --- OAuth pages (no layout) ---
  {
    path: '/login',
    component: 'page-login',
    action: async () => { await import('../../pages/login.js'); },
  },
  {
    path: '/callback',
    component: 'page-callback',
    action: async () => { await import('../../pages/callback.js'); },
  },
  {
    path: '/forgot-password',
    component: 'page-forgot-password',
    action: async () => { await import('../../pages/forgot-password.js'); },
  },
  {
    path: '/reset-password',
    component: 'page-reset-password',
    action: async () => { await import('../../pages/reset-password.js'); },
  },
  {
    // Landing page for the link in the confirmation email; the server builds
    // this URL from FRONTEND_URL (apps/server/src/routes/auth.ts).
    path: '/verify-email',
    component: 'page-verify-email',
    action: async () => { await import('../../pages/verify-email.js'); },
  },

  // --- An AI client asks to act for the signed-in user (routes/oauth.ts on the server).
  //     Standalone like the sign-in pages: the user comes from another app and goes back ---
  {
    path: '/oauth/authorize',
    component: 'page-oauth-authorize',
    action: async () => { await import('../../pages/oauth-authorize.js'); },
  },

  {
    // Landing page for the unsubscribe link in a community mail (pages/unsubscribe.ts); the
    // server builds the link (apps/server/src/services/EmailOptouts.ts).
    path: '/unsubscribe',
    component: 'page-unsubscribe',
    action: async () => { await import('../../pages/unsubscribe.js'); },
  },

  // --- "Save as project" from a configurator: keeps the design through sign-in, sign-up
  //     and email confirmation, then opens the new project (pages/project-new.ts). Before
  //     the layout's projects/:id, which would take "new" for an id ---
  {
    path: '/projects/new',
    component: 'page-project-new',
    action: async () => { await import('../../pages/project-new.js'); },
  },

  // --- Published configurator (standalone, no nav-bar — embeddable) ---
  {
    path: '/configurators/:user/:scriptAndVersion',
    component: 'page-published-configurator',
    action: async () => { await import('../../pages/published-configurator.js'); },
  },

  // --- A delivery, as the professional's client opens it from the email (standalone, no
  //     account and no CAD kernel: the files are frozen) ---
  {
    path: '/d/:token',
    component: 'page-delivery',
    action: async () => { await import('../../pages/delivery.js'); },
  },

  // --- Share a build of an open design, or ask about it: where the QR code on its plans
  //     lands (standalone, phone first, no CAD kernel). Before the layout's designs/:author/:name ---
  {
    path: '/designs/:author/:name/share',
    component: 'page-design-share',
    action: async () => { await import('../../pages/design-share.js'); },
  },

  // --- App (with nav-bar layout) ---
  {
    path: '/',
    component: 'layout-main',
    // Its pages ask the server for the signed-in user's data as they open, so they wait for
    // the session check (instant without a stored token): too early, the projects list and
    // a project read "signed out" and never load
    action: async () => { await Promise.all([import('../../layouts/layout-main.js'), authReady.catch(() => null)]); },
    children: [
      {
        path: '',
        action: (_ctx, commands) => commands.redirect('/editor'),
      },
      {
        // /browser/{section}; /browser is Home (pages/browser.ts)
        path: 'browser/:section?',
        component: 'page-browser',
        action: async () => { await import('../../pages/browser.js'); },
      },
      {
        // The catalogue of open designs (pages/community.ts)
        path: 'community',
        component: 'page-community',
        action: async () => { await import('../../pages/community.js'); },
      },
      {
        // One open design: its configurator, framed, and what it is (pages/design.ts)
        path: 'designs/:author/:name',
        component: 'page-design',
        action: async () => { await import('../../pages/design.js'); },
      },
      // Script deep links (see services/script-links.ts):
      //   /editor/{author}/{name}[:{version}]  someone else's shared script
      //   /editor/{name}[:{version|latest}]    one of my own
      // The two-segment form is registered first so it wins over the optional
      // single-segment one.
      {
        path: 'editor/:author/:scriptAndVersion',
        component: 'page-editor',
        action: async () => { await import('../../pages/editor.js'); },
      },
      {
        path: 'editor/:scriptAndVersion?',
        component: 'page-editor',
        action: async () => { await import('../../pages/editor.js'); },
      },
      {
        // A professional's project (pages/project.ts). Inside the layout: making the files
        // of a delivery runs the script, so the page needs the CAD worker.
        path: 'projects/:id',
        component: 'page-project',
        action: async () => { await import('../../pages/project.js'); },
      },
      {
        // Connect an AI client, and the apps that are connected (pages/connections.ts)
        path: 'connections',
        component: 'page-connections',
        action: async () => { await import('../../pages/connections.js'); },
      },
      {
        // Language, units and theme, for everyone; on the account when signed in (pages/settings.ts)
        path: 'settings',
        component: 'page-settings',
        action: async () => { await import('../../pages/settings.js'); },
      },
      {
        // /admin/{section}; /admin shows the first section (pages/admin.ts)
        path: 'admin/:section?',
        component: 'page-admin',
        action: async (_ctx, commands) => {
          // userState is derived from the auth service's restored session, which the
          // parent route waited for.
          if (!userState.get().isAdmin) return commands.redirect('/editor');
          await import('../../pages/admin.js');
          return undefined;
        },
      },
    ],
  },

  // --- 404 catch-all ---
  {
    path: '(.*)',
    action: (_ctx, commands) => commands.redirect('/editor'),
  },
];

export function initRouter(outlet: HTMLElement): Router {
  // Every page the router opens is a visit (redirects are followed first). What pages do to the
  // address themselves, with history.replaceState, is not.
  window.addEventListener('vaadin-router-location-changed', (event) => {
    const { routes: matched, params } = event.detail.location;
    sendPageView(visitPath(matched.map((route) => route.path), params));
  });
  const router = new Router(outlet);
  router.setRoutes(routes);
  return router;
}
