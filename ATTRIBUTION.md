# Third-party software

Archiyou itself is Apache-2.0 (see `LICENSE`). This file records the third-party
components that ship *inside* the repository or the built bundle, because those
carry their own terms. Ordinary npm dependencies are not listed here — their
licenses live in their own packages and are resolved by `pnpm install`.

## Bundled WebAssembly binaries

These are committed binaries (or base64 strings), so they are redistributed by
this repository and by anything built from it.

### cadrs — the brep kernel, `packages/cadrs-wasm/`

The brep kernel is [cadrs](https://github.com/netrondev/cadrs), a B-rep CAD kernel in pure
Rust, Copyright (c) 2026 Rouan van der Ende, under **MIT OR Apache-2.0** (at your option).
Its sources are not vendored in this repository: `packages/cadrs-wasm/fetch-kernel.sh`
fetches them at a pinned commit and applies the small patches in
`packages/cadrs-wasm/patches/` (they widen what its shape layer exposes to the binding).
`packages/cadrs-wasm/build.sh` compiles the kernel and Archiyou's binding (`src/lib.rs`,
Apache-2.0) to WebAssembly, which ships base64-inlined in
`packages/cadrs-wasm/ts/cadrs-wasm-binary.ts` and in the `@archiyou/cadrs-wasm` package.

| | |
| --- | --- |
| cadrs revision | `457433cffc6eca1363a77ef722b16e26282d2638` |
| Patches | `packages/cadrs-wasm/patches/*.patch` |
| Build | `packages/cadrs-wasm/build.sh` (wasm-pack, `--target web`) |

The compiled binary also contains the Rust crates the kernel depends on (nalgebra,
serde and others, each MIT and/or Apache-2.0) and wasm-bindgen glue (MIT or Apache-2.0).

Until December 2026 the brep kernel was Open CASCADE Technology 7.6 (LGPL-2.1 with the Open
CASCADE exception), compiled through opencascade.js. It is no longer in the repository or in
any package built from it; earlier releases that shipped it kept its license texts and the
written offer for its source beside the binary.

### meshup — `packages/meshup/` (git submodule)

Apache-2.0. Its own `LICENSE`, `NOTICE` and `THIRD-PARTY-NOTICES.txt` apply and
are authoritative. Summarised: the Rust geometry kernel is a fork of
[csgrs](https://github.com/timschmidt/csgrs) by Timothy Schmidt, itself derived
from [csg.js](https://github.com/evanw/csg.js) by Evan Wallace, under the **MIT
License**. The compiled WASM is embedded as base64 in
`src/meshup-js-binary.ts`, so the MIT-licensed work is present in any bundle
that includes meshup.

The submodule also vendors several Rust crates under `rust/` (geo-buf,
hershey-fonts, hypercurve, hyperlattice, hyperlimit, hyperreal, hypersolve),
each with its own LICENSE file in-tree. Consult the submodule for those terms.

### gdrr2bp — `packages/gdrr2bp-wasm/`, published as `@archiyou/gdrr2bp-wasm`

A WebAssembly build of [JeroenGar/gdrr-2bp](https://github.com/JeroenGar/gdrr-2bp), a
goal-driven ruin & recreate heuristic for 2D guillotine bin packing, vendored under `src/`
with an Archiyou wasm entry point and TypeScript wrapper. **MIT**, and `@archiyou/core`
depends on the published package, so the notice travels with it:

> MIT License
>
> Copyright (c) 2026 Jeroen Gardeyn
> Copyright (c) 2026 Mark van der Net / Archiyou
>
> Permission is hereby granted, free of charge, to any person obtaining a copy of this
> software and associated documentation files (the "Software"), to deal in the Software
> without restriction, including without limitation the rights to use, copy, modify, merge,
> publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons
> to whom the Software is furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or
> substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED,
> INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR
> PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE
> FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
> OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
> DEALINGS IN THE SOFTWARE.

The same text is in `packages/gdrr2bp-wasm/LICENSE`.

### COLLADA writer — `packages/collada-wasm/`, published as `@archiyou/collada-wasm`

The Rust writer builds on a **vendored copy of
[5mattmatt1/collada_io](https://github.com/5mattmatt1/collada_io)** under `src/collada_io/`.
That project ships no LICENSE file, but its `Cargo.toml` declares `MIT OR Apache-2.0`; the MIT
option is taken. Archiyou's own code in this package — the writer, the wasm entry point and the
TypeScript wrapper — is MIT as well, so the package is MIT throughout. Both copyrights are in
`packages/collada-wasm/LICENSE`.

> ⚠️ Confirm before relying on this. The declared licence lives only in the upstream
> `Cargo.toml`, which is how crates.io records a grant, but there is no licence text in that
> repository to point at. This package's `package.json` claimed Apache-2.0 until 2026-08-19,
> which contradicted its own `Cargo.toml`.

The JavaScript glue in `ts/wasm/` is generated by
[wasm-bindgen](https://github.com/rustwasm/wasm-bindgen), dual-licensed **MIT or Apache-2.0**;
the same applies to the glue in `packages/gdrr2bp-wasm/pkg/`.

## Fonts

Hershey vector fonts (via meshup's `hershey-fonts`) are in the public domain.
The webfonts used by the editor UI (Plus Jakarta Sans, Outfit, JetBrains Mono)
are loaded from Google Fonts at runtime and are **not** redistributed here; all
three are SIL Open Font License 1.1.

The exception is `apps/server/assets/fonts/`: Outfit SemiBold and Plus Jakarta Sans
Regular and SemiBold as static TTFs (the Google Fonts builds), which the server needs
on disk to draw text on a configurator's social card. They are SIL Open Font License
1.1, and the licence texts with their copyright lines sit beside them
(`OFL-Outfit.txt`, `OFL-PlusJakartaSans.txt`).

## Runtime CDN dependencies

The editor fetches these at runtime rather than bundling them. They are not
redistributed by this repository, but they are third-party code executing in the
page, and the Content-Security-Policy in the repo-root `Caddyfile` has to allow
them:

| Source | Used for | License |
| --- | --- | --- |
| `cdn.jsdelivr.net/npm/lucide-static` | UI icons (`apps/editor/src/icons.ts`) | ISC |
| `www.gstatic.com/draco/...` | Draco mesh decoder (`packages/ui/src/viewer/model-viewer.ts`) | Apache-2.0 |
| `fonts.googleapis.com` / `fonts.gstatic.com` | webfonts (`apps/editor/index.html`) | OFL-1.1 |

Vendoring these would make the app self-contained and let the CSP tighten to
`'self'`.

## Encoders in the editor bundle

The Animation tool records an animation as a video or an animated GIF with two npm
libraries. They are bundled into the editor, each in a chunk of its own that is loaded only
when someone records (`packages/ui/src/viewer/animation-recorder.ts`), so they are
redistributed by anything built from this repository:

| Library | Used for | License |
| --- | --- | --- |
| [mediabunny](https://github.com/Vanilagy/mediabunny) | the MP4 container around the browser's own H.264 encoder | MPL-2.0 |
| [gifenc](https://github.com/mattdesl/gifenc) | quantising and writing animated GIFs | MIT |

mediabunny is used unmodified. MPL-2.0 is a file-level copyleft: its source files, as they
are in the built chunk, are those of the version in `pnpm-lock.yaml`, published on npm and
in its repository, and the MPL notice at the head of each file stays in the built chunk. A
change to one of its files would have to be published under MPL-2.0 too; Archiyou's own code
that calls it is not affected.

gifenc's files carry no notice of their own, so it is here:

> The MIT License (MIT)
> Copyright (c) 2017 Matt DesLauriers
>
> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
> EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
> MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.
> IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
> DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
> OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE
> OR OTHER DEALINGS IN THE SOFTWARE.

## Script modules

Script modules are built and distributed from their own repositories and are not
part of this one (see [`modules/README.md`](modules/README.md)) — nothing under
`modules/` is tracked here. A module that redistributes third-party data or code
carries its own attribution file alongside its bundle; this list covers only what
ships *inside* this repository.
