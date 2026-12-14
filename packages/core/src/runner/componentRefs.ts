/**
 * componentRefs — parse the `$component(...)` references out of script source.
 *
 * Lives outside Runner because two very different callers need the same answer:
 *
 *   - the Runner, to prefetch every referenced component before execution;
 *   - the editor, to work out which of the author's workspace scripts a script
 *     depends on when publishing it as a configurator (those get auto-shared, so a
 *     visitor's Runner can read them — see Runner._getSharedComponentScript).
 *
 * The editor cannot ask a Runner: constructing one loads the WASM kernel, and the
 * publish menu runs on the main thread. So the parsing is plain string work here,
 * with Runner delegating to it — one implementation, one behaviour.
 *
 * Parsing is deliberately lexical (quote/paren aware, not a JS parser): a
 * `$component()` whose first argument is not a string literal cannot be resolved
 * ahead of execution by any means, and is reported as a cache miss at call time.
 */

/** A `$component(...)` call found in source: the whole call text, and its first
 *  argument with any surrounding quotes stripped (a path, a name, or inline code). */
export interface ComponentCall
{
    full: string;
    content: string;
}

/** The code with its comments blanked out (each character a space, line breaks kept), so a
 *  scan for `$component('…')` or `$records('…')` finds only what the script calls, not what its
 *  comments mention ("// $component('timberwall').parts() reads them as published"). Strings are
 *  kept as they are; positions do not move. Lexical: a regular expression literal holding `//`
 *  or a quote can fool it, as it fooled the scans before. */
export function withoutComments(code: string): string
{
    const out = code.split('');
    let inString: string | null = null;
    let escaped = false;
    let comment: 'line' | 'block' | null = null;
    for (let i = 0; i < code.length; i++)
    {
        const char = code[i]!, next = code[i + 1];
        if (comment === 'line')
        {
            if (char === '\n') { comment = null; } else { out[i] = ' '; }
            continue;
        }
        if (comment === 'block')
        {
            if (char === '*' && next === '/') { out[i] = out[i + 1] = ' '; i++; comment = null; continue; }
            if (char !== '\n') { out[i] = ' '; }
            continue;
        }
        if (inString)
        {
            if (escaped) { escaped = false; continue; }
            if (char === '\\') { escaped = true; continue; }
            if (char === inString) { inString = null; }
            continue;
        }
        if (char === '"' || char === "'" || char === '`') { inString = char; continue; }
        if (char === '/' && next === '/') { comment = 'line'; out[i] = ' '; continue; }
        if (char === '/' && next === '*') { comment = 'block'; out[i] = out[i + 1] = ' '; i++; continue; }
    }
    return out.join('');
}

/** Every TOP-LEVEL `$component(...)` call in the code. Calls nested inside another
 *  call are skipped — they belong to the component being defined there, and are
 *  found later by recursing into that component's own source. Calls in comments are
 *  not calls (see withoutComments). */
export function extractTopLevelComponentCalls(source: string): Array<ComponentCall>
{
    const code = withoutComments(source);
    const results: Array<ComponentCall> = [];
    const pattern = /\$component\s*\(/g;
    let match;

    while ((match = pattern.exec(code)) !== null)
    {
        const startIndex = match.index;
        const contentStart = match.index + match[0].length;

        // Find the matching closing parenthesis of this $component call.
        // Calls nested INSIDE it (inline component code) are skipped by resuming the search
        // after it - see pattern.lastIndex below. Calls inside other function calls, like
        // collection(ys.map(y => $component('wall'))), are still top-level components.
        let depth = 1;
        let i = contentStart;
        let inString: string | null = null;
        let escaped = false;

        while (i < code.length && depth > 0)
        {
            const char = code[i];

            if (escaped) { escaped = false; i++; continue; }
            if (char === '\\') { escaped = true; i++; continue; }

            // Track string boundaries
            if ((char === '"' || char === "'" || char === '`') && !inString) {
                inString = char;
            } else if (char === inString) {
                inString = null;
            }

            // Count parentheses outside strings
            if (!inString) {
                if (char === '(') depth++;
                if (char === ')') depth--;
            }

            i++;
        }

        if (depth === 0)
        {
            const fullMatch = code.slice(startIndex, i);
            const argsText = code.slice(contentStart, i - 1); // raw, between ( and )
            let content = extractFirstArg(argsText).trim();

            // Remove surrounding quotes if present
            if ((content.startsWith('"') && content.endsWith('"')) ||
                (content.startsWith("'") && content.endsWith("'")) ||
                (content.startsWith('`') && content.endsWith('`')))
            {
                content = content.slice(1, -1);
            }

            results.push({ full: fullMatch, content: content });
            pattern.lastIndex = i; // skip $component calls nested inside this one
        }
    }

    return results;
}

/** Return text up to the first top-level comma, ignoring commas inside
 *  strings, parens, brackets and braces. Used to isolate the path arg
 *  of $component('./name', { opts }, …). */
export function extractFirstArg(argsText: string): string
{
    let depth = 0;
    let inString: string | null = null;
    let escaped = false;

    for (let i = 0; i < argsText.length; i++)
    {
        const char = argsText[i];

        if (escaped) { escaped = false; continue; }
        if (char === '\\') { escaped = true; continue; }

        if ((char === '"' || char === "'" || char === '`') && !inString) {
            inString = char;
        } else if (char === inString) {
            inString = null;
        }

        if (inString) continue;

        if (char === '(' || char === '[' || char === '{') depth++;
        else if (char === ')' || char === ']' || char === '}') depth--;
        else if (char === ',' && depth === 0) return argsText.slice(0, i);
    }
    return argsText;
}

/** A reference that names its author: `@author/name[:version]`, like `@archiyou/timberwall`.
 *  Resolves against the shared library, the same for the author's own scripts as for
 *  anyone else's: no version is the latest shared version, a version that one, and
 *  `dev` the latest script version (not shared). */
export interface AuthoredComponentRef
{
    author: string;
    name: string;
    version?: string;
}

/** The version that stands for the latest script version instead of a shared one. */
export const DEV_COMPONENT_VERSION = 'dev';

/** The author, script name and optional version of an `@author/name[:version]`
 *  reference, all lowercased (like Script.fromData() stores them), or null for any
 *  other kind of reference. */
export function parseAuthoredComponentRef(ref: string): AuthoredComponentRef | null
{
    const m = (ref ?? '').trim().match(/^@([a-z0-9_.-]+)\/([a-z0-9 _-]+?)(?::([a-z0-9.+-]+))?$/i);
    if (!m) return null;
    const version = m[3]?.toLowerCase();
    return { author: m[1].toLowerCase(), name: m[2].trim().toLowerCase(), ...(version ? { version } : {}) };
}

/** The name and version of a versioned workspace reference: `name:version` or
 *  `./name:version`, like `wall:dev` or `./wall:0.6`. Lowercased. Null without a version
 *  (a plain local reference) or for any other kind of reference. */
export function parseVersionedLocalComponentRef(ref: string): { name: string; version: string } | null
{
    const m = (ref ?? '').trim().match(/^(?:\.\/)?([a-z0-9 _-]+?):([a-z0-9.+-]+)$/i);
    return m ? { name: m[1].trim().toLowerCase(), version: m[2].toLowerCase() } : null;
}

/** The workspace-local script name a reference points at, lowercased, or null when
 *  the reference is not local — inline code, a `.js` file path, a library path
 *  like 'archiyou/wall:1.0', or `@someone-else/name`. Mirrors the './name', bare-name
 *  and `@author/name` branches of Runner._prepareComponentScript(); keep them in step.
 *
 *  `author` is the owner of the referencing script: `@author/name` and `@author/name:dev`
 *  are local only for them (a pinned version is not: it already is a shared version). Script names are lowercased by Script.fromData(), so callers can compare directly. */
export function localComponentName(ref: string, author?: string): string | null
{
    const path = (ref ?? '').trim();
    if (!path) return null;

    // 'wall:dev' is the workspace script itself; 'wall:0.6' a shared version of it
    const versioned = parseVersionedLocalComponentRef(path);
    if (versioned)
    {
        return (versioned.version === DEV_COMPONENT_VERSION) ? versioned.name : null;
    }

    const authored = parseAuthoredComponentRef(path);
    if (authored)
    {
        const pinned = authored.version && authored.version !== DEV_COMPONENT_VERSION;
        return (author && authored.author === author.toLowerCase() && !pinned) ? authored.name : null;
    }

    if (path.includes('.js')) return null;                 // local file path (node only)

    if (path.startsWith('./'))
    {
        const name = path.slice(2).toLowerCase();
        return name.length ? name : null;
    }
    // Bare name like 'timberwall'. Anything with a separator is a library path or URL.
    if (!path.includes('/') && !path.includes('.') && !path.includes('://'))
    {
        // Inline code is passed as the first argument too ($component('box(10)')),
        // so exclude anything that cannot be a script name.
        return /^[a-z0-9 _-]+$/i.test(path) ? path.toLowerCase() : null;
    }
    return null;
}

/** The script a `$component()` reference names, as its author and name (lowercased), for a
 *  script by `author`: '@someone/name' and 'someone/name' (with or without a version) are
 *  theirs, './name', 'name' and 'name:version' the author's own. Null for inline code, a
 *  `.js` file and a url. The version does not matter here: it is the script that is used. */
export function componentScriptOf(ref: string, author?: string): { author: string, name: string } | null
{
    const path = (ref ?? '').trim();
    const authored = parseAuthoredComponentRef(path)
        ?? parseAuthoredComponentRef(/^[a-z0-9_][a-z0-9_.-]*\/[^/]+$/i.test(path) && !path.includes('://') && !path.includes('.js') ? `@${path}` : '');
    if (authored) { return { author: authored.author, name: authored.name }; }
    const own = parseVersionedLocalComponentRef(path)?.name ?? localComponentName(path, author);
    return (own && author) ? { author: author.toLowerCase(), name: own } : null;
}

/** The scripts the code uses as components ($component() calls), once each, as
 *  'author/name' (see componentScriptOf()) */
export function componentScriptsOf(code: string, author?: string): Array<string>
{
    return [...new Set(extractTopLevelComponentCalls(code ?? '')
        .map(call => componentScriptOf(call.content, author))
        .filter((s): s is { author: string, name: string } => !!s)
        .map(s => `${s.author}/${s.name}`))];
}

/** Every workspace-local component name referenced in the code, deduplicated and
 *  lowercased. Non-local references (inline code, library paths) are ignored. */
export function localComponentNames(code: string, author?: string): Array<string>
{
    const names = new Set<string>();
    for (const call of extractTopLevelComponentCalls(code ?? ''))
    {
        const name = localComponentName(call.content, author);
        if (name) names.add(name);
    }
    return Array.from(names);
}

/** The minimum a script must expose to take part in the dependency walk. Kept
 *  structural (not `Script`) so callers can pass ScriptData, a Script, or a stub. */
export interface NamedScriptSource
{
    name?: string;
    code?: string;
    author?: string;
}

/** How deep the dependency walk follows nested components. Matches
 *  Runner._prefetchComponentScripts' MAX_RECURSE_LEVEL — no point collecting a level
 *  the Runner will refuse to resolve. */
export const MAX_COMPONENT_DEPTH = 10;

/** Every script in `workspace` that `root` depends on through `$component()`, directly
 *  or transitively, plus the referenced names that match nothing there.
 *
 *  Used when publishing: those dependencies must be shared, or the published
 *  configurator cannot resolve them for a visitor (see the editor's
 *  component-sharing service and Runner._getSharedComponentScript).
 *
 *  `root` itself is never returned, cycles terminate on the seen-set, and matching is
 *  by lowercased name — the same key Script.fromData() and the Runner use.
 *
 *  `@author/name` references are followed when the author is root's own author; other
 *  authors' components are theirs to share, so they are not collected.
 *
 *  `aliases` maps extra (lowercased) names to workspace scripts — old names of renamed
 *  scripts that references may still use. Current names always win. */
export function collectComponentDependencies<T extends NamedScriptSource>(
    root: NamedScriptSource,
    workspace: Array<T>,
    aliases: Record<string, T> = {},
): { found: Array<T>; missing: Array<string> }
{
    const byName = new Map<string, T>(Object.entries(aliases));
    for (const s of workspace)
    {
        if (s?.name) byName.set(s.name.toLowerCase(), s);
    }

    const found: Array<T> = [];
    const missing = new Set<string>();
    const seen = new Set<string>();

    const rootName = root.name?.toLowerCase();
    if (rootName) seen.add(rootName);

    // `@author/name` counts as local for the root's author — the whole walk stays in
    // their workspace.
    const author = root.author ?? undefined;
    let frontier = localComponentNames(root.code ?? '', author);
    for (let depth = 0; depth < MAX_COMPONENT_DEPTH && frontier.length; depth++)
    {
        const next: Array<string> = [];
        for (const name of frontier)
        {
            if (seen.has(name)) continue;
            seen.add(name);

            const script = byName.get(name);
            if (!script) { missing.add(name); continue; }
            if (found.includes(script) || script === root) continue; // reached by an old and a new name

            found.push(script);
            next.push(...localComponentNames(script.code ?? '', author));
        }
        frontier = next;
    }

    return { found, missing: Array.from(missing) };
}
