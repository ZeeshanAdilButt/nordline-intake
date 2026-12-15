// The publish box (action). It writes one record to the ERP with the key
// a hash of [messageId, recordType]. The same key is used on every try, so a retry after a lost
// answer cannot make a second record. Three client functions are here:
//   publishOnce       the safe way, with the key
//   publishNaive      no key, to show two deals for one order
//   publishByReference the fallback when keys are off: look first, then create
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { ErpTimeout } from '../erp.js';

// The key is a hash of an unambiguous encoding: the message id is kept exactly as given
// (it is opaque), and a JSON array cannot be confused with a different pair.
export const idempotencyKey = (messageId, recordType) =>
  createHash('sha256').update(JSON.stringify([messageId, recordType])).digest('hex');

// Turns the working record into what the ERP stores. One builder per record type.
export const erpRecords = {
  order: (run) => ({
    recordType: run.record.recordType, customerId: run.record.customerId, customerPo: run.record.customerPo,
    deliveryDate: run.record.deliveryDate,
    lines: run.record.lines.map((l) => ({ code: l.match?.code ?? null, quantity: l.quantity, unitPrice: l.unitPrice, lineTotal: l.lineTotal })),
    total: run.record.total,
  }),
  po_confirmation: (run) => ({
    recordType: 'po_confirmation', supplierId: run.record.supplierId,
    lines: run.record.lines.map((l) => ({ poCode: l.poCode, code: l.code, quantity: l.quantity, confirmedDate: l.confirmedDate })),
  }),
  invoice: (run) => ({
    recordType: 'invoice', supplierId: run.record.supplierId, invoiceNo: run.record.invoiceNo,
    invoiceDate: run.record.invoiceDate, poCode: run.record.poCode,
    lines: run.record.lines.map((l) => ({ description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, lineTotal: l.lineTotal })),
    total: run.record.total,
  }),
};
erpRecords.inquiry = erpRecords.order;

// Same key every try. A repeat with the same body counts as success.
export async function publishOnce(erp, key, record, maxTries, sleep, pauseMs = 2000) {
  for (let tries = 1; tries <= maxTries; tries++) {
    let answer;
    try {
      answer = await erp.create(record.recordType, record, key);
    } catch (error) {
      if (!(error instanceof ErpTimeout)) throw error;
      await sleep(pauseMs);
      continue;
    }
    if (answer.error === 'key_reused_with_different_body') return { status: 'stopped', reason: answer.error, tries };
    if (answer.error === 'in_progress') { await sleep(pauseMs); continue; }
    if (answer.error === 'rate_limited') { await sleep(answer.retryAfterSeconds * 1000); continue; }
    return { status: 'published', recordId: answer.recordId, alreadyExisted: answer.alreadyExisted, tries };
  }
  return { status: 'needs_reconciliation', tries: maxTries };
}

// No key. If the answer is lost, the retry writes a second record. An ERP error is never
// reported as a success: after the last try the write is uncertain, so a person reconciles it.
export async function publishNaive(erp, record, maxTries, sleep, pauseMs = 2000) {
  for (let tries = 1; tries <= maxTries; tries++) {
    try {
      const answer = await erp.create(record.recordType, record, null);
      if (!answer.error) return { status: 'published', recordId: answer.recordId, alreadyExisted: false, tries };
      await sleep(answer.retryAfterSeconds ? answer.retryAfterSeconds * 1000 : pauseMs);
    } catch (error) {
      if (!(error instanceof ErpTimeout)) throw error;
      await sleep(pauseMs);
    }
  }
  return { status: 'needs_reconciliation', tries: maxTries };
}

// Keys off: look for the same customer's reference and record type first, and check that
// the record found has the same payload. Two tries at once can both miss. A timeout or an
// ERP error leaves the write uncertain, so it goes to reconciliation.
export async function publishByReference(erp, record) {
  const found = record.customerPo
    ? await erp.findByReference({ recordType: record.recordType, customerId: record.customerId, customerPo: record.customerPo })
    : null;
  if (found) {
    return samePayload(found, record)
      ? { status: 'published', recordId: found.recordId, alreadyExisted: true, tries: 1 }
      : { status: 'needs_reconciliation', reason: 'a record with this reference exists with a different payload', tries: 1 };
  }
  try {
    const answer = await erp.create(record.recordType, record, null);
    if (answer.error) return { status: 'needs_reconciliation', reason: answer.error, tries: 1 };
    return { status: 'published', recordId: answer.recordId, alreadyExisted: false, tries: 1 };
  } catch (error) {
    if (!(error instanceof ErpTimeout)) throw error;
    return { status: 'needs_reconciliation', reason: 'the ERP did not answer, the write may have happened', tries: 1 };
  }
}

function samePayload(stored, record) {
  const strip = ({ recordId, key, source, ...rest }) => rest;
  return isDeepStrictEqual(strip(stored), strip(record));
}

export async function publish(ctx, run, name, box) {
  const record = { ...erpRecords[run.record.recordType](run), source: { messageId: run.messageId } };
  const key = idempotencyKey(run.messageId, record.recordType);
  const { maxTries, pauseMs } = ctx.config.publish;
  let result;
  if (run.options.naive) result = await publishNaive(ctx.erp, record, maxTries, ctx.sleep, pauseMs);
  else if (ctx.config.erp.keys) result = await publishOnce(ctx.erp, key, record, maxTries, ctx.sleep, pauseMs);
  else result = await publishByReference(ctx.erp, record);
  run.publishResult = { ...result, key };
  if (result.status !== 'published') {
    run.facts.handoff = { box: 'publish', reason: result.status, problems: [`The ERP write did not finish: ${result.reason || result.status}.`] };
    return { outcome: 'failed', note: `${result.status}, a person must check the ERP` };
  }
  run.route = 'published';
  const keyNote = run.options.naive || !ctx.config.erp.keys ? 'no key' : `key ${key.slice(0, 12)}...`;
  const dup = result.alreadyExisted ? ' (already existed, no second record)' : '';
  return { outcome: 'published', note: `record ${result.recordId}${dup}, ${keyNote}, tries ${result.tries}` };
}
