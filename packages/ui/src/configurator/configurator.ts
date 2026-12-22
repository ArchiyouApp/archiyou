import { LitElement, html, css, nothing, unsafeCSS } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { SignalWatcher } from '@lit-labs/signals';
import { localized, msg, str } from '@lit/localize';

import { createExecutionFailureResult, getServerExecutionTarget, runScript, RunTimedOut, warmupWorker } from '@archiyou/editor/src/services/execution-service';
import { currentParams, listenToHost, metricValues, postToHost, HOST_COMMANDS, type HostCommand } from '@archiyou/editor/src/services/host-events';
import { scriptRef, sendSignal } from '@archiyou/editor/src/services/signals';
import { editorScript } from '@archiyou/editor/src/state/core';
import { setExecutionResult, setExecuting, executionResult, bakeAnimations, pipelineModelPath } from '@archiyou/editor/src/state/workspace';
import { configuratorUnitSystemPick } from '@archiyou/editor/src/state/workspace';
import { buildConfiguratorRequest, configuratorValueFor, setConfiguratorValue } from '@archiyou/editor/src/state/configurator';
import { registerViewerParamStore, sendAnimationCommand, type AnimationLoopMode } from '@archiyou/editor/src/state/viewer';
import { applyConfiguratorGeometry, applyConfiguratorQuery, configurationQuery, syncConfiguratorParamsToUrl } from '@archiyou/editor/src/state/configurator-url';
import { configuratorDisplay } from '@archiyou/editor/src/state/configurator-display';
import type { ViewerMenuPlacement } from '@archiyou/editor/src/state/configurator-display';
import { isPresetKind } from '@archiyou/core/src/animator/standard';
import { refreshPreviewTranslations, clearPreviewTranslations, configuratorLocale, previewTranslationsVersion } from '@archiyou/editor/src/state/locale';
import { setChromeLocale } from '@archiyou/editor/src/i18n/locale-config';
import { applyInterfaceLocale } from '@archiyou/editor/src/state/settings';
import type { RunnerScriptExecutionRequest, RunnerScriptExecutionResult } from '@archiyou/core/src/runner/types';
import { BREAKPOINT_COMPACT } from '@archiyou/editor/src/styles/design-tokens';

import '@awesome.me/webawesome/dist/components/callout/callout.js';
import '@awesome.me/webawesome/dist/components/button/button.js';
import '@awesome.me/webawesome/dist/components/icon/icon.js';

import '../bottom-sheet.js';

import '../viewer/model-viewer.js';
import './configurator-header.js';
import './configurator-controls.js';
import './configurator-metric-bar.js';
import './configurator-attribution.js';
import './configurator-viewer-actions.js';

/** How long a visitor waits for a model made in their browser before being told it failed
 *  (see RunScriptOptions.timeoutMs): the run holds up the worker it is made in. */
const RUN_TIMEOUT_MS = 10_000;
/** And for one made on the server, where a detailed model takes its time: as long as the
 *  server itself gives it (SERVER_EXECUTION_TIMEOUT_MS). */
const SERVER_RUN_TIMEOUT_MS = 60_000;

@localized()
@customElement('page-configurator')
export class PageConfigurator extends SignalWatcher(LitElement)
{
  // ── 1. Render ──
  override render()
  {
    // Track the end-user's pick so a switch triggers a re-run (dims/docs are formatted at
    // execution time). The pick, not the display system: that also moves when a run
    // reports the model's units().
    // The language too: make's tables and the documents are made in it.
    this._pendingUnitSystem = `${configuratorUnitSystemPick.get() ?? ''}/${configuratorLocale.get() ?? ''}/${previewTranslationsVersion.get()}`;
    // The buttons and labels follow the language picker, like the content does.
    this._pendingLocale = configuratorLocale.get();
    // What the link asked to show (state/configurator-display); the defaults in the preview.
    const display = configuratorDisplay.get();
    return html`
      <!-- One DOM for both layouts, so the viewer is never re-created: on wide
           screens the sheet is docked as the sidebar, on compact ones it slides
           up over the full-screen viewer. -->
      <div class="stage">
        <bottom-sheet class="sidebar" detents="peek half full" ?docked=${!this._compact}>
          <!-- Without the title block (ui.header=0) a phone still needs something to grab. -->
          ${display.header
            ? html`<configurator-header slot="header"></configurator-header>`
            : this._compact ? html`<div slot="header" class="sheet-title">${msg('Parameters')}</div>` : nothing}
          <configurator-controls
            ?unit-in-header=${display.header}
            @configurator-params-changed=${this._handleParamsChanged}
          ></configurator-controls>
        </bottom-sheet>

        <div class="viewer-pane">
          <model-viewer
            presentation
            .initialStyle=${display.style}
            .styles=${display.styles}
            ?initialOrtho=${display.ortho}
            .initialGrid=${display.grid}
            menu-placement=${this._menuPlacement(display.menu)}
          ></model-viewer>
          <configurator-viewer-actions
            class="viewer-actions"
            ?preview=${this.preview}
            ?embedded=${this.embedded}
          ></configurator-viewer-actions>
          <configurator-attribution class="viewer-attribution"></configurator-attribution>
          ${this._renderError()}
        </div>
      </div>

      <configurator-metric-bar ?preview=${this.preview} ?without-metrics=${!display.metrics}></configurator-metric-bar>
    `;
  }

  // ── 2. State & Properties ──

  /** True when rendered inside the editor's Configurator Preview dialog: the
   *  viewer offers "Publish as configurator" instead of the embed/view-source
   *  actions a published configurator gets. */
  @property({ type: Boolean, reflect: true }) preview = false;

  /** True when a published configurator is shown inside another site's page
   *  (`?embed=1`): the viewer leaves out its "View source" and "Embed" actions. */
  @property({ type: Boolean, reflect: true }) embedded = false;

  /** Below BREAKPOINT_COMPACT: parameters in a bottom sheet instead of a sidebar.
   *  The styles follow the same breakpoint with a container query. */
  @state() private _compact = false;

  @state() private _executing = false;
  /** Why the last run gave no model, shown over the viewer until a run succeeds. */
  @state() private _error: { timedOutMs: number | null, detail: string } | null = null;
  private _runAgain = false;
  private _resizeObserver: ResizeObserver | null = null;
  private _paramExecTimeout: number | null = null;
  private _pendingUnitSystem: string | null = null;
  private _lastUnitSystem: string | null = null;
  private _pendingLocale: string | null = null;
  private _lastLocale: string | null = null;
  private _unregisterParamStore: (() => void) | null = null;

  // What the visitor changed since the last run, and whether the page around an embedded
  // configurator was told that the first model is shown (services/host-events).
  private _changedParams = new Set<string>();
  private _appliedPreset: string | null = null;
  private _readyReported = false;
  // Whether those changes came from commands of that page only, not from the visitor.
  private _changedByHost = false;
  private _changedByVisitor = false;
  private _stopListening: (() => void) | null = null;

  // ── 3. Lifecycle ──
  override connectedCallback()
  {
    super.connectedCallback();
    // The host's own width, not the window's: the configurator also runs inside
    // the editor's preview dialog and in third-party iframes.
    this._resizeObserver = new ResizeObserver(([entry]) =>
    {
      const rootFontSize = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      this._compact = entry.contentRect.width < parseFloat(BREAKPOINT_COMPACT) * rootFontSize;
    });
    this._resizeObserver.observe(this);
    // Handle drags and dimension edits in the viewer are param edits like the menu's:
    // they go into this configurator's values and its run, not the editor's script.
    this._unregisterParamStore = registerViewerParamStore({
      value: p => configuratorValueFor(p),
      set:   values =>
      {
        Object.entries(values).forEach(([name, value]) =>
        {
          setConfiguratorValue(name, value);
          this._changedParams.add(name);
        });
        this._handleParamsChanged();
      },
    });
    // Buttons on the page around an embedded configurator change the model (services/host-events).
    if (!this.preview) this._stopListening = listenToHost(command => this._handleHostCommand(command));
    // ui.animation=flyin: baked into the first model (and played from firstUpdated)
    const display = configuratorDisplay.get();
    if (!this.preview && display.animation) this._bake(display.animation);
    warmupWorker()
      .then(() => this._execute())
      .catch(err =>
      {
        console.error('Configurator: worker init failed:', err);
        setExecutionResult(createExecutionFailureResult(this._buildRequest(), err));
      });
  }

  override firstUpdated()
  {
    // In the editor the script is the working copy, which carries no translations: show
    // the published version's, fetched now so the latest set is the one previewed.
    if (this.preview) void refreshPreviewTranslations();

    // ...and played as soon as the model is shown: sent now that the viewer is there, which
    // takes the commands sent after it was made
    const display = configuratorDisplay.get();
    if (!this.preview && display.animation) this._animate(display.animation, display.loop);
  }

  override updated()
  {
    if (this._pendingLocale !== this._lastLocale)
    {
      this._lastLocale = this._pendingLocale;
      if (this._pendingLocale) void setChromeLocale(this._pendingLocale);
    }

    // Local unit-system flip → re-run so dimension/doc text reformats.
    if (this._lastUnitSystem !== null && this._pendingUnitSystem !== this._lastUnitSystem)
    {
      this._lastUnitSystem = this._pendingUnitSystem;
      this._execute();
    }
    else
    {
      this._lastUnitSystem = this._pendingUnitSystem;
    }
  }

  override disconnectedCallback()
  {
    super.disconnectedCallback();
    this._resizeObserver?.disconnect();
    this._unregisterParamStore?.();
    this._unregisterParamStore = null;
    this._stopListening?.();
    this._stopListening = null;
    // what it baked was for this configurator; the preview's belongs to the editor
    if (!this.preview) bakeAnimations.set(null);
    if (this._paramExecTimeout !== null) clearTimeout(this._paramExecTimeout);
    if (this.preview) clearPreviewTranslations();
    // The editor around the preview, and any page after this one, in the language of the
    // settings (English when none is set).
    this._lastLocale = null;
    void applyInterfaceLocale();
  }

  // ── 4. Behaviour & Methods ──

  private _handleParamsChanged(e?: Event)
  {
    // A param control says which param it changed, a preset its name.
    const detail = (e as CustomEvent<{ name?: string, preset?: string }> | undefined)?.detail;
    if (detail?.name) this._changedParams.add(detail.name);
    if (detail?.preset) this._appliedPreset = detail.preset;
    this._changedByVisitor = true;
    this._scheduleRun();
  }

  /** The page around the configurator asked for a preset or param values: applied like the
   *  link it would otherwise have to reload with. */
  private _handleHostCommand(command: HostCommand)
  {
    if (command.type === 'animate')
    {
      // one the script declares, or a standard one: nothing else can be made
      const declared = (((executionResult.get()?.state as any)?.animations ?? []) as Array<{ name: string }>).map(a => a.name);
      if (command.name && !declared.includes(command.name) && !isPresetKind(command.name)) return;
      this._animate(command.name, command.loop ?? null);
      return;
    }
    if (command.type === 'geometry')
    {
      const name = applyConfiguratorGeometry(command.name, command.value);
      if (!name) return;
      this._changedParams.add(name);
      this._changedByHost = true;
      this._scheduleRun();
      return;
    }
    const { preset, changed } = applyConfiguratorQuery(command.query);
    if (!preset && changed.length === 0) return;
    changed.forEach(name => this._changedParams.add(name));
    if (preset) this._appliedPreset = preset;
    this._changedByHost = true;
    this._scheduleRun();
  }

  /** Play an animation of the model (through its own camera, when it has one), or with null
   *  stop it. One the model does not carry yet is baked first, by a run of its own: the
   *  configurator bakes only what its link or page asks for, so a visitor who never sees an
   *  animation waits for none. The viewer plays it once the model with it is shown. */
  private _animate(name: string | null, loop: AnimationLoopMode | null)
  {
    if (!name)
    {
      sendAnimationCommand({ action: 'stop' });
      return;
    }
    if (this._bake(name)) this._execute();
    sendAnimationCommand({ action: 'play', name, follow: true, ...(loop ? { loop } : {}) });
  }

  /** Bake this animation into the model from the next run on. False when it already is. */
  private _bake(name: string): boolean
  {
    const baked = bakeAnimations.get()?.split(',') ?? [];
    if (baked.includes(name)) return false;
    bakeAnimations.set([...baked, name].join(','));
    return true;
  }

  private _scheduleRun()
  {
    // Keep the address bar on the model being shown, so the link a visitor copies is
    // this configuration. Not in the preview: there the address bar is the editor's.
    if (!this.preview) syncConfiguratorParamsToUrl();

    if (this._paramExecTimeout !== null) clearTimeout(this._paramExecTimeout);
    this._paramExecTimeout = window.setTimeout(() =>
    {
      this._paramExecTimeout = null;
      this._execute();
    }, 300);
  }

  private async _execute()
  {
    // A change made while a run is under way gets a run of its own once that one is done.
    if (this._executing)
    {
      this._runAgain = true;
      return;
    }
    this._runAgain = false;
    this._executing = true;
    setExecuting(true);
    const changes = this._takeChanges();

    try
    {
      const result = await runScript(this._buildRequest(), { timeoutMs: RUN_TIMEOUT_MS, serverTimeoutMs: SERVER_RUN_TIMEOUT_MS });
      if (result)
      {
        this._error = result.status === 'success' ? null : this._errorOf(result);
        setExecutionResult(result);
        this._reportToHost(result, changes);
      }
    }
    catch (err)
    {
      console.error('Configurator: execution failed:', err);
      const failure = createExecutionFailureResult(this._buildRequest(), err);
      this._error = this._errorOf(failure);
      setExecutionResult(failure);
      this._reportToHost(failure, changes);
    }
    finally
    {
      this._executing = false;
      setExecuting(false);
      if (this._runAgain) this._execute();
    }
  }

  /** What went wrong, and when it took too long: which limit that was. */
  private _errorOf(result: RunnerScriptExecutionResult): { timedOutMs: number | null, detail: string }
  {
    const detail = result.errors?.[0]?.message ?? '';
    const timedOutMs = [RUN_TIMEOUT_MS, SERVER_RUN_TIMEOUT_MS].find(ms => detail === new RunTimedOut(ms).message) ?? null;
    return { timedOutMs, detail };
  }

  /** The default bottom menu stands upright on the right instead: in the middle of the
   *  right edge on a desktop, in the top-right corner on a phone. It leaves the bottom of
   *  the model free, and on a phone it is not right above the sheet, under the thumb. A
   *  placement the link asked for other than the default is kept. */
  private _menuPlacement(placement: ViewerMenuPlacement): ViewerMenuPlacement
  {
    return placement === 'bottom' ? 'right' : placement;
  }

  /** Over the viewer: the visitor sees why nothing changed, and can try again (a run can
   *  time out on a busy server and go through the next time). The script's own message
   *  is the small print; the headline is for someone who did not write it. */
  private _renderError()
  {
    if (!this._error || this._executing) return nothing;
    const { timedOutMs, detail } = this._error;
    return html`
      <wa-callout class="run-error" variant="danger" size="small">
        <wa-icon slot="icon" library="lucide" name=${timedOutMs ? 'timer-off' : 'triangle-alert'}></wa-icon>
        <div class="run-error-text">
          <strong>${timedOutMs
            ? msg(str`The model took longer than ${timedOutMs / 1000} seconds to make.`)
            : msg('The model could not be made.')}</strong>
          ${!timedOutMs && detail ? html`<span class="run-error-detail">${detail}</span>` : nothing}
        </div>
        <wa-button size="small" appearance="outlined" variant="danger" @click=${() => this._execute()}>
          <wa-icon slot="start" library="lucide" name="rotate-ccw"></wa-icon>
          ${msg('Try again')}
        </wa-button>
      </wa-callout>`;
  }

  /** What the visitor changed since the last run, with the values this run is made with. */
  private _takeChanges(): { changed: string[], preset: string | null, params: Record<string, unknown>, query: string, byHost: boolean }
  {
    const changes = {
      changed: [...this._changedParams],
      preset:  this._appliedPreset,
      params:  currentParams(),
      query:   configurationQuery(),
      byHost:  this._changedByHost && !this._changedByVisitor,
    };
    this._changedParams.clear();
    this._appliedPreset = null;
    this._changedByHost = false;
    this._changedByVisitor = false;
    return changes;
  }

  /** Tell the page around an embedded configurator what this run shows: the first model,
   *  then each change and preset, and the metrics of every run; or that the model could not
   *  be made. Not in the editor's preview, and a no-op outside a frame (services/host-events). */
  private _reportToHost(result: RunnerScriptExecutionResult, changes: ReturnType<PageConfigurator['_takeChanges']>)
  {
    if (this.preview) return;

    if (result.status !== 'success')
    {
      const first = result.errors?.[0];
      const message = first?.message || 'The model could not be made.';
      postToHost({ type: 'error', message, line: first?.lineStart, query: changes.query });
      const script = editorScript.get();
      sendSignal({
        type: 'run.failed',
        source: 'configurator',
        script: scriptRef(script),
        scriptVersionId: script?.id ?? undefined,
        message,
        line: first?.lineStart,
        query: changes.query,
        data: { execution: getServerExecutionTarget() ? 'server' : 'client' },
      });
      return;
    }

    const configuration = { params: changes.params, metrics: metricValues(result.outputs ?? []), query: changes.query };
    const via = changes.byHost ? { via: 'host' as const } : {};
    if (!this._readyReported)
    {
      this._readyReported = true;
      const script = editorScript.get();
      sendSignal({ type: 'configurator.view', source: 'configurator', script: scriptRef(script), scriptVersionId: script?.id ?? undefined });
      // Since this frame's navigation started: loading the page and the script, (in the
      // browser) the kernel, and the first run.
      postToHost({
        type:      'ready',
        execution: getServerExecutionTarget() ? 'server' : 'client',
        loadMs:    Math.round(performance.now()),
        commands:  HOST_COMMANDS,
        animations: (((result.state as any)?.animations ?? []) as Array<{ name: string }>).map(a => a.name),
        ...configuration,
      });
    }
    if (changes.preset) postToHost({ type: 'preset', preset: changes.preset, ...via, ...configuration });
    if (changes.changed.length > 0) postToHost({ type: 'change', changed: changes.changed, ...via, ...configuration });
    postToHost({ type: 'metrics', ...configuration });
  }

  private _buildRequest(): RunnerScriptExecutionRequest
  {
    // Shared with fulfillment downloads (services/fulfillment.ts) so the files a
    // visitor downloads are always built from the configuration on screen.
    // The model with the animations asked for (pipelineModelPath), as the viewer looks for it.
    return buildConfiguratorRequest([pipelineModelPath('default'), 'default/metrics/*/json']);
  }


  // ── 5. Styles ──
  static override styles = css`
    :host
    {
      display: flex;
      flex-direction: column;
      height: 100%;
      overflow: hidden;
      background: var(--color-bg);
      container: configurator / inline-size;
    }

    .stage
    {
      flex: 1;
      min-height: 0;
      display: grid;
      grid-template-columns: clamp(300px, 33%, 420px) 1fr;
      /* Header row of the sheet when it rests at "peek" on compact screens. */
      --sheet-peek: 64px;
    }

    .sidebar
    {
      background: var(--color-bg-elevated);
      border-right: 1px solid var(--color-border);
    }

    .sheet-title
    {
      padding: var(--space-lg) var(--space-lg) var(--space-sm);
      font-family: var(--font-sans);
      font-size: var(--text-sm);
      font-weight: 500;
      color: var(--color-text);
    }

    /* Positioning context for the viewer overlays (attribution + actions). */
    .viewer-pane
    {
      position: relative;
      min-width: 0;
      overflow: hidden;
    }

    model-viewer
    {
      display: block;
      width: 100%;
      height: 100%;
    }

    .viewer-attribution
    {
      position: absolute;
      right: var(--space-md);
      bottom: var(--space-sm);
      z-index: 12;
    }

    /* Its last button right above the view controls' centre line: the menu (viewer-menu) is
       48px across (6px padding and a 1px border around 34px buttons), an action button 34px
       (32px and a 1px border; on a touch screen --hit-min and the border), so the group
       stands half the difference further in than the menu. */
    .viewer-actions
    {
      --menu-width: 48px;
      --action-width: 34px;
      position: absolute;
      right: calc(var(--space-md) + (var(--menu-width) - var(--action-width)) / 2);
      top: var(--space-md);
      z-index: 12;
    }

    @media (pointer: coarse)
    {
      .viewer-actions { --action-width: calc(var(--hit-min, 44px) + 2px); }
    }

    /* The view controls (menu-placement right, see _menuPlacement) stand upright in the
       middle of the right edge (model-viewer centres them), the action group's last button
       right above their centre line (.viewer-actions). */
    model-viewer[menu-placement="right"]::part(menu)
    {
      right: var(--space-md);
    }

    /* Top centre, over the model: where the eye is when the model fails to change. */
    .run-error
    {
      position: absolute;
      top: var(--space-md);
      left: 50%;
      transform: translateX(-50%);
      z-index: 13;
      width: max-content;
      max-width: min(32rem, calc(100% - 2 * var(--space-md)));
      font-family: var(--font-sans);
      font-size: var(--text-sm);
      box-shadow: var(--shadow-md, 0 4px 12px rgb(0 0 0 / 0.12));
    }

    .run-error::part(message)
    {
      display: flex;
      align-items: center;
      gap: var(--space-md);
    }

    .run-error-text
    {
      display: flex;
      flex-direction: column;
      gap: 2px;
      min-width: 0;
    }

    .run-error-detail
    {
      font-family: var(--font-mono, monospace);
      font-size: var(--text-xs);
      overflow-wrap: anywhere;
    }

    configurator-metric-bar
    {
      flex-shrink: 0;
    }

    /* ── Compact: full-screen viewer, parameters in the bottom sheet ── */
    @container configurator (width < ${unsafeCSS(BREAKPOINT_COMPACT)})
    {
      .stage
      {
        display: block;
        position: relative;
      }

      .sidebar { border-right: none; }

      /* Ends above the resting sheet, so the model is framed in what stays visible. */
      .viewer-pane
      {
        position: absolute;
        inset: 0 0 var(--sheet-peek) 0;
      }

      /* Bottom-right, above the resting sheet: the top corners hold the controls. */
      .viewer-attribution
      {
        right: var(--space-sm);
      }

      /* Project / source / embed: top-left. */
      .viewer-actions
      {
        right: auto;
        left: var(--space-sm);
        top: var(--space-sm);
      }

      /* The view controls alone in the top-right corner: the action buttons are top-left. */
      model-viewer[menu-placement="right"]::part(menu)
      {
        top: var(--space-sm);
        right: var(--space-sm);
        bottom: auto;
        margin-block: 0;
      }
    }
  `;
}

declare global
{
  interface HTMLElementTagNameMap
  {
    'page-configurator': PageConfigurator;
  }
}
