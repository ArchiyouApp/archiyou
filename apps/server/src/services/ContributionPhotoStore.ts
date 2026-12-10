/**
 * ContributionPhotoStore — the photos of builds on disk (plans/COMMUNITY.md):
 * `{config.contributions.path}/{author}/{contributionId}/{photoId}.jpg`.
 *
 * Photos come from anyone, straight from a phone. Each is decoded and written again as a new
 * JPEG: what is stored is only pixels, so no location, camera or other metadata survives,
 * and a file that is not a JPEG, PNG or WebP picture (whatever it claims) is refused. The
 * browser already made it smaller and dropped the metadata; this is the step that counts.
 * Turned upright from its EXIF orientation first, since that tag goes too.
 */

import { createReadStream, type ReadStream } from 'node:fs';
import { mkdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import sharp from 'sharp';

import { config } from '../config';

const SAFE_SEGMENT = /^[A-Za-z0-9_-]{1,128}$/;

/** The picture formats a photo may arrive in, as sharp names them. */
const PHOTO_FORMATS = new Set(['jpeg', 'png', 'webp']);

/** A decoder bomb (a small file that unpacks to billions of pixels) is refused before it is. */
const MAX_INPUT_PIXELS = 50_000_000;

export class PhotoError extends Error
{
  constructor(message: string)
  {
    super(message);
  }
}

/** A stored photo: its size and its bytes as written. */
export interface EncodedPhoto
{
  width: number;
  height: number;
  data: Buffer;
}

/**
 * The photo as it will be stored: a JPEG, upright, at most `maxSide` on its longest side,
 * without any of the input's metadata. Throws PhotoError for anything that is not a photo.
 */
export async function encodePhoto(input: Buffer, maxSide = config.contributions.maxPhotoSide): Promise<EncodedPhoto>
{
  let format: string | undefined;
  try
  {
    format = (await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS }).metadata()).format;
  }
  catch
  {
    throw new PhotoError('This is not a picture');
  }
  if (!format || !PHOTO_FORMATS.has(format)) throw new PhotoError('Send a JPEG, PNG or WebP photo');

  try
  {
    // No withMetadata(): sharp writes none of the input's EXIF, XMP or ICC data.
    const { data, info } = await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS })
      .rotate()
      .resize({ width: maxSide, height: maxSide, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 82, mozjpeg: true })
      .toBuffer({ resolveWithObject: true });
    return { width: info.width, height: info.height, data };
  }
  catch
  {
    throw new PhotoError('This picture could not be read');
  }
}

export class ContributionPhotoStore
{
  private get root(): string
  {
    return resolve(config.contributions.path);
  }

  private dir(author: string, contributionId: string): string
  {
    if (![author, contributionId].every((s) => SAFE_SEGMENT.test(s)))
    {
      throw new Error('ContributionPhotoStore: unsafe path segment');
    }
    return join(this.root, author, contributionId);
  }

  private path(author: string, contributionId: string, photoId: string): string
  {
    if (!SAFE_SEGMENT.test(photoId)) throw new Error('ContributionPhotoStore: unsafe photo id');
    return join(this.dir(author, contributionId), `${photoId}.jpg`);
  }

  async write(author: string, contributionId: string, photoId: string, data: Buffer): Promise<void>
  {
    const dir = this.dir(author, contributionId);
    await mkdir(dir, { recursive: true });
    const tmp = join(dir, `.${photoId}.${process.pid}.tmp`);
    await writeFile(tmp, data);
    await rename(tmp, this.path(author, contributionId, photoId));
  }

  /** A photo to stream, with its size; null when it is not there. */
  async read(author: string, contributionId: string, photoId: string): Promise<{ stream: ReadStream; bytes: number } | null>
  {
    try
    {
      const path = this.path(author, contributionId, photoId);
      const { size } = await stat(path);
      return { stream: createReadStream(path), bytes: size };
    }
    catch
    {
      return null;
    }
  }

  async remove(author: string, contributionId: string, photoId: string): Promise<void>
  {
    await rm(this.path(author, contributionId, photoId), { force: true });
  }
}

export const contributionPhotoStore = new ContributionPhotoStore();
