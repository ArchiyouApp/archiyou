/**
 * cadrs-wasm: public entry point.
 *
 * The cadrs B-rep kernel behind a handle API. `init()` loads the module once and returns the
 * kernel namespace: constructors (`makeBox`, `makeLine`, ...), operations on several shapes
 * (`fuse`, `cut`, `common`, `loft`, `project`, ...) and the `KShape` class with the rest.
 *
 * ```ts
 * import { init } from '@archiyou/cadrs-wasm';
 * const k = await init();
 * const box = k.makeBox(100, 50, 30, [0, 0, 0]);
 * const hole = k.makeCylinder(10, 60, [50, 25, -10], [0, 0, 1], 360);
 * console.log(k.cut(box, [hole]).volume());
 * ```
 *
 * Shapes are immutable: every operation returns a new `KShape`. A handle is freed when it is
 * garbage collected (or explicitly, with `free()`).
 */
import type * as Glue from '../pkg/cadrs_wasm.js';

export type { KShape, KMesh } from '../pkg/cadrs_wasm.js';

/** The kernel's functions and classes. */
export type Kernel = Omit<typeof Glue, 'default' | 'initSync' | 'start'>;

let kernel: Kernel | null = null;
let loading: Promise<Kernel> | null = null;

/** The functions that take an array of shapes, and the methods that do. */
const ARRAY_FUNCTIONS = ['makeWire', 'chainEdges', 'makeFace', 'makeFaces', 'makeShell', 'makeCompound',
    'fuse', 'cut', 'common', 'split', 'loft', 'loftShell', 'bounds', 'exportStep', 'exportStl', 'exportBrep', 'project'] as const;
const ARRAY_METHODS = ['filleted', 'chamfered', 'hollowed'] as const;

/**
 * wasm-bindgen MOVES an array of handles into the kernel: the caller's handles are dead after
 * the call. So every array of shapes is handed over as copies (a copy is a counted reference,
 * not a clone of the geometry) and the caller's shapes stay usable.
 */
function guarded(glue: typeof Glue): Kernel
{
    const copies = (a: unknown) => Array.isArray(a) && a.every((s) => s instanceof glue.KShape)
        ? a.map((s) => (s as Glue.KShape).copy())
        : a;
    const guard = <F extends (...args: any[]) => any>(fn: F, self?: unknown) =>
        function(this: unknown, ...args: any[]){ return fn.apply(self ?? this, args.map(copies)); } as F;

    const out: Record<string, unknown> = { ...glue };
    ARRAY_FUNCTIONS.forEach((name) => { out[name] = guard(glue[name] as (...args: any[]) => any, glue); });
    ARRAY_METHODS.forEach((name) =>
    {
        const proto = glue.KShape.prototype as unknown as Record<string, (...args: any[]) => any>;
        proto[name] = guard(proto[name]);
    });
    delete out.default;
    delete out.initSync;
    delete out.start;
    return out as Kernel;
}

/**
 * URL of the kernel's .wasm file, or null where it cannot be fetched.
 *
 * `new URL('<string literal>', import.meta.url)` must keep exactly this shape: it is the only
 * form Vite/Rollup and webpack 5 recognise and turn into an emitted, hashed asset. A path in a
 * const, a concatenation or a template literal becomes a URL to a file nobody emitted.
 * `../pkg/` resolves from ts/ (the workspace) and from dist/ (the published package) alike, to
 * the one copy in pkg/, which therefore ships (package.json `files`).
 *
 * Only http(s): in Node import.meta.url is a file: URL that fetch() cannot read, so Node goes
 * straight to the base64.
 */
function wasmFileUrl(): URL | null
{
    try
    {
        const url = new URL('../pkg/cadrs_wasm_bg.wasm', import.meta.url);
        return (url.protocol === 'http:' || url.protocol === 'https:') ? url : null;
    }
    catch
    {
        return null;
    }
}

/** The .wasm file as a response, or null when it is not there. `ok` alone is not enough: a host
 *  with an SPA fallback answers 200 with index.html. */
async function fetchWasmFile(): Promise<Response | null>
{
    const url = wasmFileUrl();
    if (!url){ return null; }
    try
    {
        const res = await fetch(url);
        if (!res.ok || (res.headers.get('content-type') ?? '').includes('html'))
        {
            await res.body?.cancel();
            return null;
        }
        return res;
    }
    catch
    {
        return null;
    }
}

/** The kernel inlined as base64 (~10 MB of JS). A dynamic import on purpose: it keeps the
 *  base64 in its own lazy chunk that only downloads when the .wasm file could not be used. */
async function inlinedWasmBytes(): Promise<Uint8Array>
{
    const { CADRS_WASM_BASE64 } = await import('./cadrs-wasm-binary');
    return typeof Buffer !== 'undefined'
        ? Buffer.from(CADRS_WASM_BASE64, 'base64')
        : Uint8Array.from(atob(CADRS_WASM_BASE64), (c) => c.charCodeAt(0));
}

/**
 * Load the kernel (once; later calls return the same namespace).
 *
 * In a browser the .wasm file comes first: streamed and compiled while it downloads, and the
 * base64 chunk never goes over the wire. Where that file cannot be fetched or instantiated
 * (Node, file: URLs, a host that does not serve it), the inlined base64 is used.
 */
export async function init(): Promise<Kernel>
{
    if (kernel){ return kernel; }
    loading ??= (async () =>
    {
        const glue = await import('../pkg/cadrs_wasm.js');
        const res = await fetchWasmFile();
        const streamed = res
            ? await glue.default({ module_or_path: res }).then(() => true, (e: unknown) =>
            {
                // Retrying is safe: the glue keeps the instance only once instantiation succeeded.
                console.warn('cadrs-wasm: cadrs_wasm_bg.wasm could not be instantiated, using the inlined base64 kernel.', e);
                return false;
            })
            : false;
        if (!streamed)
        {
            if (!res && wasmFileUrl()){ console.info('cadrs-wasm: cadrs_wasm_bg.wasm not reachable, using the inlined base64 kernel.'); }
            glue.initSync({ module: await inlinedWasmBytes() });
        }
        kernel = guarded(glue);
        return kernel;
    })();
    loading.catch(() => { loading = null; });
    return loading;
}

/** The loaded kernel. Throws when `init()` has not finished. */
export function getKernel(): Kernel
{
    if (!kernel)
    {
        throw new Error('cadrs-wasm: the kernel is not loaded. Call `await init()` first.');
    }
    return kernel;
}
