# A search param: an address in, the plot and its neighbours out

| | |
|---|---|
| Dates | 2026-12-13 → (open) |
| Model | Claude Opus 5.5 (claude-opus-5-5), Claude Code agent |
| Tool | Claude Code as agent (research, then implementation in a worktree) |
| Human | Mark van der Net: asked to research using the vergunningvrij API (plots, buildings) as input of a script, with a search box and suggestions; rejected a geometry param with the API hard-coded ("does not scale") for a generic search param with a fetch before the run and the existing caches; approved the design and asked to fix the CityJSON reading first |
| Branch | searchparam |
| Session transcript | kept locally; the prompts are reproduced in full below |

## Prompts (verbatim, local time)
(filled when the unit closes)

## Plan (agent output, reviewed by the human before implementation)

### Research: what was there
- **vergunningvrij.org API** (`permit-free/apps/api`, `CITYJSON.md`): `GET /api/suggest?q=` gives up to 8 suggestions,
  addresses with an `id` (the BAG verblijfsobject) and `plot: true/false`, and areas (postcode, street, place);
  `GET /api/plot/:id/cityjson` gives the plot as CityJSON 2.0 (EPSG:7415, origin in `transform.translate`): the
  parcel, the permit-free zones and volumes, the house and the neighbours (3D BAG LoD 2.2), lines, and
  CityObjectGroups. CORS `*`, GET only, 300 requests per minute per IP. Engweg 78, Hoogland: 94 KB, 22 KB gzipped.
- **Archiyou**: the `geometry` param (develop) with GeoJSON and CityJSON reading (`importer/GeoJsonSite.ts`,
  `importer/CityJsonSite.ts`), the value in the link's fragment, the host page's `geometry` command.
- **What the real file showed** (read through `GeometryValue.build`): 4 shapes, the plot and three whole groups,
  because a `CityObjectGroup` counted as a parent; the ground was the lowest point of the file (a neighbour, 0.55 m
  below the plot); `MultiLineString` was dropped.
- **Caches**: the Runner keeps prefetched `$import()` assets by URL; the proxy answers with `max-age=300`; the
  server keeps run results per variant (a hash of the values). `$import()` takes only a URL written out in the code.
- **Network**: the site's CSP allows `connect-src 'self'`; the asset proxy (`/api/proxy`) allows 60 requests per
  minute per IP, and the source then sees one IP (the server) for everyone.

### Design (the second one; the first, a geometry param filled by a hard-coded vergunningvrij control, was rejected)
1. **CityJSON fixes** (shared with the geometry param): a CityObjectGroup is not a parent, its members are objects
   of their own and name it in `metadata.groups`; lines as open curves; the ground from the plot (`ground`,
   `b3_h_maaiveld`, `groundNapM`, else the plot's own lowest point); `select` keeps only some roles, ids, types
   or groups (GeoJSON too), the plot still setting the origin; `info.plot` holds the plot's attributes.
2. **A `search` param type**, generic:
   ```js
   $PARAMS.define('SITE', 'search', {
     suggest: { url: 'https://vergunningvrij.org/api/suggest?q={q}', items: 'suggestions', detail: 'context', pick: 'plot' },
     load: 'https://vergunningvrij.org/api/plot/{id}/cityjson',
     formats: ['cityjson'], lod: 2.2,
   });
   $SITE                // the geometry of the loaded data
   $PARAMS.SITE.value   // { id, label }
   ```
   - The value is what was picked, `{ id, label }`, small; in a link `?SITE=<id>|<label>` (a bare id works too).
   - `suggest` paths into the JSON answer, so other sources (PDOK's address search: `items: 'response.docs'`,
     `label: 'weergavenaam'`) need no code. A suggestion that cannot be picked fills the box to type on from.
   - `load` with `{id}` (URL-encoded): the Runner fetches it before the run from the stored definition and the
     request's value, keeps it by URL (capped), and reads it as a geometry param reads a file. A param defined in
     code for the first time gets its data on a second run inside the same `execute()`.
   - Without `load` the param is just a search-and-pick.
3. **Network**: the suggestions and the data go through the asset proxy (any host can be a source); the proxy
   keeps small answers for 5 minutes and serves them again without asking the source or counting them.
4. **UI**: `param-item-search` (editor and configurator), the define menu, the social card shows the label, the
   project links carry `id|label`. CLI: `-p SITE=<id>` keeps the id's leading zero.

### Notes from implementation
- Test fixture `vergunningvrij-engweg78.city.json`: the API's answer for Engweg 78, cut down to 4 neighbour
  buildings and 3 neighbour parcels (22 KB). `address_site_test.js`: the search param with that address as default.
- An LoD fallback is only reported for objects that have 3D: parcels and lines have LoD 0 alone.
- The proxy's rate-limit test asked the same URL three times; with kept answers it now asks three URLs, and two
  tests cover the kept answers.
- `GeometryValue.build` takes bytes too (`{ bytes, mime }`), so loaded data is not base64-encoded to be decoded.
- Checked: core, editor, ui, server and CLI tests (5 core tests fail on develop as well in this worktree: fonts,
  version, sdk types, IFC fixture, bake); the control in Chromium (Playwright container) against the live
  suggestions through an intercepted proxy; `archiyou run address_site_test.js` against the live API (86 parts,
  the plot's attributes printed).
- Left for later: translations of the control's strings; a host page command to set a search value (the `apply`
  command already takes `SITE=<id>|<label>`).

## Review and decisions by the human
- Asked for research first: what is needed and what is already there.
- Rejected the first design (the geometry param with the file as its value and a vergunningvrij control):
  "Using geometry and hard coding vergunningvrij api does not scale. Alternative does need a cache, but we have one
  right?" → the generic search param, fetched before the run, with the Runner's and the proxy's caches.
- Approved the design: "I like the design for the search param. Fix the cityjson and then implement it. Use
  worktree searchparam".

## Commits
| Commit | Subject | Prompt it answers |
|---|---|---|
