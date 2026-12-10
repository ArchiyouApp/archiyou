/**
 * <share-contribution-form> — show a build of an open design, or ask or remark something about
 * it (plans/COMMUNITY.md, M3). Opened from the QR code on the plans, so a phone first: big
 * targets, one column, the camera one tap away.
 *
 * A build is photos (at most CONTRIBUTION_MAX_PHOTOS), a line and a rating; a question or
 * remark is text, and an address to hear about the answer. A name is optional either way.
 * Photos are made smaller in the browser (longest side 2000 px, JPEG) before they go, which
 * also drops their metadata; the server re-encodes them again.
 *
 * Nothing waits for approval: what is sent is on the design page at once. Bots are kept out by
 * a field people do not see (`website`) and the time the form was open (`startedAt`).
 *
 * Fires `contribution-sent` with { id } when the text and every photo are in.
 */

import { LitElement, html, css, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { SignalWatcher } from '@lit-labs/signals';
import { msg, str } from '@lit/localize';

import { CONTRIBUTION_MAX_PHOTOS, type CommunityDesign, type ContributionKind } from '@archiyou/types';

import '@awesome.me/webawesome/dist/components/button/button.js';
import '@awesome.me/webawesome/dist/components/icon/icon.js';
import '@awesome.me/webawesome/dist/components/input/input.js';
import '@awesome.me/webawesome/dist/components/rating/rating.js';
import '@awesome.me/webawesome/dist/components/textarea/textarea.js';

import { postContribution, uploadContributionPhoto } from '@archiyou/editor/src/services/community';

/** Longest side of a photo as it is sent. */
const PHOTO_MAX_SIDE = 2000;
const PHOTO_QUALITY = 0.85;
/** Where the sender's tokens are kept, by contribution id: they let this browser hide what it sent. */
export const CONTRIBUTION_TOKENS_KEY = 'archiyou:contribution-tokens';

interface PickedPhoto
{
  file: File;
  preview: string;
}

/** A photo as it is sent: upright, at most PHOTO_MAX_SIDE, as a JPEG without metadata. */
async function shrinkPhoto(file: File): Promise<Blob>
{
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, PHOTO_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', PHOTO_QUALITY));
  if (!blob) throw new Error(msg('This photo could not be read.'));
  return blob;
}

/** Keep the sender's token with this browser (best effort). */
function keepToken(id: string, token: string)
{
  try
  {
    const kept = JSON.parse(localStorage.getItem(CONTRIBUTION_TOKENS_KEY) ?? '{}') as Record<string, string>;
    localStorage.setItem(CONTRIBUTION_TOKENS_KEY, JSON.stringify({ ...kept, [id]: token }));
  }
  catch
  {
    /* storage unavailable: hiding it later goes through the author */
  }
}

@customElement('share-contribution-form')
export class ShareContributionForm extends SignalWatcher(LitElement)
{
  // ── 1. Render ──
  override render()
  {
    const build = this._kind === 'build';
    return html`
      <form @submit=${this._submit} novalidate>
        <div class="kind" role="group" aria-labelledby="kind-label">
          <span class="label" id="kind-label">${msg('What do you want to share?')}</span>
          <div class="choices">
            ${this._renderKind('build', 'hammer', msg('My build'))}
            ${this._renderKind('talk', 'message-circle-question', msg('A question'))}
          </div>
        </div>

        ${build ? this._renderPhotos() : nothing}

        <wa-textarea
          label=${build ? msg('How did it go?') : msg('Your question or remark')}
          placeholder=${build ? msg('What you made, what you changed, what you would do differently') : ''}
          rows="4"
          resize="auto"
          maxlength="4000"
          ?required=${!build}
          .value=${this._text}
          @input=${(e: Event) => { this._text = (e.target as HTMLTextAreaElement).value; }}
        ></wa-textarea>

        ${build
          ? html`
            <div class="rating">
              <span class="label">${msg('How do you rate the design?')}</span>
              <wa-rating label=${msg('Rating')} .value=${this._rating}
                @change=${(e: Event) => { this._rating = (e.target as HTMLInputElement & { value: number }).value; }}></wa-rating>
            </div>`
          : nothing}

        <wa-input
          label=${msg('Your name')}
          hint=${msg('Optional. Shown with what you share.')}
          autocomplete="nickname"
          maxlength="80"
          .value=${this._name}
          @input=${(e: Event) => { this._name = (e.target as HTMLInputElement).value; }}
        ></wa-input>

        ${build
          ? nothing
          : html`
            <wa-input
              type="email"
              label=${msg('Your email address')}
              hint=${msg('Optional. Only to tell you when the author answers; never shown.')}
              autocomplete="email"
              .value=${this._email}
              @input=${(e: Event) => { this._email = (e.target as HTMLInputElement).value; }}
            ></wa-input>`}

        <!-- For bots only: people never see or fill this -->
        <label class="trap" aria-hidden="true">Website
          <input name="website" tabindex="-1" autocomplete="off" .value=${this._website}
            @input=${(e: Event) => { this._website = (e.target as HTMLInputElement).value; }} />
        </label>

        ${this._error ? html`<p class="error" role="alert">${this._error}</p>` : nothing}

        <wa-button type="submit" variant="brand" size="large" class="send" ?loading=${this._sending}>
          <wa-icon slot="start" library="lucide" name="send"></wa-icon>
          ${build ? msg('Share my build') : msg('Send')}
        </wa-button>
        ${this._progress ? html`<p class="progress">${this._progress}</p>` : nothing}

        <p class="terms">
          ${build
            ? msg('It shows on the design page at once. Your photos are shared under CC BY 4.0: anyone may use them if they name you.')
            : msg('It shows on the design page at once.')}
        </p>
      </form>
    `;
  }

  private _renderKind(kind: ContributionKind, icon: string, label: string)
  {
    const chosen = this._kind === kind;
    return html`
      <wa-button size="large" variant=${chosen ? 'brand' : 'neutral'} appearance=${chosen ? 'accent' : 'outlined'}
        aria-pressed=${chosen ? 'true' : 'false'} @click=${() => this._setKind(kind)}>
        <wa-icon slot="start" library="lucide" name=${icon}></wa-icon>
        ${label}
      </wa-button>
    `;
  }

  private _renderPhotos()
  {
    const full = this._photos.length >= CONTRIBUTION_MAX_PHOTOS;
    return html`
      <div class="photos">
        <span class="label">${msg(str`Photos (up to ${CONTRIBUTION_MAX_PHOTOS})`)}</span>
        <div class="grid">
          ${this._photos.map((p, i) => html`
            <figure class="photo">
              <img src=${p.preview} alt="" />
              <wa-button class="remove" size="small" appearance="filled" pill
                aria-label=${msg('Remove this photo')} @click=${() => this._removePhoto(i)}>
                <wa-icon library="lucide" name="x"></wa-icon>
              </wa-button>
            </figure>`)}
          ${full
            ? nothing
            : html`
              <label class="add">
                <wa-icon library="lucide" name="camera"></wa-icon>
                <span>${msg('Add photos')}</span>
                <input type="file" accept="image/jpeg,image/png,image/webp,image/heic" multiple @change=${this._onPick} />
              </label>`}
        </div>
      </div>
    `;
  }

  // ── 2. State & Properties ──
  @property({ attribute: false }) design: CommunityDesign | null = null;
  /** The version of the plans, from the QR code. */
  @property({ attribute: false }) version: string | null = null;
  /** The sizes of the plans, from the QR code. */
  @property({ attribute: false }) values: Record<string, unknown> = {};
  /** 'qr' when opened from the plans. */
  @property() source: 'qr' | 'web' = 'web';
  @property() kind: ContributionKind = 'build';

  @state() private _kind: ContributionKind = 'build';
  @state() private _photos: PickedPhoto[] = [];
  @state() private _text = '';
  @state() private _rating = 0;
  @state() private _name = '';
  @state() private _email = '';
  @state() private _website = '';
  @state() private _sending = false;
  @state() private _progress = '';
  @state() private _error = '';

  // ── 3. Lifecycle ──
  override connectedCallback()
  {
    super.connectedCallback();
    this._startedAt = Date.now();
    this._kind = this.kind;
  }

  override disconnectedCallback()
  {
    super.disconnectedCallback();
    this._photos.forEach(p => URL.revokeObjectURL(p.preview));
  }

  // ── 4. Behaviour & Methods ──
  /** When the form opened: one sent within seconds is a bot's. */
  private _startedAt = 0;

  private _setKind(kind: ContributionKind)
  {
    this._kind = kind;
    this._error = '';
  }

  private _onPick(e: Event)
  {
    const input = e.target as HTMLInputElement;
    const room = CONTRIBUTION_MAX_PHOTOS - this._photos.length;
    const picked = [...(input.files ?? [])].slice(0, room).map(file => ({ file, preview: URL.createObjectURL(file) }));
    this._photos = [...this._photos, ...picked];
    input.value = '';
  }

  private _removePhoto(index: number)
  {
    URL.revokeObjectURL(this._photos[index].preview);
    this._photos = this._photos.filter((_, i) => i !== index);
  }

  private _check(): string
  {
    if (this._kind === 'talk' && !this._text.trim()) return msg('Write your question or remark.');
    if (this._kind === 'build' && this._photos.length === 0 && !this._text.trim()) return msg('Add a photo or a few words about your build.');
    if (this._email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(this._email.trim())) return msg('This email address does not look right.');
    return '';
  }

  private async _submit(e: Event)
  {
    e.preventDefault();
    const design = this.design;
    if (!design || this._sending) return;
    this._error = this._check();
    if (this._error) return;

    this._sending = true;
    const build = this._kind === 'build';
    try
    {
      const { id, token } = await postContribution({
        author: design.author,
        name: design.name,
        version: this.version,
        kind: this._kind,
        text: this._text,
        rating: build && this._rating ? this._rating : null,
        displayName: this._name.trim() || null,
        email: build ? null : this._email.trim() || null,
        values: this.values,
        source: this.source,
        startedAt: this._startedAt,
        website: this._website,
      });
      keepToken(id, token);

      const photos = build ? this._photos : [];
      // One at a time: a phone on a building site has little bandwidth to share
      await photos.reduce(async (previous, photo, i) =>
      {
        await previous;
        this._progress = msg(str`Sending photo ${i + 1} of ${photos.length}…`);
        await uploadContributionPhoto(id, token, await shrinkPhoto(photo.file));
      }, Promise.resolve());

      this.dispatchEvent(new CustomEvent('contribution-sent', { detail: { id }, bubbles: true, composed: true }));
    }
    catch (err)
    {
      const body = (err as { body?: { error?: string } })?.body;
      this._error = body?.error || (err as Error)?.message || msg('It could not be sent. Please try again.');
    }
    finally
    {
      this._sending = false;
      this._progress = '';
    }
  }

  // ── 5. Styles ──
  static override styles = css`
    :host {
      display: block;
      box-sizing: border-box;
      font-family: var(--font-sans);
      color: var(--color-text);
    }

    *,
    *::before,
    *::after {
      box-sizing: inherit;
    }

    form {
      display: flex;
      flex-direction: column;
      gap: var(--space-xl);
    }

    .choices {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: var(--space-sm);
    }

    .label {
      display: block;
      margin-bottom: var(--space-sm);
      font-size: var(--text-sm);
      font-weight: 600;
    }

    .grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: var(--space-sm);
    }

    .photo {
      position: relative;
      margin: 0;
      aspect-ratio: 1;
    }

    .photo img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      border-radius: var(--radius-md);
    }

    .remove {
      position: absolute;
      top: var(--space-xs);
      right: var(--space-xs);
    }

    .add {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: var(--space-xs);
      aspect-ratio: 1;
      border: 2px dashed var(--color-border);
      border-radius: var(--radius-md);
      font-size: var(--text-sm);
      color: var(--color-text-gray);
      cursor: pointer;
    }

    .add wa-icon {
      font-size: var(--text2xl);
    }

    .add:hover,
    .add:focus-within {
      border-color: var(--color-primary);
      color: var(--color-primary);
    }

    .add input {
      position: absolute;
      width: 1px;
      height: 1px;
      opacity: 0;
    }

    .rating wa-rating {
      --symbol-size: 2rem;
    }

    .trap {
      position: absolute;
      left: -10000px;
      width: 1px;
      height: 1px;
      overflow: hidden;
    }

    .send {
      width: 100%;
    }

    .error {
      margin: 0;
      padding: var(--space-sm) var(--space-md);
      border: 1px solid var(--color-warning);
      border-radius: var(--radius-md);
      font-size: var(--text-sm);
      color: var(--color-warning);
    }

    .progress,
    .terms {
      margin: 0;
      font-size: var(--text-xs);
      color: var(--color-text-gray);
      text-align: center;
    }
  `;
}

declare global
{
  interface HTMLElementTagNameMap
  {
    'share-contribution-form': ShareContributionForm;
  }
}
