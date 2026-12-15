import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createContext } from '../src/context.js';
import { publishNaive, publishOnce } from '../src/boxes/publish.js';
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
