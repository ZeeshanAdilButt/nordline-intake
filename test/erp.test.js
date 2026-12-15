import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createContext } from '../src/context.js';
import { ErpTimeout } from '../src/erp.js';
import { publishByReference } from '../src/boxes/publish.js';

const record = (extra = {}) => ({ recordType: 'order', customerPo: 'PO-1', lines: [], source: { messageId: 'm1' }, ...extra });
const newErp = (chaos = {}, extra = {}) => createContext({ config: { erp: { chaos, ...extra } } });

test('the same key with the same body returns the first result', async () => {
  const { erp } = newErp();
  const first = await erp.create('order', record(), 'm1:order');
  const second = await erp.create('order', record(), 'm1:order');
  assert.equal(second.recordId, first.recordId);
  assert.equal(second.alreadyExisted, true);
  assert.equal(erp.records.length, 1);
});

test('the same key with a different body is an error', async () => {
  const { erp } = newErp();
  await erp.create('order', record(), 'm1:order');
  const answer = await erp.create('order', record({ customerPo: 'PO-2' }), 'm1:order');
  assert.equal(answer.error, 'key_reused_with_different_body');
  assert.equal(erp.records.length, 1);
});

test('a create while the first with that key is still running is in progress', async () => {
  const { erp } = newErp();
  const [a, b] = await Promise.all([erp.create('order', record(), 'm1:order'), erp.create('order', record(), 'm1:order')]);
  assert.equal(a.alreadyExisted, false);
  assert.equal(b.error, 'in_progress');
  assert.equal(erp.records.length, 1);
});

test('a key is forgotten after the retention period', async () => {
  const ctx = newErp();
  await ctx.erp.create('order', record(), 'm1:order');
  ctx.clock.advance(8 * 86400000);
  const again = await ctx.erp.create('order', record(), 'm1:order');
  assert.equal(again.alreadyExisted, false);
  assert.equal(ctx.erp.records.length, 2);
});

test('a lost answer: the record is written, the caller gets a timeout, a retry finds it', async () => {
  const { erp } = newErp({ lostAnswerPercent: 100 });
  await assert.rejects(() => erp.create('order', record(), 'm1:order'), ErpTimeout);
  assert.equal(erp.records.length, 1);
  const retry = await erp.create('order', record(), 'm1:order');
  assert.equal(retry.alreadyExisted, true);
  assert.equal(erp.records.length, 1);
});

test('the rate limit answers 429 with a wait time, and clears after the wait', async () => {
  const ctx = newErp({ rateLimitPerMinute: 2 });
  await ctx.erp.create('order', record(), 'a:order');
  await ctx.erp.create('order', record({ customerPo: 'x' }), 'b:order');
  const limited = await ctx.erp.create('order', record({ customerPo: 'y' }), 'c:order');
  assert.deepEqual([limited.error, limited.status], ['rate_limited', 429]);
  ctx.clock.advance(limited.retryAfterSeconds * 1000);
  assert.equal((await ctx.erp.create('order', record({ customerPo: 'y' }), 'c:order')).alreadyExisted, false);
});

test('without keys, looking up the reference first can still double under two tries at once', async () => {
  const { erp } = newErp();
  await Promise.all([publishByReference(erp, record()), publishByReference(erp, record())]);
  assert.equal(erp.records.length, 2);
});

test('without keys, looking up the reference first works when the tries are one after the other', async () => {
  const { erp } = newErp();
  await publishByReference(erp, record());
  const second = await publishByReference(erp, record());
  assert.equal(second.alreadyExisted, true);
  assert.equal(erp.records.length, 1);
});
