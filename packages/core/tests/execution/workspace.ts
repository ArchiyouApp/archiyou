/**
 *  The scripts these tests run, and the same scripts as a workspace: each linked as a component
 *  script, so a script that uses another by name ($component('timberwall')) finds it, as it
 *  does on the server among its author's scripts.
 */
import fs from 'node:fs'
import { Script } from '../../src/Script'
import type { Runner } from '../../src/runner/Runner'

/** Whole designs, the components they use, and small scripts that each show one feature */
const DIRS = ['./tests/designs', './tests/components', './tests/fixtures/scripts']

export interface TestScript { name: string; code: string }

/** Every script by name, or only the one named (with or without .js) */
export function testScripts(only?: string): Array<TestScript>
{
    return scriptsIn(DIRS, only)
}

/** The whole designs only */
export function designs(only?: string): Array<TestScript>
{
    return scriptsIn(DIRS.slice(0, 1), only)
}

export function scriptsIn(dirs: Array<string>, only?: string): Array<TestScript>
{
    return dirs
        .flatMap(dir => fs.readdirSync(dir)
            .filter(f => f.endsWith('.js'))
            .map(f => ({ name: f.replace(/\.js$/, ''), code: fs.readFileSync(`${dir}/${f}`, 'utf8') })))
        .filter(s => !only || s.name === only.replace(/\.js$/, ''))
        .sort((a, b) => a.name < b.name ? -1 : 1)
}

export function linkWorkspace(runner: Runner): Runner
{
    runner.linkComponentScripts(testScripts().map(s => Script.fromData(s) as Script))
    return runner
}
