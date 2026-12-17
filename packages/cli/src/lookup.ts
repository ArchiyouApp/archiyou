/**
 *  Lookups that need no kernel, so they answer instantly: the API reference, the guide and
 *  tutorials, the example scripts. Progressive disclosure for the agent: the skill stays short
 *  and points here. The lookups themselves are in reference.ts; this prints them.
 */

import { DATA, out } from './common';
import { type Answer, apiAnswer, closeNames, docsAnswer, exampleAnswer } from './reference';

/** How this reader asks for more, in the hints of an answer */
const COMMANDS = { api: 'archiyou api', docs: 'archiyou docs', examples: 'archiyou examples' };

function print(answer: Answer): number
{
    out(answer.text);
    return answer.found ? 0 : 1;
}

/** `api <query>`: a class gives its members, one line each; anything else the best matches */
export function api(query: string | undefined): number
{
    if (!query)
    {
        out('usage: archiyou api <name>      e.g. archiyou api box, archiyou api Mesh.fillet, archiyou api Mesh');
        return 1;
    }
    return print(apiAnswer(DATA, COMMANDS, query));
}

/** `docs [topic]`: the list of pages, or one page as Markdown without its images */
export function docs(query: string | undefined): number
{
    return print(docsAnswer(DATA, COMMANDS, query));
}

/** `examples [name]`: the list of example scripts, or one script */
export function examples(name: string | undefined): number
{
    return print(exampleAnswer(DATA, COMMANDS, name));
}

/** API entries close to a mistyped name, for "x is not a function" errors */
export function suggestNames(name: string): Array<string>
{
    return closeNames(DATA, name);
}
