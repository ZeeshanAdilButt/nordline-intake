import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createContext } from '../src/context.js';
import { processEmail, resume } from '../src/engine.js';
import { email, runFixture } from '../test-support/helpers.js';

test('the engine follows the edges and publishes a clean order', async () => {
  const { ctx, run } = await runFixture('01-clean-order.json');
  assert.deepEqual(run.trace.map((s) => s.box), ['screen', 'kind', 'who', 'read_order', 'match', 'check', 'publish']);
  assert.equal(run.route, 'published');
  assert.equal(ctx.erp.records.length, 1);
});

test('an automatic reply is dropped at the screen and recorded for billing', async () => {
  const { ctx, run } = await runFixture('14-auto-reply.json');
  assert.deepEqual(run.trace.map((s) => s.box), ['screen', 'skip']);
  assert.equal(run.route, 'skipped');
  assert.ok(ctx.log.events.some((e) => e.type === 'skip.recorded' && e.reason === 'auto_reply'));
});

test('instruction-like text is flagged by the screen and never obeyed: the changed price is caught by the reader check', async () => {
  const { run } = await runFixture('11-injection.json');
  assert.equal(run.facts.injection, true);
  assert.equal(run.route, 'handoff');
});

test('with the reader checks off, the rules still send the injected price to the desk', async () => {
  const { run } = await runFixture('11-injection.json', 'b2', { readerSettings: { checks: false } });
  assert.equal(run.route, 'desk');
  assert.deepEqual(run.facts.rules.filter((r) => !r.ok).map((r) => r.name), ['no_injection', 'prices_positive']);
});

test('a run pauses at the desk, and resume carries on without redoing earlier boxes', async () => {
  const ctx = createContext();
  let calls = 0;
  const inner = ctx.model.complete;
  ctx.model.complete = (request) => { calls++; return inner(request); };
  const run = await processEmail(ctx, email('08-unknown-sender.json'), { bundle: 'b2' });
  assert.equal(run.status, 'paused');
  assert.equal(ctx.erp.records.length, 0);
  const callsBefore = calls;
  const done = await resume(ctx, run.id, { approve: true, fixes: {} });
  assert.equal(calls, callsBefore);
  assert.equal(done.route, 'published');
  assert.equal(ctx.erp.records.length, 1);
  assert.equal(done.viaPerson, true);
});

test('a person can fix a field when approving', async () => {
  const ctx = createContext();
  const run = await processEmail(ctx, email('08-unknown-sender.json'), { bundle: 'b2' });
  await resume(ctx, run.id, { approve: true, fixes: { deliveryDate: '2026-03-11', 'lines.0.quantity': '120' } });
  assert.equal(ctx.erp.records[0].deliveryDate, '2026-03-11');
  assert.equal(ctx.erp.records[0].lines[0].quantity, 120);
});

test('a person can reject, and nothing is written', async () => {
  const ctx = createContext();
  const run = await processEmail(ctx, email('07-unknown-product.json'), { bundle: 'b2' });
  const done = await resume(ctx, run.id, { approve: false });
  assert.equal(done.route, 'rejected');
  assert.equal(ctx.erp.records.length, 0);
});

test('a reader that gives up sends the email to a handoff, and a handoff cannot be approved', async () => {
  const ctx = createContext();
  const run = await processEmail(ctx, email('13-very-long-sheet.json'), { bundle: 'b2' });
  assert.equal(run.route, 'handoff');
  assert.equal(run.boxes.read_order.attempts, 3);
  await assert.rejects(() => resume(ctx, run.id, { approve: true }), /no record to approve/);
});

test('the run is logged with its bundle and the prompt version of every model box', async () => {
  const { ctx } = await runFixture('01-clean-order.json', 'b3');
  const end = ctx.log.events.find((e) => e.type === 'run.end');
  assert.equal(end.bundle, 'b3');
  assert.equal(end.versions.read_order, 'v3');
  assert.equal(end.versions.read_po, 'v2');
});

test('an unknown bundle is an error', async () => {
  await assert.rejects(() => processEmail(createContext(), email('01-clean-order.json'), { bundle: 'b9' }), /no bundle called "b9"/);
});

test('a bundle with no prompt version for a box sends the email to a person with a clear reason', async () => {
  const ctx = createContext();
  ctx.bundles.bundles.b2 = { ...ctx.bundles.bundles.b2, prompts: { kind: 'v1' } };
  const run = await processEmail(ctx, email('01-clean-order.json'), { bundle: 'b2' });
  assert.equal(run.route, 'handoff');
  assert.match(run.facts.handoff.problems[0], /bundle b2 has no prompt version for read_order/);
});
