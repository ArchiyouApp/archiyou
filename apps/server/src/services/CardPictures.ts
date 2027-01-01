/**
 * CardPictures.ts — the model picture on a published version's social card.
 *
 * Drawn in the author's browser when a version is published (packages/ui model-drawing.ts) and
 * kept in the database (schema.ts cardPictures says why not on disk). SocialCard.ts puts it on
 * the card.
 *
 * Reading never throws: a card without its picture is still a card.
 */

import { createHash } from 'node:crypto';

import { and, eq } from 'drizzle-orm';

import { config } from '../config';
import { db } from '../db/client';
import { cardPictures as table } from '../db/schema';
import { checkThumbnailPng } from './ThumbnailStore';

export interface CardPicture
{
  bytes: Buffer;
  hash: string;
}

export class CardPictureStore
{
  /** Check and keep the picture of a version, replacing the one it had. False when the
   *  bytes are not a PNG we are prepared to draw. */
  async write(author: string, fileId: string, versionId: string, body: unknown): Promise<boolean>
  {
    const check = checkThumbnailPng(body, config.thumbnails.maxBytes);
    if (!check.ok)
    {
      console.warn(`card picture of ${versionId} refused: ${check.reason}`);
      return false;
    }
    const png = Buffer.from(body as Uint8Array);
    const values = { author, fileId, png, hash: createHash('sha256').update(png).digest('hex'), updated: new Date() };
    await db.insert(table).values({ versionId, ...values }).onConflictDoUpdate({ target: table.versionId, set: values });
    return true;
  }

  async read(versionId: string | null | undefined): Promise<CardPicture | null>
  {
    if (!versionId) return null;
    try
    {
      const [row] = await db.select({ png: table.png, hash: table.hash }).from(table).where(eq(table.versionId, versionId));
      return row ? { bytes: Buffer.from(row.png), hash: row.hash } : null;
    }
    catch (err)
    {
      console.warn(`card picture of ${versionId} could not be read:`, (err as Error).message);
      return null;
    }
  }

  async versionsOf(author: string): Promise<Array<string>>
  {
    return (await db.select({ id: table.versionId }).from(table).where(eq(table.author, author))).map(r => r.id);
  }

  /** The pictures of a deleted file. Never throws: the file is gone, a picture left behind
   *  is shown nowhere. */
  async remove(author: string, fileId: string): Promise<void>
  {
    await db.delete(table).where(and(eq(table.author, author), eq(table.fileId, fileId)))
      .catch((err: Error) => console.warn(`card pictures of ${fileId} could not be removed:`, err.message));
  }
}

export const cardPictures = new CardPictureStore();
