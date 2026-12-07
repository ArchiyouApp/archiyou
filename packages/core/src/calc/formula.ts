/**
 *  formula.ts — formulas in table cells, as a spreadsheet has them, written as a JS expression:
 *
 *      '=area * pricem2'
 *      '=area < 100 ? 50 : 60'                 (or if(area < 100, 50, 60))
 *      '=round(price * (1 + vat / 100), 2)'
 *
 *  A formula reads the cells of its own row by column name, values given to the table
 *  (`margins.labor`), and the totals of columns: sum(price). It knows numbers and 'text',
 *  + - * / %, comparisons, && || !, a ? b : c, and if, round, min, max, abs, sum, col.
 *  Nothing else: no property access beyond a value's path, no other calls.
 *
 *  It is parsed by acorn and never run as code. The tree is turned into three things:
 *  a function that works out the value (the run), an Excel formula (the workbook keeps
 *  calculating), and JS source for the HTML page (its inputs keep calculating). The page's
 *  source is written here from the checked tree, so no text of the formula ends up as code.
 */

import { Parser } from 'acorn'

/** A formula: its text, its tree, and the names it reads */
export interface Formula
{
    /** As written, without the '=' */
    source: string
    node: FormulaNode
    /** Every name it reads, as a path: ['area'], ['margins', 'labor'] */
    names: Array<Array<string>>
}

/** What a formula reads, when it is worked out */
export interface FormulaScope
{
    /** A cell of the row, or a value given to the table, by its path */
    get(path:Array<string>):any
    /** All values of a column, for sum() */
    column(name:string):Array<any>
}

/** How the names of a formula are written in Excel */
export interface ExcelRefs
{
    /** A name: a cell of the row ('B2'), or a value on the variables sheet */
    ref(path:Array<string>):string
    /** A column's cells, for sum(): 'D$2:D$9' */
    range(name:string):string
}

type FormulaNode =
    | { type:'value', value:number|string|boolean }
    | { type:'name', path:Array<string> }
    | { type:'unary', op:'-'|'+'|'!', arg:FormulaNode }
    | { type:'binary', op:string, left:FormulaNode, right:FormulaNode }
    | { type:'if', test:FormulaNode, then:FormulaNode, else:FormulaNode }
    | { type:'call', fn:'round'|'min'|'max'|'abs', args:Array<FormulaNode> }
    | { type:'sum', column:string }

const BINARY = ['+', '-', '*', '/', '%', '<', '<=', '>', '>=', '==', '!=', '===', '!==', '&&', '||'];
const FUNCTIONS = ['if', 'round', 'min', 'max', 'abs', 'sum', 'col'];
const named = (fn:string) => fn === 'IF' ? 'if' : fn;

/** Is this cell value a formula: a string that starts with '=' ('\=' is the text itself) */
export function isFormulaText(v:any):v is string
{
    return typeof v === 'string' && v.startsWith('=');
}

/** A cell's text as it is meant: '\=' at the start is an escaped '=' */
export function unescapeFormulaText(v:any):any
{
    return (typeof v === 'string' && v.startsWith('\\=')) ? v.slice(1) : v;
}

/** Read a formula ('=area * pricem2' or 'area * pricem2'); throws with what is wrong */
export function parseFormula(text:string):Formula
{
    const source = String(text ?? '').replace(/^=/, '').trim();
    const fail = (why:string):never => { throw new Error(`formula '=${source}': ${why}`) };
    if(!source){ fail('it is empty') }

    // `if` is a word JS keeps for itself: if(a, b, c) is read as IF(a, b, c), outside text.
    // Same length, so what acorn says about a position holds for the formula as written.
    const quoted = [...source].reduce((acc:{ quote:string, inside:Array<boolean> }, ch, i) =>
    {
        const quote = acc.quote ? ((ch === acc.quote && source[i - 1] !== '\\') ? '' : acc.quote)
                    : (ch === '"' || ch === "'") ? ch : '';
        return { quote, inside: [...acc.inside, !!acc.quote || !!quote] };
    }, { quote: '', inside: [] }).inside;
    const ifs = new Set([...source.matchAll(/(?<![\w$.])if(?=\s*\()/g)].map(m => m.index!).filter(at => !quoted[at]));
    const code = [...source].map((ch, at) => ifs.has(at) ? 'I' : ifs.has(at - 1) ? 'F' : ch).join('');

    let tree:any;
    try { tree = Parser.parseExpressionAt(code, 0, { ecmaVersion: 2020 }) }
    catch(e:any){ fail(`it is not a formula (${String(e?.message ?? e).replace(/\s*\(\d+:\d+\)$/, '')})`) }
    if(code.slice(tree.end).trim()){ fail(`'${code.slice(tree.end).trim()}' after the formula is not part of it`) }

    const names:Array<Array<string>> = [];
    const pathOf = (n:any):Array<string>|null =>
        n.type === 'Identifier' ? [n.name]
        : (n.type === 'MemberExpression' && !n.computed && !n.optional && n.property.type === 'Identifier')
            ? (p => p && [...p, n.property.name])(pathOf(n.object)) : null;

    const walk = (n:any):FormulaNode =>
    {
        switch(n.type)
        {
            case 'Literal':
                if(typeof n.value === 'number' || typeof n.value === 'string' || typeof n.value === 'boolean'){ return { type: 'value', value: n.value } }
                return fail(`${n.raw} is not a number or text`);
            case 'Identifier':
            case 'MemberExpression':
            {
                const path = pathOf(n);
                if(!path){ return fail(`'${source.slice(n.start, n.end)}': a formula reads a column or a value by name only`) }
                if(path[0] === 'true' || path[0] === 'false'){ return { type: 'value', value: path[0] === 'true' } }
                names.push(path);
                return { type: 'name', path };
            }
            case 'UnaryExpression':
                if(!['-', '+', '!'].includes(n.operator)){ return fail(`'${n.operator}' is not something a formula knows`) }
                return { type: 'unary', op: n.operator, arg: walk(n.argument) };
            case 'BinaryExpression':
            case 'LogicalExpression':
                if(!BINARY.includes(n.operator)){ return fail(`'${n.operator}': a formula knows + - * / %, comparisons, && and ||`) }
                return { type: 'binary', op: n.operator, left: walk(n.left), right: walk(n.right) };
            case 'ConditionalExpression':
                return { type: 'if', test: walk(n.test), then: walk(n.consequent), else: walk(n.alternate) };
            case 'CallExpression':
            {
                const fn = n.callee.type === 'Identifier' ? named(n.callee.name) : '';
                if(!FUNCTIONS.includes(fn)){ return fail(`'${source.slice(n.callee.start, n.callee.end)}()': a formula knows ${FUNCTIONS.map(f => f + '()').join(', ')}`) }
                const args = n.arguments;
                if(fn === 'if')
                {
                    if(args.length !== 3){ return fail('if() takes a test, a value when it holds and one when not: if(area < 100, 50, 60)') }
                    return { type: 'if', test: walk(args[0]), then: walk(args[1]), else: walk(args[2]) };
                }
                if(fn === 'sum' || fn === 'col')
                {
                    const a = args[0];
                    const name = a?.type === 'Identifier' ? a.name : (a?.type === 'Literal' && typeof a.value === 'string') ? a.value : null;
                    if(args.length !== 1 || name === null){ return fail(`${fn}() takes one column: ${fn}(price) or ${fn}('price (EUR)')`) }
                    if(fn === 'sum'){ return { type: 'sum', column: name } }
                    names.push([name]);
                    return { type: 'name', path: [name] };
                }
                if(!args.length || (fn === 'abs' && args.length !== 1) || (fn === 'round' && args.length > 2))
                {
                    return fail(`${fn}() takes ${fn === 'abs' ? 'one value' : fn === 'round' ? 'a value and its decimals: round(price, 2)' : 'values'}`);
                }
                return { type: 'call', fn, args: args.map(walk) } as FormulaNode;
            }
            case 'ParenthesizedExpression':
                return walk(n.expression);
            default:
                return fail(`'${source.slice(n.start, n.end)}' is not something a formula knows: use column names, numbers, + - * / and ? :`);
        }
    };
    return { source, node: walk(tree), names };
}

//// WORKING IT OUT ////

const num = (v:any):any => (typeof v === 'string' && v.trim() !== '' && !isNaN(Number(v))) ? Number(v) : v;
const total = (values:Array<any>):number => values.map(num).filter(v => typeof v === 'number' && !isNaN(v)).reduce((t, v) => t + v, 0);

/** Round away the float noise of a sum (0.1 + 0.2), not the value */
export function clean(v:any):any
{
    return (typeof v === 'number' && Number.isFinite(v)) ? parseFloat(v.toPrecision(12)) : v;
}

/** The value of a formula */
export function evaluateFormula(f:Formula, scope:FormulaScope):any
{
    const ev = (n:FormulaNode):any =>
    {
        switch(n.type)
        {
            case 'value': return n.value;
            case 'name': return num(scope.get(n.path));
            case 'sum': return total(scope.column(n.column));
            case 'unary': { const a = ev(n.arg); return n.op === '!' ? !a : n.op === '-' ? -a : +a }
            case 'if': return ev(n.test) ? ev(n.then) : ev(n.else);
            case 'call':
            {
                const a = n.args.map(ev);
                if(n.fn === 'round'){ const f = 10 ** (a[1] ?? 0); return Math.round(a[0] * f) / f }
                return n.fn === 'abs' ? Math.abs(a[0]) : n.fn === 'min' ? Math.min(...a) : Math.max(...a);
            }
            case 'binary':
            {
                if(n.op === '&&'){ return ev(n.left) && ev(n.right) }
                if(n.op === '||'){ return ev(n.left) || ev(n.right) }
                const [l, r] = [ev(n.left), ev(n.right)];
                switch(n.op)
                {
                    case '+': return l + r;
                    case '-': return l - r;
                    case '*': return l * r;
                    case '/': return l / r;
                    case '%': return l % r;
                    case '<': return l < r;
                    case '<=': return l <= r;
                    case '>': return l > r;
                    case '>=': return l >= r;
                    case '==': case '===': return l === r;
                    default: return l !== r;
                }
            }
        }
    };
    return clean(ev(f.node));
}

//// EXCEL ////

// how tightly an operator binds, to put brackets only where they are needed
const PRECEDENCE:Record<string, number> = { '<': 1, '<=': 1, '>': 1, '>=': 1, '==': 1, '!=': 1, '===': 1, '!==': 1, '+': 2, '-': 2, '*': 3, '/': 3 };

/** The formula in Excel, without its '=': `B2*C2`, `IF(B2<100,50,60)`, `SUM(D$2:D$9)` */
export function formulaToExcel(f:Formula, refs:ExcelRefs):string
{
    const xl = (n:FormulaNode):string =>
    {
        switch(n.type)
        {
            case 'value': return typeof n.value === 'string' ? `"${n.value.replace(/"/g, '""')}"` : typeof n.value === 'boolean' ? (n.value ? 'TRUE' : 'FALSE') : String(n.value);
            case 'name': return refs.ref(n.path);
            case 'sum': return `SUM(${refs.range(n.column)})`;
            case 'unary': return n.op === '!' ? `NOT(${xl(n.arg)})` : `${n.op === '-' ? '-' : ''}${wrap(n.arg, 4)}`;
            case 'if': return `IF(${xl(n.test)},${xl(n.then)},${xl(n.else)})`;
            case 'call': return `${n.fn.toUpperCase()}(${n.args.map(xl).join(',')}${n.fn === 'round' && n.args.length === 1 ? ',0' : ''})`;
            case 'binary':
            {
                if(n.op === '&&' || n.op === '||'){ return `${n.op === '&&' ? 'AND' : 'OR'}(${xl(n.left)},${xl(n.right)})` }
                if(n.op === '%'){ return `MOD(${xl(n.left)},${xl(n.right)})` }
                const op = (n.op === '==' || n.op === '===') ? '=' : (n.op === '!=' || n.op === '!==') ? '<>' : n.op;
                const p = PRECEDENCE[n.op]!;
                // a - (b - c) and a / (b * c) keep their brackets on the right
                return `${wrap(n.left, p)}${op}${wrap(n.right, (n.op === '-' || n.op === '/') ? p + 0.5 : p)}`;
            }
        }
    };
    const wrap = (n:FormulaNode, outer:number):string =>
    {
        const inner = n.type === 'binary' ? (PRECEDENCE[n.op] ?? 5) : 5;
        return inner < outer ? `(${xl(n)})` : xl(n);
    };
    return xl(f.node);
}

//// THE PAGE ////

/** The formula as the body of a JS function on the HTML page: `(g, s) => …`, where g(path)
 *  reads a name and s(column) sums a column. Written from the checked tree: every name and
 *  text goes in through JSON.stringify, every operator is one of the few above. */
export function formulaToJs(f:Formula):string
{
    // '<' inside text is written \u003c: the source goes into a <script> on the page
    const lit = (v:any) => JSON.stringify(v).replace(/</g, '\\u003c');
    const js = (n:FormulaNode):string =>
    {
        switch(n.type)
        {
            case 'value': return lit(n.value);
            case 'name': return `g(${lit(n.path)})`;
            case 'sum': return `s(${lit(n.column)})`;
            case 'unary': return `(${n.op}${js(n.arg)})`;
            case 'if': return `(${js(n.test)}?${js(n.then)}:${js(n.else)})`;
            case 'call': return n.fn === 'round'
                ? `((v,d)=>Math.round(v*10**d)/10**d)(${js(n.args[0]!)},${n.args[1] ? js(n.args[1]) : '0'})`
                : `Math.${n.fn}(${n.args.map(js).join(',')})`;
            case 'binary': return `(${js(n.left)}${n.op === '==' ? '===' : n.op === '!=' ? '!==' : n.op}${js(n.right)})`;
        }
    };
    return `(g,s)=>${js(f.node)}`;
}
