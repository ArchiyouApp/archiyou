/**
 * routes/records.ts — records: what a signed-in visitor publishes through a configurator's
 * `record` fulfillment, and the datasets runs read with calc.records().
 *
 *   POST   /records                     { versionId, fulfillment, values, data?, visibility, validUntil?, code? }
 *   GET    /records/mine?keeper=&dataset=   the caller's own current records of a dataset
 *   DELETE /records/:id                 withdraw the caller's current record
 *   GET    /datasets/:keeper/:dataset   the dataset as the caller may read it, with its revision
 *
 * Publishing needs an account: a record has an owner. Who may publish is the fulfillment's
 * `access` (core's FULFILLMENT_ACCESS, checked as for any fulfillment); an access that asks
 * for an email address makes no sense here and counts as 'signed-in'.
 *
 * A run never writes: the visitor's browser runs the script and sends what it entered
 * (`values`, checked against the script's params) and what the run made of it (`data`: the
 * tables the fulfillment exports). `data` is the owner's own claim, like the values are; it
 * is capped in size, not recomputed.
 *
 * Reading follows the owner's choice (services/RecordStore): public records for everyone,
 * 'keeper' records for the keeper, one's own always. A dataset nobody published to reads as
 * empty at revision 0: there is nothing to learn from asking.
 */

import type { FastifyInstance, FastifyRequest } from 'fastify';
import { Type } from 'typebox';

import { Script } from '@archiyou/core/src/Script';
import {
  accessOf, isRecord, normalizeDatasetName, recordDataset, recordKey, recordVisibilities,
} from '@archiyou/core/src/execution/fulfillment';
import { RECORD_VISIBILITIES, type ScriptPublishedFulfillmentData } from '@archiyou/core/src/ScriptSchema';
import type { ScriptData } from '@archiyou/core/src/execution/types';

import { config } from '../config';
import { eventStore } from '../services/EventStore';
import { checkFulfillmentAccess, REFUSAL_MESSAGES } from '../services/fulfillmentAccess';
import { recordStore } from '../services/RecordStore';
import { scriptStore } from '../services/ScriptStore';
import { parse } from '../validate';

const optionalText = (maxLength: number) => Type.Optional(Type.Union([Type.String({ maxLength }), Type.Null()]));

const PublishSchema = Type.Object({
  versionId: Type.String({ minLength: 1, maxLength: 100 }),
  fulfillment: Type.String({ minLength: 1, maxLength: 200 }),
  values: Type.Record(Type.String(), Type.Unknown()),
  data: Type.Optional(Type.Union([Type.Record(Type.String(), Type.Unknown()), Type.Null()])),
  visibility: Type.Union(RECORD_VISIBILITIES.map((v) => Type.Literal(v))),
  validUntil: optionalText(40),
  code: optionalText(200),
});

const NOT_FOUND = { success: false, error: 'This is not available' };

/** The caller's handle when a valid token came along, else null. */
async function optionalUser(request: FastifyRequest): Promise<string | null>
{
  try
  {
    await request.jwtVerify();
    return request.user.sub;
  }
  catch
  {
    return null;
  }
}

/** The record fulfillment a published version offers under this name, or null. */
function recordOf(script: ScriptData | null, name: string): ScriptPublishedFulfillmentData | null
{
  if (!script?.version || !script.published || !script.author) return null;
  return script.published.fulfillments?.find((f) => isRecord(f) && f.name === name) ?? null;
}

export async function registerRecordRoutes(fastify: FastifyInstance): Promise<void>
{
  const signedIn = { preHandler: [fastify.authenticate] };

  fastify.post('/records', { ...signedIn, config: { rateLimit: config.records.rateLimit } }, async (request, reply) =>
  {
    const body = parse(PublishSchema, request.body);
    const caller = request.user.sub;

    const script = await scriptStore.findAnyVersionById(body.versionId);
    const fulfillment = recordOf(script, body.fulfillment);
    if (!script || !fulfillment)
    {
      reply.code(404);
      return NOT_FOUND;
    }
    const author = script.author!;

    // 'email' and 'clients' ask for an address, which a signed-in publisher does not give
    const access = accessOf(fulfillment);
    const gate = (access === 'email' || access === 'clients') ? { ...fulfillment, access: 'signed-in' as const } : fulfillment;
    const checked = await checkFulfillmentAccess(author, gate, { caller, code: body.code });
    if ('refusal' in checked)
    {
      const { status, error } = REFUSAL_MESSAGES[checked.refusal];
      reply.code(status);
      return { success: false, error };
    }

    if (!recordVisibilities(fulfillment).includes(body.visibility))
    {
      reply.code(422);
      return { success: false, error: `This cannot be published as "${body.visibility}"` };
    }

    // The values must fit the script: a record is read by other runs as what was entered
    let values: Record<string, unknown>;
    try
    {
      const result = Script.fromData(script)?.checkParamValuesVerbose(body.values);
      if (!result?.success) throw new Error(result?.errors?.join('; ') || 'Invalid values');
      values = result.checkedParamValues;
    }
    catch
    {
      reply.code(422);
      return { success: false, error: 'These values do not fit the configurator' };
    }

    const data = body.data ?? {};
    if (Buffer.byteLength(JSON.stringify(data)) > config.records.maxDataBytes)
    {
      reply.code(413);
      return { success: false, error: 'This is too much data for one record' };
    }

    const validUntil = body.validUntil ? new Date(body.validUntil) : null;
    if (validUntil && Number.isNaN(validUntil.getTime()))
    {
      reply.code(422);
      return { success: false, error: 'The end date is not a date' };
    }

    const record = await recordStore.publish({
      keeper: author,
      dataset: recordDataset(fulfillment, script.name ?? ''),
      owner: caller,
      key: recordKey(fulfillment, values),
      scriptFileId: script.fileId!,
      scriptVersionId: script.id!,
      scriptVersion: script.version ?? null,
      fulfillment: fulfillment.name,
      visibility: body.visibility,
      values,
      data,
      validUntil,
    });

    await eventStore.add({
      professional: author.toLowerCase(),
      scriptVersionId: script.id!,
      type: 'record.published',
      meta: { fulfillment: fulfillment.name, access, user: caller.toLowerCase(), key: record.key, rev: record.rev, visibility: record.visibility },
    });

    reply.code(201);
    return { success: true, data: record };
  });

  fastify.get<{ Querystring: { keeper?: string; dataset?: string } }>('/records/mine', signedIn, async (request, reply) =>
  {
    const { keeper, dataset } = request.query;
    if (!keeper || !dataset)
    {
      reply.code(400);
      return { success: false, error: 'keeper and dataset are required' };
    }
    return { success: true, data: await recordStore.mine(request.user.sub, keeper, normalizeDatasetName(dataset)) };
  });

  fastify.delete<{ Params: { id: string } }>('/records/:id', signedIn, async (request) =>
  {
    await recordStore.withdraw(request.user.sub, request.params.id);
    return { success: true };
  });

  fastify.get<{ Params: { keeper: string; dataset: string } }>(
    '/datasets/:keeper/:dataset',
    { config: { rateLimit: config.records.readRateLimit } },
    async (request) =>
    {
      const reader = await optionalUser(request);
      const { keeper, dataset } = request.params;
      return { success: true, data: await recordStore.dataset(keeper, normalizeDatasetName(dataset), reader) };
    },
  );
}
