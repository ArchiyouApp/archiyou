/**
 * ContributionNotifier — the mail a new contribution sends (plans/COMMUNITY.md, M2).
 *
 *   - to the design's author: one mail per build, question, remark or reply, unless it is
 *     their own, and unless they left this design's mail or all of it;
 *   - to the sender of a question or remark who left an address: the author's answer, once
 *     per answer, unless they left it.
 *   - to the team: a contribution reported often enough to look at now.
 *
 * Never throws: a mail that fails must not turn a stored contribution into an error.
 */

import type { CommunityDesign } from '@archiyou/types';

import { config } from '../config';
import type { ContributionRow } from '../db/schema';
import { contributionStore } from './ContributionStore';
import { emailService } from './EmailService';
import { emailOptoutStore, emailRecipient, unsubscribeLinks, userRecipient } from './EmailOptouts';
import { userService } from './UserService';

/** Reports on one contribution that alert the team. */
export const REPORTS_ALERT = 3;

function designLink(design: Pick<CommunityDesign, 'author' | 'name'>, contributionId: string): string
{
  const path = `/designs/${encodeURIComponent(design.author)}/${encodeURIComponent(design.name)}#contribution-${contributionId}`;
  return new URL(path, config.frontendUrl).toString();
}

function links(recipient: string, fileId: string)
{
  return { design: unsubscribeLinks(recipient, fileId), all: { page: unsubscribeLinks(recipient, 'all').page } };
}

export class ContributionNotifier
{
  /** A contribution was stored: tell whoever should hear about it. */
  async created(row: ContributionRow, design: CommunityDesign, photos = 0): Promise<void>
  {
    try
    {
      if (row.username && row.username === design.author)
      {
        await this.answered(row, design);
        return;
      }
      await this.toAuthor(row, design, photos);
    }
    catch (err)
    {
      console.error('📧 [ContributionNotifier] could not notify:', err);
    }
  }

  /** A build's mail waits for its photos: the form sends them right after the text. */
  async toAuthor(row: ContributionRow, design: CommunityDesign, photos: number): Promise<void>
  {
    const recipient = userRecipient(design.author);
    if (!(await emailOptoutStore.allows(recipient, design.fileId))) return;
    const author = await userService.findByUsername(design.author);
    if (!author?.email) return;
    await emailService.sendContribution(author.email, {
      kind: row.kind === 'build' ? 'build' : row.parentId ? 'reply' : 'question',
      design: design.title,
      who: row.displayName ?? row.username,
      text: row.text,
      rating: row.rating,
      photos,
      link: designLink(design, row.parentId ?? row.id),
      unsubscribe: links(recipient, design.fileId),
    });
  }

  /** The author replied in a conversation: its sender hears, when they asked to. */
  private async answered(reply: ContributionRow, design: CommunityDesign): Promise<void>
  {
    if (!reply.parentId) return;
    const question = await contributionStore.row(reply.parentId);
    if (!question?.email || question.status !== 'shown') return;
    const recipient = emailRecipient(question.email);
    if (!(await emailOptoutStore.allows(recipient, design.fileId))) return;
    await emailService.sendContributionAnswer(question.email, {
      design: design.title,
      authorName: design.author,
      question: question.text,
      text: reply.text,
      link: designLink(design, question.id),
      unsubscribe: links(recipient, design.fileId),
    });
  }

  /** Someone reported a contribution; at REPORTS_ALERT reports the team is told. */
  async reported(row: ContributionRow, reports: number): Promise<void>
  {
    if (reports !== REPORTS_ALERT) return;
    try
    {
      await emailService.sendTeamAlert({
        subject: `A contribution was reported ${reports} times`,
        text: `A ${row.kind} on ${row.scriptAuthor}/${row.scriptName} was reported ${reports} times. It is still shown.`,
        details: [['Text', row.text.slice(0, 300)], ['Id', row.id]],
        link: new URL('/admin/contributions', config.frontendUrl).toString(),
      });
    }
    catch (err)
    {
      console.error('📧 [ContributionNotifier] could not alert the team:', err);
    }
  }
}

export const contributionNotifier = new ContributionNotifier();
