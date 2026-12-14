/**
 * generate-completions.ts
 *
 * Build-time script that reads the archiyou-core-next TypeScript source and
 * generates `completions-data.generated.ts` consumed by the web editor's
 * CodeMirror autocomplete system.
 *
 * Run from the archiyou-core-next package root:
 *   pnpm run generate:completions
 *
 * Scripts now use the meshup classes directly. The SmartShape layer (SmartMixin.ts,
 * SmartShapes.ts, SmartShapeCollection.ts) was refactored away; the app-level methods it
 * used to provide (dimension, label, material, onClick, addToScene, toDXF, …) are now
 * prototype-augmented onto the meshup classes by src/modeler/shapeAnnotations.ts, whose
 * `declare module` interface blocks are the source of truth for their signatures.
 *
 * Sources read:
 *   src/constants.ts                  → MODELER_METHODS_INTO_GLOBAL (which methods go global)
 *   src/modeler/Modeler.ts            → modelerFunctions
 *   src/modeler/shapeAnnotations.ts   → annotation methods per augmented meshup class
 *   ../meshup/src/Shape.ts            → shared transform/info methods
 *   ../meshup/src/Solid.ts            → Solid members (Mesh is its old name, an alias)
 *   ../meshup/src/Curve.ts            → Curve members
 *   ../meshup/src/Polygon.ts          → Polygon members (plane(), planeBetween())
 *   ../meshup/src/ShapeCollection.ts  → ShapeCollection members
 *   ../meshup/src/SceneNode.ts        → SceneNode members
 *   ../meshup/src/Sketch.ts           → Sketch members
 *   ../meshup/src/Point.ts            → Point members
 *   ../meshup/src/Vector.ts           → Vector members
 *   ../meshup/src/Vertex.ts           → Vertex members
 *   ../meshup/src/Bbox.ts             → Bbox members
 *   ../meshup/src/OBbox.ts            → OBbox members
 *   src/interaction/Handle.ts         → Handle members (what $handle() returns)
 *   src/docs/Docs.ts                  → Docs members (the `doc` global)
 *   src/docs/Document.ts              → Document members (what doc.create() and the chain return)
 *   src/make/Make.ts                  → Make members (the `make` global)
 *   src/make/parts/PartManager.ts     → PartManager members (what make.parts() returns)
 *   src/make/pricing/Pricing.ts       → Pricing members (what make.pricing() returns)
 *   src/animator/Animator.ts          → Animator members (the `animator` global)
 *   src/animator/Animation.ts         → Animation members (what animator.create() returns)
 *
 * The brep classes (Solid/Edge/Wire/Face) are deliberately NOT emitted: brep mode is not
 * wired after the SmartShape removal — Modeler._brepNotWired() throws for every brep-only
 * factory — so offering completions for them would advertise an API that cannot run.
 */

import { Project, SyntaxKind, Scope, Node, type ClassDeclaration, type MethodDeclaration, type MethodSignature, type GetAccessorDeclaration, type JSDocTag } from 'ts-morph'
import { writeFileSync, mkdirSync } from 'fs'
import { join, dirname, resolve } from 'path'
import { fileURLToPath } from 'url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)
const ROOT = resolve(__dirname, '..')

/* ------------------------------------------------------------------ */
/*  Types                                                               */
/* ------------------------------------------------------------------ */

interface MethodInfo
{
    label: string
    detail: string
    info?: string
    /** Documented parameters (@param), in order */
    params?: Array<{ name: string, info: string }>
    /** @returns */
    returns?: string
    /** The first @example */
    example?: string
    type: 'function' | 'property'
}

interface ShapeClassInfo
{
    label: string
    detail: string
    statics?: MethodInfo[]
    members: MethodInfo[]
}

/* ------------------------------------------------------------------ */
/*  ts-morph project setup                                              */
/* ------------------------------------------------------------------ */

const project = new Project({
    tsConfigFilePath: join(ROOT, 'tsconfig.json'),
    skipAddingFilesFromTsConfig: false, // include all files from tsconfig
})

/* ------------------------------------------------------------------ */
/*  Helpers                                                             */
/* ------------------------------------------------------------------ */

/** Symbols that exist on all JS objects — exclude these from completions. */
const OBJECT_PROTOTYPE_METHODS = new Set([
    'constructor', 'toString', 'toLocaleString', 'valueOf', 'hasOwnProperty',
    'isPrototypeOf', 'propertyIsEnumerable', '__defineGetter__', '__defineSetter__',
    '__lookupGetter__', '__lookupSetter__', '__proto__',
])

/** Known internal/private names to exclude even without underscore prefix. */
const INTERNAL_NAMES = new Set([
    'inner', 'type', 'subtype', 'isShape', 'isShapeCollection', 'dispose',
    'id', 'csgrs', 'metadata',
    // duck-type guards
    'isShapeClass',
    // low-level kernel bridges not useful in user scripts
    'rotateQuaternion', 'update', 'addAnnotations',
    // brep internals
    'oc', 'ocShape', 'ocVertex', 'ocEdge', 'ocWire', 'ocFace', 'ocShell', 'ocSolid',
    'applyTransform', 'fromOcShape', 'toOcShape', 'boundingBox',
])

function isPublic(method: MethodDeclaration | GetAccessorDeclaration): boolean
{
    const name = method.getName()
    if (name.startsWith('_')) return false
    if (OBJECT_PROTOTYPE_METHODS.has(name)) return false
    if (INTERNAL_NAMES.has(name)) return false
    const scope = method.getScope()
    return scope !== Scope.Private && scope !== Scope.Protected
}

/** A method's signature as a script calls it: an overloaded one by its first overload, not by
 *  its implementation, which takes `...args: any[]` and says nothing (iso(cam, options)) */
function formatMethodSignature(declared: MethodDeclaration | MethodSignature): string
{
    const method = (declared as MethodDeclaration).getOverloads?.()?.[0] ?? declared
    const params = method.getParameters().map(p =>
    {
        const opt = p.isOptional() || p.isRestParameter() ? '?' : ''
        const rest = p.isRestParameter() ? '...' : ''
        const typeNode = p.getTypeNode()
        const typeText = typeNode ? typeNode.getText() : 'any'
        return `${rest}${p.getName()}${opt}: ${typeText}`
    }).join(', ')

    const returnNode = method.getReturnTypeNode()
    const returnText = returnNode ? returnNode.getText() : 'any'

    return `(${params}): ${returnText}`
}

/** Join the lines a doc comment was wrapped at, so the info box wraps the text to its own
 *  width. Paragraphs (blank lines), list items ('- ', '* ', '1. ') and indented code keep
 *  their line breaks; a line indented further than a list item continues the item, one
 *  that is not ends the list. Tag text (@param) comes without its indentation: there a
 *  line after an item continues it. */
function unwrap(text: string): string
{
    const lines = text.split('\n')
    const indent = (line: string) => line.length - line.trimStart().length
    const rest = lines.slice(1).filter(line => line.trim())
    const base = rest.length ? Math.min(...rest.map(indent)) : 0

    return lines
        .reduce<{ out: string[], item: number | null }>(({ out, item }, line, i) =>
        {
            const trimmed = line.trim()
            const last = out[out.length - 1]
            if (!trimmed) return { out: [...out, ''], item: null }
            if (/^([-*•]|\d+\.)\s/.test(trimmed)) return { out: [...out, trimmed], item: indent(line) }
            if (item !== null && (indent(line) > item || indent(line) === item && item === 0)) return { out: [...out.slice(0, -1), `${last} ${trimmed}`], item }
            if (item !== null) return { out: [...out, trimmed], item: null }
            if (i > 0 && indent(line) >= base + 3) return { out: [...out, line.slice(base)], item: null }
            if (last) return { out: [...out.slice(0, -1), `${last} ${trimmed}`], item: null }
            return { out: [...out, trimmed], item: null }
        }, { out: [], item: null })
        .out
        .join('\n')
        .replace(/\n{3,}/g, '\n\n')
}

/** What a completion shows of a method's doc comment: the description, the documented
 *  parameters, what it returns and its first example. An overloaded method carries its doc
 *  on the first overload, not on the implementation. */
function docOf(method: MethodDeclaration | MethodSignature): Pick<MethodInfo, 'info' | 'params' | 'returns' | 'example'>
{
    const overloads = (method as MethodDeclaration).getOverloads?.() ?? []
    const doc = [method, ...overloads]
        .map(m => m.getJsDocs()[0])
        .find(d => d?.getDescription()?.trim())
    if (!doc) return {}

    const tags = doc.getTags()
    const text = (tag: JSDocTag | undefined) => tag?.getCommentText()?.replace(/^\s*-\s*/, '').trim() || undefined
    const prose = (tag: JSDocTag | undefined) => { const t = text(tag); return t && unwrap(t) }
    const params = tags
        .filter(Node.isJSDocParameterTag)
        .map(tag => ({ name: tag.getName(), info: prose(tag) ?? '' }))
        .filter(p => p.info)
    const returns = prose(tags.find(t => t.getTagName() === 'returns'))
    const example = text(tags.find(t => t.getTagName() === 'example'))

    return {
        info: unwrap(doc.getDescription().trim()),
        ...(params.length ? { params } : {}),
        ...(returns ? { returns } : {}),
        ...(example ? { example } : {}),
    }
}

/** Extract all public instance methods from a class, excluding Object prototype methods. */
function extractPublicMethods(cls: ClassDeclaration, excludeNames?: Set<string>): MethodInfo[]
{
    const results: MethodInfo[] = []
    const seen = new Set<string>()

    for (const method of cls.getInstanceMethods())
    {
        if (!isPublic(method)) continue
        const name = method.getName()
        if (excludeNames?.has(name)) continue
        if (seen.has(name)) continue
        seen.add(name)

        results.push({
            label: name,
            detail: formatMethodSignature(method),
            ...docOf(method),
            type: 'function',
        })
    }

    return results
}

/** Get a class from a source file by class name, throwing if not found. */
function getClass(relativeFilePath: string, className: string): ClassDeclaration
{
    const absPath = join(ROOT, relativeFilePath)
    const file = project.getSourceFile(absPath) ?? project.addSourceFileAtPath(absPath)
    const cls = file.getClass(className)
    if (!cls) throw new Error(`Class '${className}' not found in ${relativeFilePath}`)
    return cls
}

/** Merge MethodInfo arrays, keeping first occurrence only (dedup by label). */
function mergeMembers(...arrays: MethodInfo[][]): MethodInfo[]
{
    const seen = new Set<string>()
    const result: MethodInfo[] = []
    for (const arr of arrays)
    {
        for (const m of arr)
        {
            if (!seen.has(m.label))
            {
                seen.add(m.label)
                result.push(m)
            }
        }
    }
    return result
}

/* ------------------------------------------------------------------ */
/*  Extract: Modeler global functions                                   */
/* ------------------------------------------------------------------ */

// Read MODELER_METHODS_INTO_GLOBAL directly from constants.ts via ts-morph
const constantsFile = project.getSourceFileOrThrow(join(ROOT, 'src/constants.ts'))
const modelerMethodsDecl = constantsFile.getVariableDeclarationOrThrow('MODELER_METHODS_INTO_GLOBAL')
const modelerMethodsInit = modelerMethodsDecl.getInitializerOrThrow()
const globalMethodNames = new Set(
    modelerMethodsInit
        .asKindOrThrow(SyntaxKind.ArrayLiteralExpression)
        .getElements()
        .map(e => e.getText().replace(/['"]/g, '')),
)

const modelerClass = getClass('src/modeler/Modeler.ts', 'Modeler')
const modelerFunctions: MethodInfo[] = []

for (const method of modelerClass.getInstanceMethods())
{
    const name = method.getName()
    if (!globalMethodNames.has(name)) continue
    if (name.startsWith('_')) continue
    if (method.getScope() === Scope.Private || method.getScope() === Scope.Protected) continue

    modelerFunctions.push({
        label: name,
        detail: formatMethodSignature(method),
        ...docOf(method),
        type: 'function',
    })
}

// Sort to match MODELER_METHODS_INTO_GLOBAL insertion order
modelerFunctions.sort((a, b) =>
{
    const ia = [...globalMethodNames].indexOf(a.label)
    const ib = [...globalMethodNames].indexOf(b.label)
    return ia - ib
})

/* ------------------------------------------------------------------ */
/*  Extract: annotation methods added onto the meshup classes           */
/* ------------------------------------------------------------------ */

// shapeAnnotations.ts patches meshup prototypes at runtime and declares the matching types
// as module augmentations:
//     declare module '@archiyou/meshup/src/Shape' { interface Shape { dimension(...): any } }
// The interface blocks carry the signatures and JSDoc, so read those rather than trying to
// reverse-engineer the prototype assignments below them.
const annotationsFile = project.getSourceFileOrThrow(join(ROOT, 'src/modeler/shapeAnnotations.ts'))

/** Annotation methods declared for one augmented meshup class, e.g. ('Shape') or ('SceneNode'). */
function extractAnnotationMethods(interfaceName: string): MethodInfo[]
{
    const results: MethodInfo[] = []
    const seen = new Set<string>()

    for (const mod of annotationsFile.getModules())
    {
        for (const iface of mod.getInterfaces())
        {
            if (iface.getName() !== interfaceName) continue

            for (const method of iface.getMethods())
            {
                const name = method.getName()
                if (name.startsWith('_')) continue
                if (OBJECT_PROTOTYPE_METHODS.has(name)) continue
                if (INTERNAL_NAMES.has(name)) continue
                if (seen.has(name)) continue
                seen.add(name)

                results.push({
                    label: name,
                    detail: formatMethodSignature(method),
                    ...docOf(method),
                    type: 'function',
                })
            }
        }
    }

    if (results.length === 0)
    {
        // Loud rather than silently emitting a thinner API than scripts actually have.
        throw new Error(
            `No annotation methods found for 'interface ${interfaceName}' in shapeAnnotations.ts. ` +
            `Did the augmented class or its module specifier change?`,
        )
    }

    return results
}

const shapeAnnotationMethods      = extractAnnotationMethods('Shape')
const sceneNodeAnnotationMethods  = extractAnnotationMethods('SceneNode')
const collectionAnnotationMethods = extractAnnotationMethods('ShapeCollection')

/* ------------------------------------------------------------------ */
/*  Extract: Kernel shape methods from meshup                           */
/* ------------------------------------------------------------------ */

const meshupShapeMethods      = extractPublicMethods(getClass('../meshup/src/Shape.ts', 'Shape'))
const meshupMeshMethods       = extractPublicMethods(getClass('../meshup/src/Solid.ts',   'Solid'),   new Set(['type', 'constructor']))
const meshupCurveMethods      = extractPublicMethods(getClass('../meshup/src/Curve.ts',   'Curve'),   new Set(['type', 'constructor']))
const meshupPolygonMethods    = extractPublicMethods(getClass('../meshup/src/Polygon.ts', 'Polygon'), new Set(['type', 'constructor']))
const meshupSceneNodeMethods  = extractPublicMethods(getClass('../meshup/src/SceneNode.ts', 'SceneNode'))
const meshupCollectionMethods = extractPublicMethods(
    getClass('../meshup/src/ShapeCollection.ts', 'ShapeCollection'),
    new Set(['type', 'isShape', 'isShapeCollection', 'isEmpty', 'children', 'getShapes', 'merge',
             'getShapesByType', 'getShapesByTypes']),
)

/* ------------------------------------------------------------------ */
/*  Extract: Math types (Point, Vector, Bbox, OBbox)                    */
/* ------------------------------------------------------------------ */

const pointMethods  = extractPublicMethods(getClass('../meshup/src/Point.ts',  'Point'),  new Set(['from', 'type', 'isPoint']))
const vectorMethods = extractPublicMethods(getClass('../meshup/src/Vector.ts', 'Vector'), new Set(['from', 'isVector']))
const vertexMethods = extractPublicMethods(getClass('../meshup/src/Vertex.ts', 'Vertex'), new Set(['from']))
const bboxMethods   = extractPublicMethods(getClass('../meshup/src/Bbox.ts',   'Bbox'),   new Set(['from', 'fromMesh']))
const obboxMethods  = extractPublicMethods(getClass('../meshup/src/OBbox.ts',  'OBbox'),  new Set(['from', 'fromPoints', 'fromMesh']))

/* ------------------------------------------------------------------ */
/*  Extract: Statics for math types                                     */
/* ------------------------------------------------------------------ */

function extractStatics(relPath: string, cls: string, includeNames: string[]): MethodInfo[]
{
    const klass = getClass(relPath, cls)
    return klass.getStaticMethods()
        .filter(m => includeNames.includes(m.getName()))
        .map(m => ({
            label: m.getName(),
            detail: formatMethodSignature(m),
            ...docOf(m),
            type: 'function' as const,
        }))
}

const pointStatics  = extractStatics('../meshup/src/Point.ts',  'Point',  ['from'])
const vectorStatics = extractStatics('../meshup/src/Vector.ts', 'Vector', ['from'])
const bboxStatics   = extractStatics('../meshup/src/Bbox.ts',   'Bbox',   ['fromMesh'])
const obboxStatics  = extractStatics('../meshup/src/OBbox.ts',  'OBbox',  ['fromPoints', 'fromMesh'])

/* ------------------------------------------------------------------ */
/*  Extract: docs (the `doc` global and the Document it builds)         */
/* ------------------------------------------------------------------ */

const documentMethods = extractPublicMethods(
    getClass('src/docs/Document.ts', 'Document'),
    new Set(['createPage', 'pageExists', 'addPipeline', 'toData', 'toSVG', 'toSVGPages',
             'resolveScopeReferences', 'parseInputNumberUnitsConvertTo', 'resolveUnitSystem']),
)

// Most Docs methods are one-line shims forwarding to the active Document: they have no
// JSDoc of their own, so they borrow the Document's
const documentByLabel = new Map(documentMethods.map(m => [m.label, m]))
const docsMethods = extractPublicMethods(
    getClass('src/docs/Docs.ts', 'Docs'),
    new Set(['getAssetProxyUrl', 'getAppBaseUrl', 'hasDocs', 'setArchiyou', 'reset', 'executePipelines',
             'checkAndMakeDefaultDoc', 'toInternalData', 'getDocs', 'instructs', 'getInstruct',
             'toData', 'toPDF', 'toSVG', 'toSVGPages']),
).map(m => (m.info ? m : { ...documentByLabel.get(m.label), ...m })) // without a description it has no doc fields

/* ------------------------------------------------------------------ */
/*  Extract: make (the `make` global: frames, walls, part lists)        */
/* ------------------------------------------------------------------ */

const makeMethods = extractPublicMethods(
    getClass('src/make/Make.ts', 'Make'),
    new Set(['setArchiyou', 'packReady']),
)

const partsMethods = extractPublicMethods(getClass('src/make/parts/PartManager.ts', 'PartManager'), new Set(['fromShapes', 'combine', 'fromJSON', 'fromComponent', 'fromEntries']))
const pricingMethods = extractPublicMethods(getClass('src/make/pricing/Pricing.ts', 'Pricing'))

/* ------------------------------------------------------------------ */
/*  Extract: animator (the `animator` global and the Animation it makes) */
/* ------------------------------------------------------------------ */

const animatorMethods = extractPublicMethods(
    getClass('src/animator/Animator.ts', 'Animator'),
    new Set(['reset', 'resolve', 'info', 'animations']),
)

const animationMethods = extractPublicMethods(
    getClass('src/animator/Animation.ts', 'Animation'),
    new Set(['info']),
)

const stylerMethods = extractPublicMethods(getClass('src/docs/styler/Styler.ts', 'Styler'))

/* ------------------------------------------------------------------ */
/*  Assemble: shapeClasses                                              */
/* ------------------------------------------------------------------ */

// Every meshup shape inherits from Shape, and shapeAnnotations patches Shape.prototype,
// so both sets are common to Solid / Curve / Polygon.
const shapeCommonMembers = mergeMembers(meshupShapeMethods, shapeAnnotationMethods)

const shapeClasses: ShapeClassInfo[] = [
    {
        label: 'Solid',
        detail: 'a solid: box, sphere, cylinder, … (Mesh is its old name)',
        members: mergeMembers(shapeCommonMembers, meshupMeshMethods),
    },
    {
        label: 'Curve',
        detail: 'curve / wire (line, arc, spline, rect, circle, …)',
        members: mergeMembers(shapeCommonMembers, meshupCurveMethods),
    },
    {
        label: 'Polygon',
        detail: 'planar face (plane, planeBetween)',
        members: mergeMembers(shapeCommonMembers, meshupPolygonMethods),
    },
    {
        label: 'ShapeCollection',
        detail: 'collection of shapes',
        members: mergeMembers(meshupCollectionMethods, collectionAnnotationMethods),
    },
    {
        label: 'SceneNode',
        detail: 'scene graph node / layer',
        members: mergeMembers(meshupSceneNodeMethods, sceneNodeAnnotationMethods),
    },
    {
        label: 'Sketch',
        detail: '2D sketch on a plane',
        members: extractPublicMethods(getClass('../meshup/src/Sketch.ts', 'Sketch'), new Set(['type'])),
    },
    {
        label: 'Point',
        detail: '3D point',
        statics: pointStatics,
        members: pointMethods,
    },
    {
        label: 'Vector',
        detail: '3D vector',
        statics: vectorStatics,
        members: vectorMethods,
    },
    {
        label: 'Vertex',
        detail: '3D vertex (a Point that lives in the scene)',
        members: vertexMethods,
    },
    {
        label: 'Bbox',
        detail: 'axis-aligned bounding box',
        statics: bboxStatics,
        members: bboxMethods,
    },
    {
        label: 'OBbox',
        detail: 'oriented bounding box',
        statics: obboxStatics,
        members: obboxMethods,
    },
    {
        label: 'Handle',
        detail: 'a point in the viewer that users drag to change a parameter',
        members: extractPublicMethods(getClass('src/interaction/Handle.ts', 'Handle'), new Set(['setArchiyou', 'toData'])),
    },
    {
        label: 'Docs',
        detail: 'the doc global: makes documents',
        members: docsMethods,
    },
    {
        label: 'Document',
        detail: 'a document with pages and containers (view, text, image, …)',
        members: documentMethods,
    },
    {
        label: 'Make',
        detail: 'the make global: frames, walls, boarding, packing and part lists',
        members: makeMethods,
    },
    {
        label: 'PartManager',
        detail: 'make.parts(), $component().parts(): the parts, their materials, products, work, prices and offer',
        members: partsMethods,
    },
    {
        label: 'Pricing',
        detail: 'make.pricing(): the make database\'s prices with make.settings(), and a builder\'s own laid over them',
        members: pricingMethods,
    },
    {
        label: 'Animator',
        detail: 'the animator global: animations of the model, baked into its GLB',
        members: animatorMethods,
    },
    {
        label: 'Animation',
        detail: 'an animation: keys, layouts, visibility, colour, opacity and a camera over time',
        members: animationMethods,
    },
    {
        label: 'Styler',
        detail: 'the styler global: how drawings look, by class, in mm on paper',
        members: stylerMethods,
    },
]

/* ------------------------------------------------------------------ */
/*  Render helpers                                                       */
/* ------------------------------------------------------------------ */

function renderMethodInfo(m: MethodInfo, indent: string): string
{
    const field = (key: keyof MethodInfo) => m[key] ? `\n${indent}  ${key}: ${JSON.stringify(m[key])},` : ''
    return (
        `${indent}{ label: ${JSON.stringify(m.label)}, detail: ${JSON.stringify(m.detail)},` +
        `${field('info')}${field('params')}${field('returns')}${field('example')}\n` +
        `${indent}  type: '${m.type}' },`
    )
}

function renderShapeClass(cls: ShapeClassInfo): string
{
    const indent = '  '
    const memberLines = cls.members.map(m => renderMethodInfo(m, indent + '  ')).join('\n')
    let staticsBlock = ''
    if (cls.statics && cls.statics.length > 0)
    {
        const staticLines = cls.statics.map(m => renderMethodInfo(m, indent + '  ')).join('\n')
        staticsBlock = `\n${indent}  statics: [\n${staticLines}\n${indent}  ],`
    }
    return (
        `  {\n` +
        `    label: ${JSON.stringify(cls.label)},\n` +
        `    detail: ${JSON.stringify(cls.detail)},${staticsBlock}\n` +
        `    members: [\n${memberLines}\n${indent}  ],\n` +
        `  },`
    )
}

/* ------------------------------------------------------------------ */
/*  Write output                                                         */
/* ------------------------------------------------------------------ */

const OUTPUT_PATH = resolve(
    ROOT,
    '../ui/src/editor/completions-data.generated.ts',
)

const header = `\
/**
 * completions-data.generated.ts
 *
 * AUTO-GENERATED by packages/core/scripts/generate-completions.ts
 * Run: pnpm --filter @archiyou/core generate:completions
 *
 * Do NOT edit manually — changes will be overwritten on next generation.
 */

/* eslint-disable */
/* prettier-ignore */

`

const output =
    header +
    `export interface MethodInfo {\n` +
    `  label: string;\n  detail: string;\n  info?: string;\n` +
    `  params?: Array<{ name: string; info: string }>;\n  returns?: string;\n  example?: string;\n` +
    `  type: 'function' | 'property';\n}\n\n` +
    `export interface ShapeClassInfo {\n` +
    `  label: string;\n  detail: string;\n  statics?: MethodInfo[];\n  members: MethodInfo[];\n}\n\n` +
    `export const modelerFunctions: MethodInfo[] = [\n` +
    modelerFunctions.map(m => renderMethodInfo(m, '  ')).join('\n') +
    `\n];\n\n` +
    `export const shapeClasses: ShapeClassInfo[] = [\n` +
    shapeClasses.map(renderShapeClass).join('\n') +
    `\n];\n`

mkdirSync(dirname(OUTPUT_PATH), { recursive: true })
writeFileSync(OUTPUT_PATH, output, 'utf-8')
console.log(`✓ Wrote completions data to ${OUTPUT_PATH}`)
console.log(`  modelerFunctions: ${modelerFunctions.length} entries`)
console.log(`  shapeClasses: ${shapeClasses.length} classes`)
shapeClasses.forEach(c => console.log(`    ${c.label}: ${c.members.length} members`))
