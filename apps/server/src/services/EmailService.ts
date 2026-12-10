/**
 * EmailService — transactional email via Mailgun.
 *
 * Ported from the legacy Python Mailer (aypy/backend/Mailer.py): EU region,
 * HTTP Basic auth `api:<key>`, `from` + `h:Reply-To` headers, multipart POST.
 * Uses Node's global `fetch` + `FormData` — no extra dependency.
 *
 * Dev fallback: when `config.mailgun.key` is empty the message is logged to the
 * console (including the reset link) instead of being sent, so the whole
 * password-reset flow is testable locally without Mailgun credentials.
 */

import { config } from '../config';
import { signal } from '../signals/bus';

const REPLY_TO = 'info@archiyou.com';

interface Message {
  to: string;
  subject: string;
  html: string;
  /** Who a reply goes to; Archiyou's own address when unset. */
  replyTo?: string;
  /** Extra context logged in the dev (no-key) fallback, e.g. the reset link. */
  devNote?: string;
  /** Files sent along (a fulfillment's). */
  attachments?: EmailAttachment[];
  /** A mail to the team about signals: its failure is never signalled, since that would
   *  mail again about a mail that failed. */
  team?: boolean;
  /** Extra headers (List-Unsubscribe); Mailgun takes them as `h:` fields. */
  headers?: Record<string, string>;
}

/** The unsubscribe links of a community mail (services/EmailOptouts.ts): the page for the
 *  footer, and the one-click URL for the List-Unsubscribe header (RFC 8058). */
export interface UnsubscribeLinks
{
  /** This design only. */
  design: { page: string; oneClick: string };
  /** All community mail. */
  all: { page: string };
}

/** The headers that make a mail app show its own unsubscribe button (RFC 8058). */
function unsubscribeHeaders(links: UnsubscribeLinks): Record<string, string>
{
  return {
    'List-Unsubscribe': `<${links.design.oneClick}>`,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  };
}

function unsubscribeFooter(links: UnsubscribeLinks): Array<[string, string]>
{
  return [
    ['Stop mail about this design', links.design.page],
    ['Stop all community mail', links.all.page],
  ];
}

/** What became of a mail: handed to Mailgun, only printed (no Mailgun key or no team
 *  address), or refused/unreachable. */
export type SendOutcome = 'sent' | 'logged' | 'failed';

export interface EmailAttachment {
  name: string;
  data: Uint8Array | string;
  mime: string;
}

export class EmailService {
  /** Send a "reset your password" email with a CTA linking to `link`. */
  async sendPasswordReset(to: string, link: string): Promise<void> {
    await this.send({
      to,
      subject: 'Reset your Archiyou password',
      html: renderEmail({
        subject: 'Forgot your password? No problem!',
        text: 'Click the button below to set a new password. This link expires in 1 hour. If you didn’t request this, you can safely ignore this email.',
        buttonText: 'Reset your password',
        buttonLink: link,
      }),
      devNote: `reset link: ${link}`,
    });
  }

  /** Send a "confirm your email address" email with a CTA linking to `link`. */
  async sendEmailVerification(to: string, link: string): Promise<void> {
    await this.send({
      to,
      subject: 'Confirm your Archiyou email address',
      html: renderEmail({
        subject: 'Welcome to Archiyou!',
        text: 'Please confirm your email address to finish setting up your account. This link expires in 24 hours. Until it is confirmed you can still use the editor, but you will not be able to publish or share scripts.',
        buttonText: 'Confirm your email',
        buttonLink: link,
      }),
      devNote: `verification link: ${link}`,
    });
  }

  /** A visitor ordered a product from one of the author's configurators: it is a request
   *  in their Projects now. Replies go to the visitor. */
  async sendOrderReceived(to: string, order: {
    product: string;
    configurator: string;
    clientName: string | null;
    clientEmail: string;
    clientPhone: string | null;
    message: string | null;
    link: string;
  }): Promise<void> {
    const who = order.clientName || order.clientEmail;
    await this.send({
      to,
      replyTo: order.clientEmail,
      subject: `New order: ${order.product} from ${who}`,
      html: renderEmail({
        subject: `New order from ${who}`,
        text: `${who} ordered "${order.product}" from your configurator ${order.configurator}. `
          + 'The configuration and their details are in your projects as a request. Reply to this email to answer them.',
        details: [
          ['Name', order.clientName],
          ['Email', order.clientEmail],
          ['Phone', order.clientPhone],
        ],
        quote: order.message,
        buttonText: 'Open the request',
        buttonLink: order.link,
      }),
      devNote: `request: ${order.link}`,
    });
  }

  /** A professional's delivery to their client: the link to its page. From Archiyou, but
   *  replies go to the professional, and the footer says who sent it and where to report
   *  mail nobody asked for — every verified user can send these. */
  async sendDelivery(to: string, delivery: {
    professionalName: string;
    professionalEmail: string;
    recipientName: string | null;
    title: string;
    message: string | null;
    offer: { total: number; currency: string; validUntil?: string | null } | null;
    link: string;
  }): Promise<void> {
    const { professionalName: from, offer } = delivery;
    const what = offer ? 'an offer' : 'a design';
    const total = offer ? formatMoney(offer.total, offer.currency) : null;
    await this.send({
      to,
      replyTo: delivery.professionalEmail,
      subject: `${from} sent you ${what}: ${delivery.title}`,
      html: renderEmail({
        subject: delivery.title,
        text: `${delivery.recipientName ? `Hello ${delivery.recipientName}, ` : ''}${from} sent you ${what}. `
          + 'Open it to look at the design in 3D and at the documents that come with it.',
        quote: delivery.message,
        details: offer ? [['Total', total], ['Valid until', offer.validUntil ?? null]] : [],
        buttonText: offer ? 'View the offer' : 'View the design',
        buttonLink: delivery.link,
        footerNote: `Sent by ${from} (${delivery.professionalEmail}) with Archiyou. Reply to this email to reach them. `
          + 'Not expecting this? Let us know at info@archiyou.com.',
        signature: ['Kind regards,', from],
      }),
      devNote: `delivery: ${delivery.link}`,
    });
  }

  /** The client answered a delivery: accepted, declined, or asked for changes. */
  async sendClientResponse(to: string, answer: {
    clientName: string;
    title: string;
    response: 'accepted' | 'declined' | 'changes';
    note: string | null;
    link: string;
  }): Promise<void> {
    const said = { accepted: 'accepted', declined: 'declined', changes: 'asks for changes to' }[answer.response];
    const subject = { accepted: 'Accepted', declined: 'Declined', changes: 'Changes requested' }[answer.response];
    await this.send({
      to,
      subject: `${subject}: ${answer.title}`,
      html: renderEmail({
        subject: `${answer.clientName} ${said} ${answer.title}`,
        text: `${answer.clientName} ${said} "${answer.title}".`,
        quote: answer.note,
        buttonText: 'Open the project',
        buttonLink: answer.link,
      }),
      devNote: `project: ${answer.link}`,
    });
  }

  /** The client adjusted a delivered design in the configurator and sent the changes. */
  async sendAdjustRequested(to: string, adjustment: {
    clientName: string;
    project: string;
    rev: number;
    changed: string[];
    message: string | null;
    link: string;
  }): Promise<void> {
    await this.send({
      to,
      subject: `${adjustment.clientName} sent changes to ${adjustment.project}`,
      html: renderEmail({
        subject: `Changes from ${adjustment.clientName}`,
        text: `${adjustment.clientName} adjusted the design you sent and sent it back. It is v${adjustment.rev} in ${adjustment.project}.`,
        details: [['Changed', adjustment.changed.join(', ') || 'nothing (sent as it was)']],
        quote: adjustment.message,
        buttonText: 'Open the project',
        buttonLink: adjustment.link,
      }),
      devNote: `project: ${adjustment.link}`,
    });
  }

  /** A configurator visitor asked for a fulfillment by email: here are the files. From
   *  Archiyou on behalf of the configurator's author; replies go to the author. */
  async sendFulfillment(to: string, fulfillment: {
    fulfillment: string;
    configurator: string;
    authorName: string;
    authorEmail: string | null;
    link: string;
    files: EmailAttachment[];
  }): Promise<void> {
    const { authorName: from } = fulfillment;
    await this.send({
      to,
      replyTo: fulfillment.authorEmail ?? undefined,
      subject: `${fulfillment.fulfillment} from ${fulfillment.configurator}`,
      html: renderEmail({
        subject: fulfillment.fulfillment,
        text: `Here is "${fulfillment.fulfillment}" from ${from}'s configurator ${fulfillment.configurator}, `
          + 'made for the design you configured. The files are attached to this email.',
        details: [['Files', fulfillment.files.map((f) => f.name).join(', ')]],
        buttonText: 'Back to the configurator',
        buttonLink: fulfillment.link,
        footerNote: `You asked for this on ${from}'s configurator, made with Archiyou. ${from} sees that you did, with your address. `
          + 'Not expecting this? Let us know at info@archiyou.com.',
      }),
      attachments: fulfillment.files,
      devNote: `configurator: ${fulfillment.link}`,
    });
  }

  /** A fulfillment asked for by email could not be made or sent. */
  async sendFulfillmentFailed(to: string, failure: {
    fulfillment: string;
    configurator: string;
    reason: 'not a client' | 'no server run' | 'too large' | 'failed';
    link: string;
  }): Promise<void> {
    const why = {
      'not a client': 'It is only sent to the clients of the configurator\'s author, and this address is not one of them. Ask them to add you.',
      'no server run': 'It cannot be made by email yet.',
      'too large': 'The files came out too large to send by email.',
      'failed': 'Making the files failed.',
    }[failure.reason];
    await this.send({
      to,
      subject: `${failure.fulfillment} could not be sent`,
      html: renderEmail({
        subject: `${failure.fulfillment} could not be sent`,
        text: `You asked for "${failure.fulfillment}" from the configurator ${failure.configurator}. ${why} `
          + 'Sorry about that. The configurator\'s author can see that it went wrong.',
        buttonText: 'Back to the configurator',
        buttonLink: failure.link,
      }),
      devNote: `configurator: ${failure.link} (${failure.reason})`,
    });
  }

  /** Someone added a build, a question or a remark to one of the author's open designs.
   *  One mail per contribution; every one can stop them, for this design or all. */
  async sendContribution(to: string, contribution: {
    kind: 'build' | 'question' | 'reply';
    design: string;
    who: string | null;
    text: string;
    rating: number | null;
    photos: number;
    link: string;
    unsubscribe: UnsubscribeLinks;
  }): Promise<SendOutcome> {
    const who = contribution.who || 'Someone';
    const what = {
      build: { subject: `New build of ${contribution.design}`, text: `${who} built ${contribution.design} and shared it.` },
      question: { subject: `New question on ${contribution.design}`, text: `${who} asked a question or left a remark on ${contribution.design}.` },
      reply: { subject: `New reply on ${contribution.design}`, text: `${who} replied in a conversation on ${contribution.design}.` },
    }[contribution.kind];
    return this.send({
      to,
      subject: what.subject,
      html: renderEmail({
        subject: what.subject,
        text: `${what.text} It is on the design's page already. You can answer it there, or hide it if it does not belong.`,
        details: [
          ['Rating', contribution.rating ? `${contribution.rating} of 5` : null],
          ['Photos', contribution.photos ? String(contribution.photos) : null],
        ],
        quote: contribution.text || null,
        buttonText: contribution.kind === 'build' ? 'See the build' : 'Answer',
        buttonLink: contribution.link,
        footerLinks: unsubscribeFooter(contribution.unsubscribe),
      }),
      headers: unsubscribeHeaders(contribution.unsubscribe),
      devNote: `contribution: ${contribution.link}\n   unsubscribe: ${contribution.unsubscribe.design.page}`,
    });
  }

  /** The author answered a question or remark whose sender left an address for that. */
  async sendContributionAnswer(to: string, answer: {
    design: string;
    authorName: string;
    question: string;
    text: string;
    link: string;
    unsubscribe: UnsubscribeLinks;
  }): Promise<SendOutcome> {
    return this.send({
      to,
      subject: `${answer.authorName} answered you about ${answer.design}`,
      html: renderEmail({
        subject: `An answer about ${answer.design}`,
        text: `${answer.authorName}, who made ${answer.design}, answered what you wrote: "${truncate(answer.question, 200)}"`,
        quote: answer.text,
        buttonText: 'See the conversation',
        buttonLink: answer.link,
        footerNote: 'You left this address to hear about an answer. It is not shown to anyone.',
        footerLinks: unsubscribeFooter(answer.unsubscribe),
      }),
      headers: unsubscribeHeaders(answer.unsubscribe),
      devNote: `answer: ${answer.link}\n   unsubscribe: ${answer.unsubscribe.design.page}`,
    });
  }

  /** An alert to the team about one problem (signals/alerts.ts). Without addresses in
   *  SERVER_SIGNALS_EMAIL it is printed to the console. */
  async sendTeamAlert(alert: {
    subject: string;
    text: string;
    details: Array<[string, string | null | undefined]>;
    link: string;
  }): Promise<SendOutcome> {
    const devNote = alert.details.filter(([, v]) => !!v).map(([k, v]) => `${k}: ${v}`).join('\n   ');
    if (!config.signals.to.length) {
      console.log(`🚨 [signals] ${alert.subject}\n   ${alert.text}${devNote ? `\n   ${devNote}` : ''}`);
      return 'logged';
    }
    return this.send({
      to: config.signals.to.join(', '),
      subject: alert.subject,
      html: renderEmail({
        subject: alert.subject,
        text: alert.text,
        details: alert.details,
        buttonText: 'Open Signals',
        buttonLink: alert.link,
        signature: ['Archiyou signals'],
      }),
      devNote,
      team: true,
    });
  }

  /** The daily report (signals/report.ts), already rendered. Without addresses in
   *  SERVER_SIGNALS_EMAIL its text is printed to the console. */
  async sendTeamReport(report: { subject: string; html: string; text: string }): Promise<SendOutcome> {
    if (!config.signals.to.length) {
      console.log(`📊 [signals] ${report.subject}\n${report.text}`);
      return 'logged';
    }
    return this.send({ to: config.signals.to.join(', '), subject: report.subject, html: report.html, devNote: report.text, team: true });
  }

  /** Low-level send. Never throws to callers — a failed/absent send must not leak
   *  whether an account exists (forgot-password always answers 200). */
  private async send({ to, subject, html, replyTo, devNote, attachments, team, headers }: Message): Promise<SendOutcome> {
    if (!config.mailgun.key) {
      const files = (attachments ?? []).map((a) => `${a.name} (${byteLength(a.data)} bytes)`).join(', ');
      console.log(
        `📧 [EmailService] MAILGUN_KEY not set — not sending. ` +
          `to="${to}" subject="${subject}"${devNote ? `\n   ${devNote}` : ''}${files ? `\n   attachments: ${files}` : ''}`,
      );
      return 'logged';
    }

    try {
      const form = new FormData();
      form.set('from', config.mailgun.from);
      form.set('to', to);
      form.set('subject', subject);
      form.set('html', html);
      form.set('h:Reply-To', replyTo ?? REPLY_TO);
      Object.entries(headers ?? {}).forEach(([name, value]) => form.set(`h:${name}`, value));
      (attachments ?? []).forEach((a) => form.append('attachment', new Blob([a.data as BlobPart], { type: a.mime }), a.name));

      const auth = 'Basic ' + Buffer.from(`api:${config.mailgun.key}`).toString('base64');
      const url = `${config.mailgun.apiBase}/v3/${config.mailgun.domain}/messages`;
      const res = await fetch(url, { method: 'POST', headers: { Authorization: auth }, body: form });

      if (!res.ok) {
        const body = await res.text().catch(() => '');
        console.error(`📧 [EmailService] Mailgun send failed (${res.status}) to="${to}": ${body}`);
        // Not the address: it is personal, and the subject says which mail it was.
        if (!team) signal({ type: 'email.failed', source: 'api', message: `Mailgun answered ${res.status}`, data: { subject: subject.slice(0, 100) } });
        return 'failed';
      }
      return 'sent';
    } catch (err) {
      console.error(`📧 [EmailService] Mailgun send error to="${to}":`, err);
      if (!team) signal({ type: 'email.failed', source: 'api', message: `Mailgun unreachable: ${(err as Error)?.message ?? err}`, data: { subject: subject.slice(0, 100) } });
      return 'failed';
    }
  }
}

export const emailService = new EmailService();

/** Size of an attachment's body in bytes. */
export function byteLength(data: Uint8Array | string): number {
  return typeof data === 'string' ? Buffer.byteLength(data) : data.byteLength;
}

//// TEMPLATE ////

interface EmailContent {
  subject: string;
  text: string;
  buttonText: string;
  buttonLink: string;
  /** Someone's own words (an order message, a professional's note): shown quoted, as
   *  plain text — escaped, line breaks kept, links not made clickable. */
  quote?: string | null;
  /** Labelled facts under the text; rows without a value are left out. */
  details?: Array<[string, string | null | undefined]>;
  /** A last line in the grey footer, before the privacy note. */
  footerNote?: string;
  /** Links in the footer, after the note (unsubscribe). */
  footerLinks?: Array<[string, string]>;
  /** The closing lines; the Archiyou team's by default. */
  signature?: string[];
}

/** Minimal HTML email (inline styles for mail-client compatibility), ported from
 *  aypy/templates/mailer/archiyou.html: dark header + logo, white rounded card,
 *  CTA button, grey footer. */
function renderEmail({ subject, text, buttonText, buttonLink, quote, details, footerNote, footerLinks, signature }: EmailContent): string {
  const rows = (details ?? []).filter(([, value]) => !!value);
  const detailsHtml = rows.length
    ? `<table style="color:#444;margin:1em 0;border-collapse:collapse">${rows.map(([label, value]) =>
      `<tr><td style="color:#999;padding:0.2em 1em 0.2em 0">${escapeHtml(label)}</td><td>${escapeHtml(value as string)}</td></tr>`).join('')}</table>`
    : '';
  const quoteHtml = quote
    ? `<blockquote style="margin:1em 0;padding:0.5em 1em;border-left:3px solid #ccc;color:#444">${escapeHtml(quote).replace(/\n/g, '<br>')}</blockquote>`
    : '';
  const closing = (signature ?? ['All the best,', '- The Archiyou team']).map((line) => `<p>${escapeHtml(line)}</p>`).join('');
  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>Archiyou: ${escapeHtml(subject)}</title></head>
<body style="padding:0;margin:0;background:rgb(228,228,228)">
  <div style="margin:0;padding:0;background:rgb(228,228,228)">
    <div style="margin:0;padding:2em;background:#180c2d">
      <img src="https://cms.archiyou.com/uploads/email_header_740de28746.png" height="50" alt="Archiyou"
           style="display:block;margin-left:auto;margin-right:auto" />
    </div>
    <div style="display:block;padding-top:1em;font-family:Verdana,Geneva,Tahoma,sans-serif;max-width:600px;margin:2em auto 0">
      <div style="display:block;padding:2em;background:white;border-radius:1em;margin:1em">
        <h1 style="text-align:center;font-weight:normal;">${escapeHtml(subject)}</h1>
        <p style="color:#666">${escapeHtml(text)}</p>
        ${detailsHtml}
        ${quoteHtml}
        <a href="${escapeAttr(buttonLink)}" style="text-decoration:none;">
          <div style="margin:1.5em auto;text-align:center;font-size:1.2em;background:#f10827;width:220px;color:white;padding:1em;border-radius:0.5em;">
            ${escapeHtml(buttonText)}
          </div>
        </a>
        <p style="color:#999;font-size:0.85em;">If the button doesn’t work, copy this link into your browser:<br>
          <a href="${escapeAttr(buttonLink)}" style="color:#103eaa;word-break:break-all;">${escapeHtml(buttonLink)}</a>
        </p>
        <div style="color:#999;">
          ${closing}
        </div>
      </div>
    </div>
    <div style="background:rgb(189,189,189);font-size:0.8em;padding:1em 4em 1em 2em;color:white;margin-top:3em;font-family:Verdana,Geneva,Tahoma,sans-serif;">
      ${footerNote ? `<p>${escapeHtml(footerNote)}</p>` : ''}
      ${footerLinks?.length ? `<p>${footerLinks.map(([label, link]) =>
        `<a href="${escapeAttr(link)}" style="color:white;font-weight:bold;">${escapeHtml(label)}</a>`).join(' · ')}</p>` : ''}
      <p>This email was sent automatically — you can reach us by replying to it. We value your privacy and won’t share your data. See our
        <a href="https://archiyou.com/privacy" style="color:white;font-weight:bold;text-decoration:none;">Privacy Statement</a>.</p>
    </div>
  </div>
</body>
</html>`;
}

/** "€1,200.00": the amount in its currency. */
function formatMoney(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency }).format(amount);
  } catch {
    return `${currency} ${amount}`;
  }
}

function truncate(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function escapeAttr(s: string): string {
  return escapeHtml(s).replace(/"/g, '&quot;');
}
