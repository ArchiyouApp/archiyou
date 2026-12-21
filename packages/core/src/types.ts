/**
 *  General internal types
 *  
 *  - Module-specific types are in their own files, e.g. modeler/types.ts
 *  - We use Typebox for validation of most user-facing methods as well as for type inference 
 * 
 */

import type { OutputTranslator } from './i18n/output';
import type { Modeler } from "./modeler/Modeler";
import type { Calc } from "./calc/Calc";
import type { Docs } from "./docs/Docs";
import type { Annotator } from "./annotator/Annotator";
import type { Interactor } from "./interaction/Interactor";
import type { ManagedHandlesData } from "./interaction/types";
import type { ParamOperation, ScriptParamData, ManagedBehavioursData, ManagedValuesData } from "./execution/types";
import type { Console } from "./console/Console";
import type { Runner } from "./runner/Runner";
import type { MaterialManager } from "./materials/MaterialManager";
import type { ModuleRegistry } from "./modules/ModuleRegistry";
import type { RecipeApi } from "./modeler/Recipe";
import type { SceneNodeData } from "./modeler/types";
import type { Animator } from "./animator/Animator";
import type { Styler } from "./docs/styler/Styler";
import type { AnimationInfo } from "./animator/types";


/** The Archiyou modules used for app and modules to interact */
export interface ArchiyouModules 
{
    console: Console,
    modeler: Modeler,
    calc: Calc,
    docs: Docs,
    annotator: Annotator,
    interactor: Interactor,
    runner: Runner,
    materials: MaterialManager
    /** Made on first use: a script that never names `animator` has none (see Runner
     *  _addModulesToScopeState and animator/Animator.ts). */
    animator?: Animator
    /** How drawings are drawn. Made on first use, like the animator; none means the default rules. */
    styler?: Styler
    /** Optional, separately-distributed script modules (see src/modules/). Lets
     *  one module reach another, and the built-ins reach modules. Undefined in
     *  contexts that build an ArchiyouModules without a Runner. */
    modules?: ModuleRegistry,
    /** Read access to shape recipes for script modules that declare `recipes` (Recipe.ts
     *  `recipeApi`). Set by the Runner for runs that record recipes. */
    recipes?: RecipeApi,
    /** What the run shows, in the user's language (i18n/output.ts). Set by the Runner per run;
     *  undefined outside a run, which shows everything as written. */
    translator?: OutputTranslator,
    /** Add a pipeline to this scope, as `$pipeline()` does: for script modules (sdkTypes
     *  AyArchiyou.pipeline). Set by the Runner per scope. */
    pipeline?: (name:string, fn:(mainScope?:any) => any) => any,
    // modeling kernels
    oc?: any, // the brep kernel (cadrs)
    meshup?: any, // Meshup (mesh/curve) // TODO: TS typing
}


/** Archiyou State data that can't be encoded in (GLB) output  
 *  After execution this data is either added to RunnerScriptExecutionResult 
 *  or added to extras of GLB output
 *  
 *  Users of this data are mostly the viewer, scene navigator etc. 
 *   But advanced usage might include defining/changing the params from the script
 *   and handling input options from the script with gizmos
*/
export interface ArchiyouStateData
{
    scenegraph?: SceneNodeData
    annotations?: Array<any> // TODO: TS typing: DimensionLineData etc.
    /** Op stream produced by Interactor.getManagedHandlesData(). Empty array = quiet re-exec. */
    managedHandles?: ManagedHandlesData
    /** Scene paths of shapes that declared onClick() this run. Tells the viewer
     *  which meshes are clickable-for-re-run (a click on one re-runs the script
     *  with that path selected). */
    interactiveShapes?: Array<string>
    //gizmos?: Array<Gizmo>,
    /** Params the script defined/changed/dropped this run (via $PARAMS.define()).
     *  The app merges these into the param menu (code is source of truth). */
    managedParams?:Record<ParamOperation, Array<ScriptParamData>>
    /** Presets the script declared this run (via $PARAMS.preset()).
     *  Shaped like Script.presets: Record<presetName, Record<paramName, ScriptParamData>>. */
    managedPresets?:Record<string, Record<string, ScriptParamData>>
    /** Dynamic param behaviours declared this run (via $PARAMS.NAME.enableIf()/visibleIf()/...).
     *  Serialized fn sources, evaluated app-side on every value change. NOT a definition
     *  change: applying these never sets _definedProgrammatically. Shape: paramName → target → src. */
    managedBehaviours?:ManagedBehavioursData
    /** Values the script wrote this run (via $PARAMS.NAME.set()/push()) that differ from the
     *  ones it started with. The app keeps them as the params' values, and re-runs when asked. */
    managedValues?:ManagedValuesData
    /** Instructables declared this run (via docs.instruct()), as resolved step data.
     *
     *  Carried on the state rather than only in GLB extras so the viewer can step through a
     *  manual on an ORDINARY run — the editor asks for `default/model/glb` with no options, so
     *  a GLB-only channel would be empty unless the user knew to add `?instruct`. It is plain
     *  JSON of a few KB (paths and text, no geometry), and it is the same data
     *  `extras.instruct` carries for a standalone file. */
    instruct?:Array<any> // InstructData[] — typed loosely here, like annotations
    /** Animations declared this run (via animator), as declarations only: what the Animation
     *  tool lists before anything is baked. The resolved tracks travel with the GLB, in
     *  `extras.animations`, when an output asks for them. Absent when the script never used
     *  the animator. */
    animations?:Array<AnimationInfo>
}

