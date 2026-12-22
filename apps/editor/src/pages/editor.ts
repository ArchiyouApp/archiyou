import { LitElement, html, css } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { SignalWatcher } from '@lit-labs/signals';
import { type RouterLocation } from '@vaadin/router';

import { createExecutionFailureResult, runScript, stopExecution, warmupWorker } from '../services/execution-service';
import { scheduleWorkingThumbnail } from '../services/thumbnails';
import { getOutput } from '@archiyou/core/src/runner/worker/output';
import { authService } from '../services/auth-service';

import '@awesome.me/webawesome/dist/components/icon/icon.js';
import '@awesome.me/webawesome/dist/components/button/button.js';
import '@awesome.me/webawesome/dist/components/dialog/dialog.js';

import '@archiyou/ui/editor/main-menu.js';
import '@archiyou/ui/editor/codebox.js';
import '@archiyou/ui/viewer/model-viewer.js';
import '@archiyou/ui/params/param-menu.js';
import '@archiyou/ui/params/presets-menu.js';
import '@archiyou/ui/editor/toolbar.js';
import '@archiyou/ui/editor/tool-panels.js';
import '@archiyou/ui/editor/tools/scene-tool.js';
import '@archiyou/ui/editor/tools/data-tool.js';
import '@archiyou/ui/editor/tools/metrics-tool.js';
import '@archiyou/ui/editor/tools/document-viewer.js';
import '@archiyou/ui/editor/tools/instruct-tool.js';
import '@archiyou/ui/editor/tools/console-tool.js';
import '@archiyou/ui/editor/tools/profiling-tool.js';
import '@archiyou/ui/editor/tools/help-tool.js';
import '@archiyou/ui/editor/tools/versions-tool.js';
import '@archiyou/ui/bottom-sheet.js';
import '@archiyou/ui/editor/file-info.js';
import '@archiyou/ui/editor/script-manager.js';
import '@archiyou/ui/editor/script-importer.js';
import '@archiyou/ui/editor/share-script-menu.js';
import '@archiyou/ui/projects/add-to-project-menu.js';
import '@archiyou/ui/editor/publish-script-menu.js';
import '@archiyou/ui/editor/manage-configurators-menu.js';
import '@archiyou/ui/editor/modules-menu.js';
import '@archiyou/ui/editor/keys-menu.js';
import type { ToolDef } from '@archiyou/ui/editor/toolbar.js';

import { editorScript, executing, executionResult, scenegraph, scriptParams, scripts, updateScriptCode, setExecutionResult, setExecuting, paramValue, createNewScript, openScript, openSharedScript, deleteScriptById, importScriptFromData, isReadOnly, isScriptNameTaken, selectedPath, scriptUnitSystemOverride, docUnitSystemOverride, perStatement, kernel, autoRun, wasActiveScriptRestored, activePipeline, pipelineModelPath, forActivePipeline, bakeAnimations, registerOutputRunner, registerToolOutputsFiller, docToShow } from '../state/workspace';
import { outputLocale, outputTranslationsVersion, withOutputTranslations } from '../state/locale';
import type { OutputRunOptions } from '../state/core';
import { currentValues, type ConfigurationInput } from '../services/projects';
import { editorPathFor, resolveScriptLink } from '../services/script-links';
import { refreshFromServer, resolveConflict, saveConflict } from '../services/scripts-sync';
import type { ConflictOutcome } from '../services/scripts-sync';
import { registerScheduleExecution, registerParamFrameRunner, triggerResetCamera } from '../state/viewer';
import { registerHelpRunner, openHelpDoc, claimOnboarding, setHelpCursor, lookupHelpAtCursor, ONBOARDING_PATH } from '../state/help';
import { compactLayout } from '../state/editor';
import type { RunnerScriptExecutionRequest, RunnerScriptExecutionResult } from '@archiyou/core/src/runner/types';
import type { ScriptData } from '@archiyou/core/src/execution/types';

/** Model formats offered in the main menu ▸ Export to… (see _exportModel()) */
type ExportModelFormat = 'glb'|'stl'|'amf'|'dae'|'svg'|'dxf'|'fcstd'|'ifc'|'scad'|'btlx';

@customElement('page-editor')
export class PageEditor extends SignalWatcher(LitElement)
{
  //// SETTINGS ////
  CONST_AUTORUN_DELAY = 1000;    // ms to wait after code changes before auto-running
  CONST_AUTORUN_MIN_SIZE = 5;   // minimum code length to trigger auto-run

  /** Toolbar order, top to bottom. */
  readonly TOOLS: ToolDef[] = [
    { id: 'help',    icon: 'circle-question-mark', name: 'Help', exclusive: false, component: 'editor-help-tool',   width: 32, height: 60 },
    { id: 'console', icon: 'terminal',   name: 'Console',   exclusive: false, component: 'editor-console-tool',  width: 30, height: 50 },
    { id: 'scene',   icon: 'network',    name: 'Scene',     exclusive: false, component: 'editor-scene-tool',    width: 30, height: 50 },
    { id: 'data',    icon: 'table',      name: 'Data',      exclusive: false, component: 'editor-data-tool',     width: 30, height: 50 },
    { id: 'metrics', icon: 'chart-bar',  name: 'Metrics',   exclusive: false, component: 'editor-metrics-tool',  width: 30, height: 50,  outputs: ['default/metrics/*/json'] },
    // Documents of the picked pipeline (see _toolOutputs()): the model's are all of them
    { id: 'docs',    icon: 'file-text',  name: 'Documents', exclusive: false, component: 'editor-document-tool', width: 40, height: 60, outputs: ['default/docs/*/svg', 'default/docs/*/svg-pages'] },
    { id: 'instruct', icon: 'list-ordered', name: 'Instructions', exclusive: false, component: 'editor-instruct-tool', width: 30, height: 50 },
    // loaded on first open: most scripts are never animated, and the editor bundle does not carry it for them
    { id: 'animation', icon: 'clapperboard', name: 'Animation', exclusive: false, component: 'editor-animation-tool', width: 30, height: 55,
      load: () => import('@archiyou/ui/editor/tools/animation-tool.js') },
    { id: 'profiling', icon: 'timer',    name: 'Profiling', exclusive: false, component: 'editor-profiling-tool', width: 30, height: 50 },
    { id: 'versions', icon: 'history',   name: 'Versions',  exclusive: false, component: 'editor-versions-tool', width: 34, height: 60 },
  ];

  //// 

  override render()
  {
    // Track the unit system overrides so a flip re-runs to regenerate doc/SVG text. The
    // overrides, not the effective systems: those also move when a run reports units().
    // The output language too: tables and documents are made in it.
    this._pendingUnitSystem = `${scriptUnitSystemOverride.get() ?? ''}/${docUnitSystemOverride.get() ?? ''}/${outputLocale.get() ?? ''}/${outputTranslationsVersion.get()}`;
    // Same for the geometry kernel — read here so SignalWatcher tracks it.
    this._pendingKernel = kernel.get();
    // And the pipeline picked next to the Run button
    this._pendingPipeline = activePipeline.get();
    // And whether the Animation tool has the script's animations baked into the model
    this._pendingAnimations = bakeAnimations.get();
    // Phones: viewer on top, params + code below, rails as bars, tools in a sheet.
    // The same elements in every layout, so the viewer and the editor survive a rotation.
    const compact = compactLayout.get();
    this.toggleAttribute('compact', compact);
    const tools = this._activeTools;
    return html`
      <editor-main-menu
        data-help="main-menu"
        ?horizontal=${compact}
        .active=${this._activeSection}
        @menu-action=${this._handleMenuAction}
        @menu-select=${this._handleMenuSelect}
      ></editor-main-menu>
      ${this._linkError ? html`
        <div class="link-error" role="alert">
          <wa-icon library="lucide" name="link-2-off"></wa-icon>
          <span class="link-error-text">${this._linkError}</span>
          <button class="link-error-close" title="Dismiss" @click=${() => (this._linkError = '')}>
            <wa-icon library="lucide" name="x"></wa-icon>
          </button>
        </div>` : ''}
      ${this._notice && !this._linkError ? html`
        <div class="link-error notice" role="status">
          <wa-icon library="lucide" name="info"></wa-icon>
          <span class="link-error-text">${this._notice}</span>
          <button class="link-error-close" title="Dismiss" @click=${() => (this._notice = '')}>
            <wa-icon library="lucide" name="x"></wa-icon>
          </button>
        </div>` : ''}
      <div class="work">
      <wa-split-panel
            orientation=${compact ? 'vertical' : 'horizontal'}
            position=${compact ? 45 : this._wideHelp ? 100 / 3 : 50}
            snap="25% 50% 75%"
        >
        <wa-icon class="split-grip"
            slot="divider" library="lucide" name=${compact ? 'grip-horizontal' : 'grip-vertical'}></wa-icon>
        <div class="left-panel" slot=${compact ? 'end' : 'start'}>
          <editor-file-info data-help="file-info" @script-forked=${this._handleScriptForked}></editor-file-info>
          <presets-menu></presets-menu>
          <param-menu data-help="params" @param-value-change=${() => this._scheduleParamExecute()}></param-menu>
          <editor-code-box
              data-help="code"
              .code=${editorScript.get()?.code ?? ''}
              .scriptId=${editorScript.get()?.fileId ?? null}
              ?readonly=${isReadOnly.get()}
            @change=${this._handleCodeChange}
            @execute=${this._handleExecute}
            @stop=${this._stop}
            @cursor-change=${(e: CustomEvent<{ code: string, pos: number }>) => setHelpCursor(e.detail.code, e.detail.pos)}
            @help-lookup=${this._handleHelpLookup}
          ></editor-code-box>
        </div>
        <wa-split-panel
          slot=${compact ? 'start' : 'end'}
          class="viewer-tools-split ${tools.length > 0 && !compact ? 'has-tools' : ''}"
          position=${compact ? 100 : this._wideHelp ? 50 : tools.length > 0 ? 100 - tools.reduce((max, t) => Math.max(max, t.width), 0) : 100}
        >
          ${tools.length > 0 && !compact ? html`<wa-icon slot="divider" class="split-grip" library="lucide" name="grip-vertical"></wa-icon>` : ''}
          <model-viewer slot="start" data-help="viewer"></model-viewer>
          ${compact ? '' : html`
            <editor-tool-panels
              slot="end"
              .tools=${tools}
              @tool-close=${this._handleToolClose}
              @version-restore=${this._handleVersionRestore}
              @script-edit=${this._handleScriptEdit}
            ></editor-tool-panels>`}
        </wa-split-panel>
      </wa-split-panel>
      ${compact && tools.length > 0 ? html`
        <bottom-sheet class="tools-sheet" detents="half full" detent="half" dismissible
            @sheet-dismiss=${() => { this._activeTools = []; }}>
          <span slot="header" class="tools-sheet-title">${tools.map(t => t.name).join(' · ')}</span>
          <editor-tool-panels
            .tools=${tools}
            @tool-close=${this._handleToolClose}
            @version-restore=${this._handleVersionRestore}
            @script-edit=${this._handleScriptEdit}
          ></editor-tool-panels>
        </bottom-sheet>` : ''}
      </div>
      <editor-toolbar
        data-help="toolbar"
        ?horizontal=${compact}
        .tools=${this.TOOLS}
        .activeIds=${this._activeTools.map(t => t.id)}
        @tool-toggle=${this._handleToolToggle}
      ></editor-toolbar>
      <script-manager
        ?open=${this._showScriptManager}
        ?opening=${this._openingScript}
        @script-manager-open=${this._handleScriptManagerOpen}
        @script-manager-open-shared=${this._handleScriptManagerOpenShared}
        @script-manager-cancel=${this._handleScriptManagerCancel}
        @script-delete=${this._handleScriptDelete}
      ></script-manager>
      <share-script-menu
        ?open=${this._showShareMenu}
        @share-script-done=${this._handleShareDone}
        @share-script-cancel=${this._handleShareCancel}
      ></share-script-menu>
      <add-to-project-menu
        ?open=${this._showAddToProject}
        .build=${this._buildConfiguration}
        suggestedTitle=${editorScript.get()?.name ?? ''}
        @add-to-project-close=${() => { this._showAddToProject = false; }}
      ></add-to-project-menu>
      <publish-script-menu
        ?open=${this._showPublishMenu}
        .editData=${this._editConfigurator}
        @publish-script-done=${this._handlePublishDone}
        @publish-script-cancel=${this._handlePublishCancel}
      ></publish-script-menu>
      <manage-configurators-menu
        ?open=${this._showManageConfigurators}
        @manage-configurators-edit=${this._handleManageConfiguratorsEdit}
        @manage-configurators-cancel=${this._handleManageConfiguratorsCancel}
      ></manage-configurators-menu>
      <editor-modules-menu
        ?open=${this._showModules}
        @modules-menu-cancel=${() => { this._showModules = false; }}
      ></editor-modules-menu>
      <editor-keys-menu
        ?open=${this._showKeys}
        @keys-menu-cancel=${() => { this._showKeys = false; }}
      ></editor-keys-menu>
      <script-importer
        ?open=${this._showScriptImporter}
        @script-importer-cancel=${this._handleScriptImporterCancel}
        @script-importer-import=${this._handleScriptImporterImport}
      ></script-importer>
      <wa-dialog
        class="delete-dialog"
        label="Delete script"
        ?open=${this._showDeleteConfirm}
        @wa-after-hide=${this._handleDeleteDialogAfterHide}
      >
        <p class="delete-message">
          Delete <strong>${editorScript.get()?.name ?? 'this script'}</strong>? This removes it
          from your scripts here and on the server, and cannot be undone.
        </p>
        <wa-button slot="footer" appearance="outlined" @click=${this._handleDeleteCancel}>
          Cancel
        </wa-button>
        <wa-button slot="footer" variant="danger" @click=${this._handleDeleteConfirm}>
          Delete
        </wa-button>
      </wa-dialog>
      <wa-dialog
        class="conflict-dialog"
        label="Newer version on the server"
        ?open=${saveConflict.get() !== null}
        @wa-hide=${this._handleConflictHide}
      >
        <p class="delete-message">
          <strong>${saveConflict.get()?.name || 'This script'}</strong> was saved elsewhere (another tab,
          browser or a script) after you opened it here. Your changes here are not saved yet.
        </p>
        <p class="delete-message">
          Load the saved version to go on from it. Overwrite only when this copy is the one to keep:
          it goes on top of the saved version, which stays in the history.
        </p>
        <wa-button slot="footer" appearance="outlined" @click=${() => this._handleConflict('mine')}>
          Overwrite with mine
        </wa-button>
        <wa-button slot="footer" variant="brand" @click=${() => this._handleConflict('theirs')}>
          Load the saved version
        </wa-button>
      </wa-dialog>
    `;
  }

  // Properties
  @property({ attribute: false }) location?: RouterLocation;

  @state() private _activeSection: 'info' | 'code' | 'history' | 'files' | 'templates' | 'help' | 'settings' | null = 'code';
  @state() private _activeTools: ToolDef[] = [];
  private _linkedTutorial: string | null = null;
  @state() private _showScriptManager = false;
  /** Open Script is fetching the picked script's latest version from the server */
  @state() private _openingScript = false;
  @state() private _showScriptImporter = false;
  @state() private _showShareMenu = false;
  @state() private _showPublishMenu = false;
  @state() private _showManageConfigurators = false;
  @state() private _showModules = false;
  @state() private _showKeys = false;
  @state() private _showAddToProject = false;
  @state() private _showDeleteConfirm = false;
  // Non-null → the publish menu opens in edit mode for this published version.
  @state() private _editConfigurator: ScriptData | null = null;
  // Why a /editor/{…} deep link could not be opened (empty = no problem).
  @state() private _linkError = '';
  // Informational popup, same look as the link error (empty = hidden). See _showNotice().
  @state() private _notice = '';
  private _noticeTimer?: ReturnType<typeof setTimeout>;


  // Lifecycle
  override connectedCallback()
  {
    super.connectedCallback();
    // The code editor's key badge (<editor-key-badge>) opens the Keys menu.
    this.addEventListener('open-keys', this._openKeys);
    // Register execution callback so the viewer can trigger re-execution
    // when a handle (or other interaction) changes a param value.
    registerScheduleExecution(() => this._scheduleParamExecute());
    // The help panel's tutorials put code in the editor and run it through here
    registerHelpRunner(code => void this._runHelpCode(code));
    // The Animation tool runs a parameter sweep's frames through here
    registerParamFrameRunner(params => this._runParamFrame(params));
    // The Data tool makes a table's HTML page through here
    registerOutputRunner((outputs, options) => this._runOutputs(outputs, options));
    // The Documents tool has the document picked in it made through here
    registerToolOutputsFiller(() => void this._fillToolOutputs());
    this._consumeNewQueryParam();
    void this._consumeScriptLink();
    // A tutorial link wins over the first-visit tour. Either way the help panel opens.
    const tutorial = this._consumeTutorialQueryParam();
    const tour = !tutorial && claimOnboarding();
    if (tour) void openHelpDoc(ONBOARDING_PATH);
    if (tutorial || tour) this._activeTools = this.TOOLS.filter(t => t.id === 'help');

    warmupWorker()
      .then(() => {
        this.checkAutoRun(true);
      })
      .catch(err => {
        console.error('Editor: worker init failed:', err);
        setExecutionResult(createExecutionFailureResult({
          kernel: 'mesh',
          script: editorScript.get()?.toData() as any,
        } as any, err));
      });
  }

  override willUpdate(changed: Map<string, unknown>)
  {
    // Also handle in-place navigation to /editor?new (Vaadin Router may
    // re-resolve the route without a full re-mount).
    if (changed.has('location'))
    {
      this._consumeNewQueryParam();
      void this._consumeScriptLink();
      this._consumeTutorialQueryParam();
    }
  }

  override updated()
  {
    this._reflectScriptUrl();

    // Metric/Imperial flip → re-run so doc/SVG dimension text regenerates with
    // the new units (3D dims + readouts already update live). Skip the first
    // paint (no prior value) to avoid an extra run on load.
    if (this._lastUnitSystem !== null && this._pendingUnitSystem !== this._lastUnitSystem)
    {
      this._lastUnitSystem = this._pendingUnitSystem;
      this.checkAutoRun(true);
    }
    else
    {
      this._lastUnitSystem = this._pendingUnitSystem;
    }

    // Kernel flip → re-run, so the viewer immediately shows the same script built by the
    // other kernel. Same first-paint guard as above.
    if (this._lastKernel !== null && this._pendingKernel !== this._lastKernel)
    {
      this._lastKernel = this._pendingKernel;
      this.checkAutoRun(true);
    }
    else
    {
      this._lastKernel = this._pendingKernel;
    }

    // The Animation tool opened: run to bake the animations (always, like a pipeline pick).
    // Closed, the next run goes without them; the model on screen can keep them till then.
    if (this._lastAnimations !== undefined && this._pendingAnimations && this._pendingAnimations !== this._lastAnimations)
    {
      void this.execute();
    }
    this._lastAnimations = this._pendingAnimations;

    // Another pipeline picked: run for its output (always, also without automatic execute)
    if (this._lastPipeline !== null && this._pendingPipeline !== this._lastPipeline)
    {
      this._lastPipeline = this._pendingPipeline;
      void this.execute();
    }
    else
    {
      this._lastPipeline = this._pendingPipeline;
    }
  }

  private _pendingUnitSystem: string | null = null;
  private _pendingAnimations: string | null = null;
  private _lastAnimations: string | null | undefined = undefined;
  private _lastUnitSystem: string | null = null;
  private _pendingKernel: string | null = null;
  private _lastKernel: string | null = null;
  private _pendingPipeline: string | null = null;
  private _lastPipeline: string | null = null;

  // ── Script deep links (/editor/{name}[:{version}], /editor/{author}/{name}[:{version}]) ──

  /** The link currently being (or already) resolved — guards against re-resolving
   *  the same URL on every `location` update, and against the URL reflection
   *  below racing an in-flight resolution. */
  private _resolvedLink: string | null = null;
  private _resolvingLink = false;

  /** What the editor is showing instead, for a failed deep link — the load
   *  never touches the active script, so this is always still accurate. */
  private _fallbackStateMessage(): string
  {
    const name = editorScript.get()?.name ?? 'untitled';
    return wasActiveScriptRestored
      ? `The editor kept the script that was already open, “${name}”.`
      : `The editor started a new script, “${name}” (nothing was saved in this browser yet).`;
  }

  /** Open the script addressed by the URL, if any. Failures leave the current
   *  script alone and show a dismissible popup. */
  private async _consumeScriptLink()
  {
    const params = (this.location?.params ?? {}) as Record<string, string>;
    const scriptAndVersion = params.scriptAndVersion;
    const author = params.author ?? null;
    if (!scriptAndVersion) { this._resolvedLink = null; return; }

    const key = author ? `${author}/${scriptAndVersion}` : scriptAndVersion;
    if (this._resolvedLink === key) return;   // already handled this URL
    this._resolvedLink = key;
    this._linkError = '';
    this._resolvingLink = true;

    try
    {
      const result = await resolveScriptLink(author, scriptAndVersion);
      if (!result.ok)
      {
        this._linkError = `${result.message} ${this._fallbackStateMessage()}`;
        console.warn(`Editor: script link "${key}" — ${result.reason}: ${result.message}`);
        return;
      }
      // Canonicalise the URL now (e.g. ":latest" → the version actually loaded)
      // rather than waiting for the next render.
      this._resolvingLink = false;
      this._reflectScriptUrl();
      triggerResetCamera();
      void this._handleExecute();
    }
    catch (err)
    {
      this._linkError = `Could not open “${key}”: ${(err as Error)?.message ?? err} ${this._fallbackStateMessage()}`;
    }
    finally
    {
      this._resolvingLink = false;
    }
  }

  /** Keep the address bar on the active script so the URL is always copy-able.
   *  Own scripts link by name only (their working copy is the latest); a name
   *  shared by several local scripts would be ambiguous, so those stay on the
   *  bare /editor path. `replaceState` — no history entry, no re-navigation. */
  private _reflectScriptUrl()
  {
    if (this._resolvingLink) return;

    const script = editorScript.get();
    const name = script?.name;

    // Ambiguous own name (e.g. several "untitled") → don't advertise a link
    // that could resolve to a different script later.
    const ambiguous = !!name && !isReadOnly.get() && isScriptNameTaken(name, script?.fileId);
    const target = ambiguous ? '/editor' : editorPathFor(script);

    if (window.location.pathname === target) return;
    if (!window.location.pathname.startsWith('/editor')) return;   // navigated away

    history.replaceState(null, '', `${target}${window.location.search}`);
    // Mirror the router's (decoded) param form so this URL isn't resolved again.
    this._resolvedLink = target === '/editor'
      ? null
      : target.slice('/editor/'.length).split('/').map(decodeURIComponent).join('/');
  }

  /** If the URL has a `new` query param, archive the active script,
   *  create a fresh one, then clean the URL so a refresh doesn't repeat. */
  private _consumeNewQueryParam()
  {
    try
    {
      const params = new URL(window.location.href).searchParams;
      if (!params.has('new')) return;
      createNewScript();
      history.replaceState(null, '', '/editor');
    }
    catch (err)
    {
      console.warn('Editor::_consumeNewQueryParam():', err);
    }
  }

  /** `/editor?tutorial=<name>` opens the help panel on that tutorial (in a new script),
   *  code, viewer and help a third of the width each. The param stays in the URL while
   *  the tutorial is open (state/help.ts), so the link can be copied. Returns true when
   *  the param was there. */
  private _consumeTutorialQueryParam(): boolean
  {
    try
    {
      const url = new URL(window.location.href);
      const name = url.searchParams.get('tutorial');
      if (name === null) return false;
      // Kept in the URL, so seen again on the next location change: open it once
      if (name === this._linkedTutorial) return true;
      this._linkedTutorial = name;

      this._openTool('help');
      void openHelpDoc(`tutorials/${name}`).then(found =>
      {
        if (!found) this._showNotice(`There is no tutorial called “${name}”.`);
      });
      return true;
    }
    catch (err)
    {
      console.warn('Editor::_consumeTutorialQueryParam():', err);
      return false;
    }
  }

  /** F1 in the code: the API reference for the word at the cursor, in the help panel. */
  private _handleHelpLookup(e: CustomEvent<{ code: string, pos: number }>)
  {
    setHelpCursor(e.detail.code, e.detail.pos);
    this._openTool('help');
    void lookupHelpAtCursor();
  }

  /** Put help code (a tutorial step) in the editor and run it right away. */
  private async _runHelpCode(code: string)
  {
    if (isReadOnly.get()) return;
    updateScriptCode(code);
    await this._runNow();
  }

  /** The Versions tool restored a version (already saved): run it. */
  private _handleVersionRestore()
  {
    void this._runNow();
  }

  /** A tool changed the code (the Animation tool added, renamed or removed an animation): take
   *  it and run it, also without automatic execute, so the tool sees what it did. */
  private _handleScriptEdit(e: CustomEvent<{ code: string }>)
  {
    if (isReadOnly.get()) return;
    updateScriptCode(e.detail.code);
    void this._runNow();
  }

  /** Run the script right after its code was replaced from outside the code box. */
  private async _runNow()
  {
    // The code box echoes the new code back as a change event, which schedules an
    // automatic run a moment later — on top of this one. Let it do so, then cancel it.
    await this.updateComplete;
    await this.shadowRoot?.querySelector('editor-code-box')?.updateComplete;
    if (this._codeChangeTimeout !== null)
    {
      clearTimeout(this._codeChangeTimeout);
      this._codeChangeTimeout = null;
    }

    // after the run going on rather than one more after it
    await this._whenIdle();
    void this._handleExecute();
  }

  private _whenIdle(): Promise<void>
  {
    return executing.get()
      ? new Promise(resolve => setTimeout(() => resolve(this._whenIdle()), 50))
      : Promise.resolve();
  }

  // Internal state
  private _code = '';
  private _codeChangeTimeout: number | null = null;
  private _paramExecTimeout: number | null = null;

  // Methods 

  /** Execute immediately (50 ms debounce to coalesce rapid slider ticks) after a param value change */
  private _scheduleParamExecute()
  {
    if (this._paramExecTimeout !== null) clearTimeout(this._paramExecTimeout);
    this._paramExecTimeout = window.setTimeout(() =>
    {
      this._paramExecTimeout = null;
      this.execute();
    }, 50);
  }

  private _handleCodeChange(e: CustomEvent<string>)
  {
    this._code = e.detail;
    updateScriptCode(this._code);
    this.checkAutoRun();
  }

  /** Check if code meets criteria and auto-run now or after the idle delay. */
  checkAutoRun(immediate: boolean = false)
  {
    const scriptCode = editorScript.get()?.code ?? '';
    if (this._codeChangeTimeout !== null)
    {
      clearTimeout(this._codeChangeTimeout);
      this._codeChangeTimeout = null;
    }

    // Automatic execute disabled → never auto-run; the user runs via the Run button.
    if (!autoRun.get())
    {
      return;
    }

    if (scriptCode.length < this.CONST_AUTORUN_MIN_SIZE)
    {
      this._codeChangeTimeout = null;
      return;
    }

    if (immediate)
    {
      this._codeChangeTimeout = null;
      this.execute();
      return;
    }

    this._codeChangeTimeout = window.setTimeout(() =>
    {
      this._codeChangeTimeout = null;
      this.execute();
    }, this.CONST_AUTORUN_DELAY);
  }

  /** Build an execution request for the current script and params. */
  private _buildRequest(outputs: string[], messages: string[] = ['info', 'geom', 'user', 'warn', 'error', 'exec']): RunnerScriptExecutionRequest
  {
    // The active script already serialises its canonical params (with schema,
    // default, order, units, _value) via toData().
    const active = editorScript.get();
    const scriptData = active?.toData() as any;
    // A script that is not synced yet has no author, but it is the signed-in user's. Without
    // it the Runner cannot tell whose '@author/name:dev' and 'name:0.6' are the own ones.
    if (scriptData && !scriptData.author) scriptData.author = authService.getUser()?.id ?? undefined;
    const params = scriptParams.get();

    const paramValues: Record<string, any> = Object.fromEntries(
      params.map(p => [p.name, paramValue(p)])
    );

    // Forward the local library (excluding the active script) so the Runner
    // can resolve $component('./name') against linked scripts. Sent as
    // ScriptData[] — structured-clone-safe over the Comlink boundary.
    const componentScripts = scripts.get()
      .filter(s => s.fileId !== active?.fileId)
      .map(s => s.toData());

    return {
      outputs,
      messages,
      // in the output language, with its latest published version's translations (state/locale.ts)
      script: scriptData ? withOutputTranslations(scriptData) : scriptData,
      params: paramValues,
      selection: selectedPath.get() ? [selectedPath.get() as string] : [],
      componentScripts,
      // the overrides only: unset, the run follows the script's units()
      unitSystem: scriptUnitSystemOverride.get(),
      docUnitSystem: docUnitSystemOverride.get(),
      // the language the output is shown in (Documents and Data tools), unset: as written
      ...(outputLocale.get() ? { locale: outputLocale.get()! } : {}),
      // per-statement mode: partial model on error + profiling (toggled next to Run)
      perStatement: perStatement.get(),
      // geometry kernel for this run: mesh (default) or brep (toggled next to Run)
      kernel: kernel.get(),
    } as RunnerScriptExecutionRequest;
  }

  /** Execute the current script: model, tables and the outputs of the open tools, in one run.
   *
   *  One run at a time. Code edits and parameter ticks used to start a run each, on top of
   *  the ones still going: they queued up behind each other in the worker, and a late one
   *  could write its result over a newer one. A trigger during a run now only asks for one
   *  more, which then runs with the code and params as they are by then. Every caller gets
   *  the result of the last run. */
  async execute(): Promise<RunnerScriptExecutionResult | undefined>
  {
    if (this._running)
    {
      this._rerun = true;
      return this._running;
    }

    this._stopped = false;
    this._running = this._showRunning((async () =>
    {
      let result: RunnerScriptExecutionResult | undefined;
      do
      {
        this._rerun = false;
        result = await this._executeOnce();
      }
      while (this._rerun);
      return result;
    })());

    try
    {
      return await this._running;
    }
    finally
    {
      this._running = null;
      // the document on screen when the run did not know its name yet (a first run)
      if (!this._stopped) void this._fillToolOutputs();
    }
  }

  /** Stop the run going on (the Run button turns into Stop meanwhile). The result on screen
   *  stays, and nothing asked for during the run follows it. */
  private _stop = () =>
  {
    this._rerun = false;
    this._stopped = true;
    stopExecution();
  };

  /** Show a run as going on (executing) while this work runs */
  private async _showRunning<T>(work: Promise<T>): Promise<T>
  {
    this._runsShown++;
    setExecuting(true);
    try
    {
      return await work;
    }
    finally
    {
      if (--this._runsShown === 0) setExecuting(false);
    }
  }
  private _runsShown = 0;
  private _stopped = false;

  private _running: Promise<RunnerScriptExecutionResult | undefined> | null = null;

  /** One frame of a parameter sweep (the Animation tool): the model's GLB with these parameter
   *  values. It takes its turn with the editor's own runs, so the worker runs one script at a
   *  time; a run asked for meanwhile goes after it. Nothing on screen changes. */
  private async _runParamFrame(params: Record<string, any>): Promise<ArrayBuffer | null>
  {
    return this._runAside(async () =>
    {
      const request = this._buildRequest(['default/model/glb'], ['error']);
      request.params = { ...(request.params ?? {}), ...params };
      const result = await runScript(request);
      const glb = (result && result.status !== 'error') ? getOutput(result, 'default/model/glb') : undefined;
      return (glb instanceof ArrayBuffer) ? glb : (glb instanceof Uint8Array) ? glb.slice().buffer as ArrayBuffer : null;
    });
  }

  /** A run for just these outputs, with the parameter values on screen; its result is the
   *  caller's and is not shown (see runOutputs in state/core) */
  private async _runOutputs(outputs: string[], options: OutputRunOptions = {}): Promise<RunnerScriptExecutionResult | undefined>
  {
    const request = this._buildRequest(outputs, ['error']);
    if (options.asWritten) { delete request.locale; }
    return this._runAside(() => runScript(request));
  }

  /** A run of its own, one after the other with the editor's runs: after the one going on,
   *  and a run asked for meanwhile follows it */
  private async _runAside<T>(work: () => Promise<T>): Promise<T>
  {
    await this._afterRunning();
    const frame = work();
    this._running = frame.then(() => undefined);
    try
    {
      return await frame;
    }
    finally
    {
      this._running = null;
      if (this._rerun)
      {
        this._rerun = false;
        void this.execute();
      }
    }
  }

  /** Once no run is under way: the one running now, and one that started after it. */
  private async _afterRunning(): Promise<void>
  {
    const running = this._running;
    if (!running) return;
    await running.catch(() => undefined);
    return this._afterRunning();
  }
  private _rerun = false;
  private _runCount = 0; // lets a tool's own run see that a full run started after it

  /** The outputs the open tools show (metrics, documents), each once. Documents are those
   *  of the picked pipeline */
  private _toolOutputs(): string[]
  {
    return [...new Set(this._activeTools.flatMap(t => this._outputsOf(t)))];
  }

  /** The outputs of a tool, documents those of the picked pipeline */
  private _outputsOf(tool: ToolDef): string[]
  {
    return (tool.outputs ?? []).flatMap(path => path.startsWith('default/docs/') ? this._docPaths(path) : [path]);
  }

  /** A document output of a tool ('default/docs/*' + '/svg'). For the model only the document on
   *  screen: each document runs its own pipeline. Its name is known from the last run, which
   *  lists the documents without making them; before a first run there is none to make
   *  (see _fillToolOutputs()). A pipeline picked next to Run makes all of its documents. */
  private _docPaths(path: string): string[]
  {
    if (activePipeline.get() !== 'default') return [forActivePipeline(path)];
    const name = docToShow(executionResult.get()?.meta?.docs ?? []);
    return name ? [path.replace('/*/', `/${name}/`)] : [];
  }

  /** Make the documents of the open tools the result on screen lacks: the one just picked,
   *  or after a run that did not know the names yet */
  private async _fillToolOutputs()
  {
    const result = executionResult.get();
    if (!result || result.status === 'error') return;
    const made = new Set((result.outputs ?? []).map(o => o.path.requestedPath));
    const missing = this._toolOutputs().filter(path => path.startsWith('default/docs/') && !path.includes('*') && !made.has(path));
    if (missing.length) await this._executeToolOutputs(missing);
  }

  private async _executeOnce(): Promise<RunnerScriptExecutionResult | undefined>
  {
    this._runCount++;
    // The model always (the thumbnail is of the model), and the output of the picked pipeline
    const pipeline = activePipeline.get();
    const pipelineModel = (pipeline === 'default') ? [] : [pipelineModelPath(pipeline)];
    // the tables of the model, and of the picked pipeline: the Data tool shows both
    const tables = (pipeline === 'default') ? ['default/tables/*/json'] : ['default/tables/*/json', `${pipeline}/tables/*/json`];
    // with the script's animations while the Animation tool is open (see pipelineModelPath)
    const modelPath = pipelineModelPath('default');
    const fileId = editorScript.get()?.fileId;
    const result = await runScript(
      this._buildRequest([modelPath, ...pipelineModel, ...tables, ...this._toolOutputs()])
    );

    // Another script was opened while this one ran: its result is of the script left behind,
    // not to be shown (nor taken as the new one's thumbnail). Run the script now open instead.
    if (editorScript.get()?.fileId !== fileId)
    {
      this._rerun = true;
      return undefined;
    }

    if (result)
    {
      setExecutionResult(result);
      // Have the model's picture taken for the browser page, later and in the background:
      // the service debounces, renders from this run's GLB off screen, and skips scripts
      // that are not ours. Visibility comes from the reconciled scenegraph, so the picture
      // shows what the viewer shows — including what was hidden from the scene tree.
      const active = editorScript.get();
      const glb = getOutput(result, modelPath);
      if (result.status !== 'error' && active && glb instanceof ArrayBuffer) scheduleWorkingThumbnail(active, glb, scenegraph.get());
      return result;
    }
    else if (!this._stopped)
    {
      console.error(`Execute failed without result. This should not happen!`);
    }
  }

  /** Fill a tool opened after the last run: a lean run for just its outputs, merged into the
   *  current result, so the model is not exported again for it. Every later run requests
   *  the tool's outputs itself (see _toolOutputs()). */
  private async _executeToolOutputs(outputs: string[])
  {
    // A run going on now started without this tool; one more run brings its outputs
    if (this._running)
    {
      this._rerun = true;
      return;
    }

    const runCount = this._runCount;
    const extraResult = await this._showRunning(runScript(
      this._buildRequest(outputs, ['error'])
    ));

    // A full run started meanwhile and carries these outputs itself: this result is older
    if (!extraResult || runCount !== this._runCount)
    {
      return;
    }

    const current = executionResult.get();
    if (!current)
    {
      setExecutionResult(extraResult);
      return;
    }

    // Replace what the current result has under the same paths, never add a second copy
    const replaced = new Set((extraResult.outputs ?? []).map(o => o.path.requestedPath));
    setExecutionResult({
      ...current,
      status: extraResult.status === 'error' ? 'error' : current.status,
      errors: extraResult.status === 'error'
        ? (extraResult.errors ?? current.errors)
        : current.errors,
      warnings: [...(current.warnings ?? []), ...(extraResult.warnings ?? [])],
      messages: [...(current.messages ?? []), ...(extraResult.messages ?? [])],
      outputs: [
        ...(current.outputs ?? []).filter(o => !replaced.has(o.path.requestedPath)),
        ...(extraResult.outputs ?? []),
      ],
    });
  }


  /** Show a short informational popup at the top of the editor; it hides itself after a while. */
  private _openKeys = () =>
  {
    this._showKeys = true;
  };

  /** A save the server refused (see scripts-sync): load its version, or save this one on top
   *  as a new version (the other stays in the history). */
  /** The conflict dialog closes only once the conflict is resolved: not on Escape or a click
   *  outside. A closed `open` also comes through here (wa-dialog asks with wa-hide before it
   *  closes), so the hide is only stopped while there still is a conflict. */
  private _handleConflictHide = (e: Event) =>
  {
    if (saveConflict.get() !== null) e.preventDefault();
  };

  private async _handleConflict(choice: 'theirs' | 'mine')
  {
    const outcome = await resolveConflict(choice);
    const notices: Record<ConflictOutcome, string> = {
      unreachable: 'Could not reach the server. Try again in a moment.',
      loaded:      'Loaded the saved version.',
      saved:       'Saved your version as the latest; the other one is in the history (Versions).',
      copied:      'This script is not in your account, so it is saved as a new script of yours.',
      local:       'This script is not in your account, so there is no saved version: it stays in this browser only.',
    };
    if (outcome === 'loaded') this._handleExecute();
    this._showNotice(notices[outcome]);
  }

  private _showNotice(text: string, durationMs = 6000)
  {
    this._notice = text;
    clearTimeout(this._noticeTimer);
    this._noticeTimer = setTimeout(() => (this._notice = ''), durationMs);
  }

  private _handleMenuAction(e: CustomEvent<string>)
  {
    const value = e.detail;

    if (value === 'new')
    {
      // Call directly: Vaadin Router skips re-resolving when the path is
      // unchanged (same /editor route), so a Router.go('/editor?new') won't
      // reliably re-trigger willUpdate. The URL-based ?new entry point still
      // works on first mount via _consumeNewQueryParam.
      createNewScript();
      return;
    }

    if (value === 'open-script')
    {
      this._showScriptManager = true;
      return;
    }

    if (value === 'save')
    {
      // Nothing to do: scripts save themselves. Tell the user so they don't wonder.
      this._showNotice('Saving is automatic in Archiyou: either to the server, or in your browser when you are offline.');
      return;
    }

    if (value === 'delete-script')
    {
      // A foreign (read-only) script isn't in our collection — nothing to delete.
      if (!editorScript.get() || isReadOnly.get()) return;
      this._showDeleteConfirm = true;
      return;
    }

    if (value === 'import-data')
    {
      this._showScriptImporter = true;
      return;
    }

    if (value === 'share')
    {
      this._showShareMenu = true;
      return;
    }

    if (value === 'publish')
    {
      this._editConfigurator = null;   // fresh publish (not edit mode)
      this._showPublishMenu = true;
      return;
    }

    if (value === 'manage-configurators')
    {
      this._showManageConfigurators = true;
      return;
    }

    if (value === 'modules')
    {
      this._showModules = true;
      return;
    }

    if (value === 'keys')
    {
      this._showKeys = true;
      return;
    }

    if (value === 'add-to-project')
    {
      this._showAddToProject = true;
      return;
    }

    if (value === 'help')
    {
      this._openTool('help');
      return;
    }

    if (value === 'export-script-data')
    {
      this._exportScriptDataAsJs();
      return;
    }

    if (value.startsWith('export-') && value !== 'export-script-data')
    {
      void this._exportModel(value.replace('export-', '') as ExportModelFormat);
      return;
    }

    this.dispatchEvent(new CustomEvent('editor-action', {
      detail: value,
      bubbles: true,
      composed: true,
    }));
  }


  private async _handleScriptManagerOpen(e: CustomEvent<string>)
  {
    if (this._openingScript) return;
    // The server may have a newer version than this browser: on a slow connection that takes
    // a while, so the Open button spins meanwhile. Cancel abandons the open.
    this._openingScript = true;
    try
    {
      await refreshFromServer(e.detail);
    }
    catch (err)
    {
      console.warn('Editor: could not check the server for a newer version, opening the copy in this browser', err);
    }
    finally
    {
      this._openingScript = false;
    }
    if (!this._showScriptManager) return;   // cancelled meanwhile
    openScript(e.detail);
    this._showScriptManager = false;
    triggerResetCamera();
    // Run the freshly-opened script so the viewer/params reflect it immediately.
    this._handleExecute();
  }

  private _handleScriptManagerOpenShared(e: CustomEvent<ScriptData>)
  {
    openSharedScript(e.detail as unknown as Record<string, any>);
    this._showScriptManager = false;
    triggerResetCamera();
    // Run the opened (read-only) shared script so the viewer reflects it.
    this._handleExecute();
  }

  private _handleScriptManagerCancel()
  {
    this._showScriptManager = false;
  }

  private _handleShareDone()
  {
    this._showShareMenu = false;
  }

  private _handleShareCancel()
  {
    this._showShareMenu = false;
  }

  private _handlePublishDone()
  {
    this._showPublishMenu = false;
    this._editConfigurator = null;
  }

  private _handlePublishCancel()
  {
    this._showPublishMenu = false;
    this._editConfigurator = null;
  }

  private _handleManageConfiguratorsCancel()
  {
    this._showManageConfigurators = false;
  }

  /** Edit a published configurator: load its script as the active (editable)
   *  script, then open the publish menu (which re-runs its precheck + prefill). */
  private _handleManageConfiguratorsEdit(e: CustomEvent<ScriptData>)
  {
    const data = e.detail;
    // Load the exact published version so the editor reflects what's being edited
    // (author == me ⇒ editable). The publish menu itself operates on `editData`.
    openSharedScript(data as unknown as Record<string, any>);
    this._editConfigurator = data;          // → publish menu opens in edit mode
    this._showManageConfigurators = false;
    this._showPublishMenu = true;
    triggerResetCamera();
    this._handleExecute();
  }

  /** A read-only script was forked into an editable copy — re-run it. */
  private _handleScriptForked()
  {
    triggerResetCamera();
    this._handleExecute();
  }

  private _handleScriptImporterCancel()
  {
    this._showScriptImporter = false;
  }

  private _exportScriptDataAsJs()
  {
    const script = editorScript.get();
    if (!script) return;

    this._downloadFile(script.toScriptJs(), 'js', 'text/javascript');
  }

  /** Download filename for exports: <scriptname>_<version>.<ext>.
   *  Unpublished/working scripts have no version yet — those fall back to 0.0.0. */
  private _exportFilename(ext: string, suffix = ''): string
  {
    const script = editorScript.get();
    const clean = (s: string) => s.replace(/[\\/:*?"<>|\s]+/g, '-');
    const name = clean(script?.name ?? 'model');
    const version = script?.version ?? '0.0.0';
    return `${name}_${version}${suffix ? `_${clean(suffix)}` : ''}.${ext}`;
  }

  private _downloadFile(data: string|Uint8Array|ArrayBuffer, ext: string, mimeType: string, suffix = '')
  {
    const blob = new Blob([data as BlobPart], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = this._exportFilename(ext, suffix);
    anchor.click();
    URL.revokeObjectURL(url);
  }

  /** Main menu ▸ Export to… — run a lean export-only request for the given model format
   *  and download the result as <scriptname>_<version>.<ext>: of the model, or of the
   *  pipeline picked next to the Run button (<scriptname>_<version>_<pipeline>.<ext>).
   *  DXF gets `?annotations=true` so Modeler.toDXF() bakes in the dimension lines. */
  private async _exportModel(format: ExportModelFormat)
  {
    const EXPORT_FORMATS: Record<string, { path: string, mimeType: string, emptyMsg: string, ext?: string }> = {
      glb: { path: 'default/model/glb', mimeType: 'model/gltf-binary', emptyMsg: 'the model produced no geometry.' },
      stl: { path: 'default/model/stl', mimeType: 'model/stl', emptyMsg: 'the model produced no 3D geometry.' },
      amf: { path: 'default/model/amf', mimeType: 'application/x-amf', emptyMsg: 'the model produced no 3D geometry.' },
      dae: { path: 'default/model/dae', mimeType: 'model/vnd.collada+xml', emptyMsg: 'the model produced no geometry.' },
      svg: { path: 'default/model/svg', mimeType: 'image/svg+xml', emptyMsg: 'the model produced no 2D geometry.' },
      dxf: { path: 'default/model/dxf?annotations=true', mimeType: 'application/dxf', emptyMsg: 'the model produced no 2D geometry.' },
      // FreeCAD's file dialogs filter on the exact-case extension
      fcstd: { path: 'default/model/fcstd', mimeType: 'application/x-extension-fcstd', emptyMsg: 'the model produced no geometry.', ext: 'FCStd' },
      ifc: { path: 'default/model/ifc', mimeType: 'application/x-step', emptyMsg: 'the model produced no building elements.' },
      scad: { path: 'default/model/scad', mimeType: 'application/x-openscad', emptyMsg: 'the model produced no geometry.' },
      // BTLx is XML without a registered mime type
      btlx: { path: 'default/model/btlx', mimeType: 'application/xml', emptyMsg: 'the model produced no timber parts.' },
    };

    const { path: modelPath, mimeType, emptyMsg, ext } = EXPORT_FORMATS[format];
    // the model's GLB with the animations the script declares: none declared, none baked
    const requestPath = (format === 'glb' && activePipeline.get() === 'default')
      ? 'default/model/glb?animations=declared'
      : forActivePipeline(modelPath);
    const pipeline = activePipeline.get();

    const result = await runScript(
      this._buildRequest([requestPath], ['error'])
    );

    const output = result?.outputs
      ?.find(o => o.path.requestedPath === requestPath)
      ?.output as string|Uint8Array|ArrayBuffer|undefined;

    const size = (typeof output === 'string')
      ? output.length
      : ((output as Uint8Array)?.byteLength ?? 0);

    if (!output || size === 0)
    {
      console.error(`${format.toUpperCase()} export produced no output`, result);
      window.alert(`${format.toUpperCase()} export failed — ${(pipeline === 'default') ? emptyMsg : `pipeline '${pipeline}' has no output in this format.`}`);
      return;
    }

    this._downloadFile(output, ext ?? format, mimeType, (pipeline === 'default') ? '' : pipeline);
  }

  private _handleScriptImporterImport(e: CustomEvent<ScriptData>)
  {
    const imported = importScriptFromData(e.detail as unknown as Record<string, any>);
    if (!imported) return;
    this._showScriptImporter = false;
  }

  private _handleScriptDelete(e: CustomEvent<string>)
  {
    deleteScriptById(e.detail);
  }

  /** Main menu ▸ Delete script — confirmed. Deleting the active script makes
   *  the collection's last entry (or a fresh script) active, so the editor
   *  never ends up without one. */
  private _handleDeleteConfirm()
  {
    const script = editorScript.get();
    this._showDeleteConfirm = false;
    if (!script || isReadOnly.get()) return;
    deleteScriptById(script.fileId);
  }

  /** What "Add to project" adds: the script as it is now, with the values set in the
   *  parameter menu and the units it is looked at in. */
  private _buildConfiguration = (): ConfigurationInput | null =>
  {
    const script = editorScript.get()?.toData();
    if (!script) return null;
    return {
      script,
      values: currentValues(script),
      unitSystem: scriptUnitSystemOverride.get() ?? script.units ?? null,
    };
  };

  private _handleDeleteCancel()
  {
    this._showDeleteConfirm = false;
  }

  /** Only the dialog's own hide closes the confirmation — nested Web Awesome
   *  overlays re-emit `wa-after-hide` as a composed, bubbling event. */
  private _handleDeleteDialogAfterHide(e: Event)
  {
    if (e.target !== e.currentTarget) return;
    this._showDeleteConfirm = false;
  }

  private _handleMenuSelect(e: CustomEvent<'info' | 'code' | 'history' | 'files' | 'templates' | 'help' | 'settings' | null>)
  {
    this._activeSection = e.detail;
    this.dispatchEvent(new CustomEvent('editor-section', {
      detail: e.detail,
      bubbles: true,
      composed: true,
    }));
  }


  /** While help is open, code, viewer and help share the width in thirds: help opens at a
   *  third of the screen, wide enough for a tutorial or the reference, next to a still
   *  usable viewer. As a tool's own width it got a third of the viewer's half only. */
  private get _wideHelp(): boolean
  {
    return this._activeTools.some(t => t.id === 'help');
  }

  private _handleToolToggle(e: CustomEvent<string>)
  {
    const id = e.detail;
    const tool = this.TOOLS.find(t => t.id === id);
    if (!tool) return;

    const isActive = this._activeTools.some(t => t.id === id);

    if (isActive)
    {
      this._closeTool(id);
    }
    else
    {
      this._openTool(id);
    }
  }

  /** Open a tool panel if it is not open yet. */
  private _openTool(id: string)
  {
    const tool = this.TOOLS.find(t => t.id === id);
    if (!tool || this._activeTools.some(t => t.id === id)) return;

    void tool.load?.();
    const base = tool.exclusive ? [] : this._activeTools.filter(t => !t.exclusive);
    // Help always stacks on top, so a tutorial stays in view beside the tool it explains
    this._activeTools = [...base, tool].sort((a, b) => Number(b.id === 'help') - Number(a.id === 'help'));
    // If the newly active tool declares outputs and we already have a result,
    // run a lean extra execute immediately to populate its data.
    const outputs = this._outputsOf(tool);
    if (outputs.length && executionResult.get())
    {
      this._executeToolOutputs(outputs);
    }
  }

  private _handleToolClose(e: CustomEvent<string>)
  {
    this._closeTool(e.detail);
  }

  private _closeTool(id: string)
  {
    this._activeTools = this._activeTools.filter(t => t.id !== id);
  }

  /** Run (execute() shows it as going on). During a run it asks for one more after it. */
  private async _handleExecute()
  {
    try
    {
      await this.execute();
    }
    catch (err)
    {
      console.error('Execute error:', err);
    }
  }
  

  //// CSS STYLES ////

  static override styles = css`
    :host {
      display: flex;
      flex: 1;
      min-height: 0;
      overflow: hidden;
    }

    /* Between the two rails; positioning context for the compact tools sheet. */
    .work {
      position: relative;
      flex: 1;
      min-width: 0;
      min-height: 0;
      display: flex;
    }

    wa-split-panel {
      flex: 1;
      min-width: 0;
      min-height: 0;
      --divider-width: var(--size-divider);
    }

    /* Outer horizontal split: keep both panels at least 300px wide.
       --min applies to the start (left) panel; --max prevents it from
       pushing the end panel below 300px either. */
    wa-split-panel:not(.left-split):not(.viewer-tools-split) {
      --min: 300px;
      --max: calc(100% - 300px);
    }

    editor-main-menu { flex-shrink: 0; }
    editor-toolbar    { flex-shrink: 0; }

    /* ── Compact (phones): main menu bar / viewer over params + code / tools bar ── */
    :host([compact]) {
      flex-direction: column;
    }

    :host([compact]) wa-split-panel:not(.left-split):not(.viewer-tools-split) {
      --min: 120px;
      --max: calc(100% - 120px);
    }

    /* Too little height to share: the pane scrolls and the code keeps a usable size. */
    :host([compact]) .left-panel {
      overflow-y: auto;
    }

    :host([compact]) .left-panel editor-code-box {
      flex: 0 0 auto;
      min-height: 280px;
    }

    .tools-sheet {
      --sheet-top-gap: 0px;
    }

    .tools-sheet-title {
      display: block;
      padding: var(--space-lg) var(--space-lg) var(--space-sm);
      font-size: var(--text-sm);
      font-weight: 600;
      color: var(--color-text);
    }

    .tools-sheet editor-tool-panels {
      height: 100%;
    }

    /* Main menu ▸ Delete script confirmation */
    .delete-dialog {
      --width: 28rem;
    }

    /* A save refused because the server has a newer version */
    .conflict-dialog {
      --width: 30rem;
    }

    .delete-message {
      margin: 0;
      font-size: var(--text-sm);
      color: var(--color-text);
      line-height: 1.5;
    }

    /* Deep-link failure notice (/editor/{name} could not be opened) — a
       floating popup, deliberately taken out of the editor's row-flex layout
       (position: fixed) so it can never get squeezed into a sidebar-width
       column by the surrounding flex children. */
    .link-error {
      position: fixed;
      top: 16px;
      left: 50%;
      transform: translateX(-50%);
      z-index: 1000;
      display: flex;
      align-items: flex-start;
      gap: 8px;
      width: max-content;
      max-width: min(480px, calc(100vw - 32px));
      padding: 10px 12px;
      background: var(--color-bg, #fff);
      border: 1px solid color-mix(in srgb, var(--color-alert, #ef4444) 35%, transparent);
      border-radius: var(--radius-md, 8px);
      box-shadow: 0 4px 20px rgba(0, 0, 0, 0.2);
      color: var(--color-text);
      font-family: var(--font-sans);
      font-size: var(--text-sm);
    }
    .link-error wa-icon { color: var(--color-alert, #ef4444); flex-shrink: 0; margin-top: 2px; }
    .link-error-text { flex: 1; min-width: 0; }
    .link-error.notice { border-color: color-mix(in srgb, var(--color-primary, #103eaa) 35%, transparent); }
    .link-error.notice wa-icon { color: var(--color-primary, #103eaa); }
    .link-error-close {
      display: flex; align-items: center; justify-content: center;
      width: 22px; height: 22px;
      flex-shrink: 0;
      border: none; background: transparent; cursor: pointer;
      color: var(--color-text-muted, #666);
      border-radius: var(--radius-sm, 4px);
    }
    .link-error-close:hover { background: color-mix(in srgb, var(--color-border) 40%, transparent); }

    .viewer-tools-split {
      width: 100%;
      height: 100%;
      --divider-width: var(--size-divider);
    }

    /* An open tool keeps at least a quarter of the screen, when opened at its own width
       and when dragged: --max caps the viewer (the start panel), divider included */
    .viewer-tools-split.has-tools {
      --max: calc(100% - 25vw - var(--divider-width));
    }

    editor-tool-panels {
      width: 100%;
      height: 100%;
      min-width: 0;
      border-left: 1px solid var(--color-border);
    }

    .left-panel {
      display: flex;
      flex-direction: column;
      width: 100%;
      height: 100%;
      min-height: 0;
      overflow: hidden;
    }

    .left-panel editor-code-box {
      flex: 1;
      min-height: 0;
    }

    /* Minimized code editor: its header at the bottom of the panel, also when the params
       are collapsed too (the param menu fills the height otherwise) */
    .left-panel editor-code-box[collapsed],
    :host([compact]) .left-panel editor-code-box[collapsed] {
      flex: 0 0 auto;
      min-height: 0;
      margin-top: auto;
    }


    wa-split-panel::part(divider) {
      background-color: var(--color-divider);
    }

    wa-icon.split-grip,
    wa-icon.split-grip-h {
      color: var(--color-gray-dark);
      opacity: 0.3;
    }

    model-viewer {
      width: 100%;
      height: 100%;
    }

  `;
}

declare global
{
  interface HTMLElementTagNameMap
  {
    'page-editor': PageEditor;
  }
}
