/**
 * bridge.ts
 *
 * The one way out of a hermetic Runner (plans/SAFE_EXEC.md §4).
 *
 * A script, core and the kernels run together as one untrusted unit: behind a wall (in
 * the browser a page of another origin whose CSP lets no request leave, on the server a
 * process without network) and without a token. What a run still has to fetch (a shared
 * component, an $import() asset, a module bundle, a font) it asks of the trusted side
 * through a RunnerBridge. That side decides what is allowed and makes the request itself.
 *
 * So nothing here is a security check. The checks live with whoever implements
 * RunnerBridge (the editor: apps/editor/src/sandbox/bridge.ts), and they have to hold
 * against any request at all: a script that got out of its scope can call the bridge
 * with whatever it likes.
 */

/** A request the hermetic side cannot make itself. Plain data, so it crosses a
 *  MessagePort or a pipe as it is. */
export interface BridgeFetchRequest
{
    url: string
    method?: string
    headers?: Record<string, string>
    body?: string
}

/** The answer. Status 0: no response at all (refused, or the network failed);
 *  `statusText` then says why. */
export interface BridgeFetchResponse
{
    status: number
    statusText?: string
    headers?: Record<string, string>
    body?: ArrayBuffer
}

export interface RunnerBridge
{
    fetch(request: BridgeFetchRequest): Promise<BridgeFetchResponse>
}

export interface BridgeFetchOptions
{
    /** Requests the hermetic side makes itself: its own static files (kernel wasm, code
     *  chunks, textures). blob: and data: URLs always are. */
    isLocal: (url: URL) => boolean
    /** What relative URLs are relative to. Default: the location of this global scope. */
    baseUrl?: string
    /** The scope whose fetch is replaced. Default: globalThis. */
    scope?: { fetch: typeof fetch }
}

/** Statuses a Response may not carry a body with */
const NULL_BODY_STATUSES = [101, 103, 204, 205, 304];

/**
 * Replace fetch() of this global scope by one that asks the bridge for everything that is
 * not local. Core keeps calling fetch() as it always did; where the request is made is
 * decided here, in one place, instead of at each of its call sites.
 *
 * Returns the function that puts the original fetch back.
 */
export function installBridgeFetch(bridge: RunnerBridge, options: BridgeFetchOptions): () => void
{
    const scope = options.scope ?? (globalThis as unknown as { fetch: typeof fetch });
    const nativeFetch = scope.fetch;
    const baseUrl = options.baseUrl ?? (globalThis as any).location?.href;

    const bridgedFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> =>
    {
        const given = (typeof input === 'string' || input instanceof URL) ? String(input) : input.url;
        const url = new URL(given, baseUrl);

        if(url.protocol === 'blob:' || url.protocol === 'data:' || options.isLocal(url))
        {
            return nativeFetch.call(scope, input as any, init);
        }

        const headers: Record<string, string> = {};
        new Headers(init?.headers).forEach((value, name) => { headers[name] = value; });
        if(init?.body !== undefined && init.body !== null && typeof init.body !== 'string')
        {
            throw new TypeError(`fetch(${url.origin}): only text can be sent from a sandboxed run`);
        }

        const answer = await bridge.fetch({
            url: url.href,
            method: init?.method ?? 'GET',
            headers,
            body: (init?.body as string | null | undefined) ?? undefined,
        });

        // What fetch() does when no response came: reject. Callers already handle that.
        if(!answer || !(answer.status >= 200 && answer.status <= 599))
        {
            throw new TypeError(`Failed to fetch ${url.href}${answer?.statusText ? `: ${answer.statusText}` : ''}`);
        }

        return new Response(
            NULL_BODY_STATUSES.includes(answer.status) ? null : (answer.body ?? null),
            { status: answer.status, statusText: answer.statusText ?? '', headers: answer.headers ?? {} },
        );
    };

    scope.fetch = bridgedFetch as typeof fetch;
    return () => { scope.fetch = nativeFetch; };
}
