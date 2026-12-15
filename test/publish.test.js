import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createContext } from '../src/context.js';
import { publishByReference, publishNaive, publishOnce } from '../src/boxes/publish.js';
import { processEmail } from '../src/engine.js';
import { email } from '../test-support/helpers.js';

const record = (extra = {}) => ({ recordType: 'order', customerPo: 'PO-1', lines: [], source: { messageId: 'm1' }, ...extra });
const newCtx = (chaos = {}) => createContext({ config: { erp: { chaos } } });

test('a lost answer with a key makes exactly one record', async () => {
  const ctx = newCtx({ lostAnswerPercent: 100 });
  const result = await publishOnce(ctx.erp, 'm1:order', record(), 3, ctx.sleep);
  assert.deepEqual([result.status, result.alreadyExisted, result.tries], ['published', true, 2]);
  assert.equal(ctx.erp.records.length, 1);
});

test('a lost answer without a key makes two records', async () => {
  const ctx = newCtx({ lostAnswerPercent: 100 });
  await publishNaive(ctx.erp, record(), 3, ctx.sleep);
  assert.equal(ctx.erp.records.length, 2);
});

test('a key reused with a different body stops, it is not retried', async () => {
  const ctx = newCtx();
  await publishOnce(ctx.erp, 'm1:order', record(), 3, ctx.sleep);
  const result = await publishOnce(ctx.erp, 'm1:order', record({ customerPo: 'PO-2' }), 3, ctx.sleep);
  assert.deepEqual([result.status, result.reason, result.tries], ['stopped', 'key_reused_with_different_body', 1]);
});

test('in progress is retried after a pause', async () => {
  const ctx = newCtx({ inProgressOncePercent: 100 });
  const before = ctx.clock.nowMs();
  const result = await publishOnce(ctx.erp, 'm1:order', record(), 3, ctx.sleep, 2000);
  assert.equal(result.status, 'published');
  assert.equal(result.tries, 2);
  assert.equal(ctx.clock.nowMs() - before, 2000);
});

test('a rate limit makes the client wait as long as the ERP asked', async () => {
  const ctx = newCtx({ rateLimitPerMinute: 1 });
  await ctx.erp.create('order', record({ customerPo: 'other' }), 'zz:order');
  const before = ctx.clock.nowMs();
  const result = await publishOnce(ctx.erp, 'm1:order', record(), 3, ctx.sleep);
  assert.equal(result.status, 'published');
  assert.ok(ctx.clock.nowMs() - before >= 59000);
});

test('after the last try it asks for reconciliation instead of guessing', async () => {
  const ctx = newCtx({ inProgressOncePercent: 100 });
  const result = await publishOnce(ctx.erp, 'm1:order', record(), 1, ctx.sleep);
  assert.equal(result.status, 'needs_reconciliation');
});

test('the same message id sent twice makes one record; a new message id for the same order makes a second', async () => {
  const ctx = createContext();
  await processEmail(ctx, email('01-clean-order.json'), { bundle: 'b2' });
  const duplicate = await processEmail(ctx, email('09-duplicate-of-01.json'), { bundle: 'b2' });
  assert.equal(duplicate.publishResult.alreadyExisted, true);
  assert.equal(ctx.erp.records.length, 1);
  await processEmail(ctx, email('10-same-order-new-email.json'), { bundle: 'b2' });
  assert.equal(ctx.erp.records.length, 2);
});

test('two message ids that differ only in case, space or brackets get different keys', async () => {
  const { idempotencyKey } = await import('../src/boxes/publish.js');
  const keys = new Set(['<A@x>', 'a@x', ' a@x', 'A@X'].map((id) => idempotencyKey(id, 'order')));
  assert.equal(keys.size, 4);
  assert.notEqual(idempotencyKey('a', 'b:c'), idempotencyKey('a:b', 'c'));
});

test('the message id is kept as given on the run', async () => {
  const mail = { ...email('01-clean-order.json'), messageId: '<Msg-1@X>' };
  const run = await processEmail(createContext(), mail, { bundle: 'b2' });
  assert.equal(run.messageId, '<Msg-1@X>');
  assert.equal(run.publishResult.key.length, 64);
});

test('the no-key publisher does not call a rate limit a success', async () => {
  const ctx = newCtx({ rateLimitPerMinute: 1 });
  await ctx.erp.create('order', record({ customerPo: 'other' }), 'zz:order');
  const result = await publishNaive(ctx.erp, record(), 1, ctx.sleep);
  assert.equal(result.status, 'needs_reconciliation');
  assert.equal(result.recordId, undefined);
});

test('the reference fallback sends an uncertain write to reconciliation', async () => {
  const ctx = newCtx({ lostAnswerPercent: 100 });
  const result = await publishByReference(ctx.erp, record());
  assert.equal(result.status, 'needs_reconciliation');
});

test('the reference fallback is scoped by customer and record type, and checks the payload', async () => {
  const ctx = newCtx();
  await publishByReference(ctx.erp, record({ customerId: 'C001', lines: [{ code: 'A', quantity: 1 }] }));
  const otherCustomer = await publishByReference(ctx.erp, record({ customerId: 'C002', lines: [{ code: 'A', quantity: 1 }] }));
  assert.equal(otherCustomer.alreadyExisted, false);
  assert.equal(ctx.erp.records.length, 2);
  const differentBody = await publishByReference(ctx.erp, record({ customerId: 'C001', lines: [{ code: 'A', quantity: 9 }] }));
  assert.equal(differentBody.status, 'needs_reconciliation');
  assert.equal(ctx.erp.records.length, 2);
});
