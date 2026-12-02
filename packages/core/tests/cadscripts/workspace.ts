/**
 *  The cadscripts as a workspace: every script of tests/cadscripts/scripts linked as a component
 *  script, so a script that uses another by name ($component('timberwall')) finds it, as it
 *  does on the server among its author's scripts.
 */
import fs from 'node:fs'
import { Script } from '../../src/Script'
import type { Runner } from '../../src/runner/Runner'

const DIR = './tests/cadscripts/scripts'

export function linkWorkspace(runner: Runner): Runner
{
    runner.linkComponentScripts(fs.readdirSync(DIR)
        .filter(f => f.endsWith('.js'))
        .map(f => Script.fromData({ name: f.replace(/\.js$/, ''), code: fs.readFileSync(`${DIR}/${f}`, 'utf8') }) as Script))
    return runner
}
