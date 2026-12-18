/**
 * publish-title.ts — the title a published configurator gets, as <publish-script-menu> sends it.
 *
 * A script has a name (`ur_tiny_diy`: its file, its address, other scripts refer to it) and a title
 * (`UR Tiny`, set in the file menu): what the configurator page, the cards in lists and the social
 * card show. Without a title they show the name.
 */

/** The title to publish: the script's title, or its name when it has none. */
export function titleToPublish(title: string | null | undefined, name: string | null | undefined): string | undefined
{
    return (title ?? '').trim() || (name ?? '').trim() || undefined;
}
