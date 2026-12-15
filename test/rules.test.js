import { test } from 'node:test';
import assert from 'node:assert/strict';
import { processEmail } from '../src/engine.js';
import { email, runFixture } from '../test-support/helpers.js';

const failedRules = (run) => run.facts.rules.filter((r) => !r.ok).map((r) => r.name);

test('a clean order passes every rule', async () => {
  const { run } = await runFixture('01-clean-order.json');
  assert.equal(run.facts.rules.length, 9);
  assert.deepEqual(failedRules(run), []);
});

test('an unknown sender fails only the sender rule', async () => {
  const { run } = await runFixture('08-unknown-sender.json');
  assert.deepEqual(failedRules(run), ['sender_known']);
});

test('a price far from the catalogue price fails the price band rule', async () => {
  const { ctx } = await runFixture('01-clean-order.json');
  ctx.erp.data.catalogue.find((p) => p.code === 'NW-FIX-M8').price = 30;
  const again = await processEmail(ctx, { ...email('01-clean-order.json'), messageId: 'other@x' }, { bundle: 'b2' });
  assert.deepEqual(failedRules(again), ['prices_in_band']);
});

test('a PO row that carries the wrong PO code fails the own-PO rule when the reader checks are off', async () => {
  const { run } = await runFixture('03-po-confirmation-two-pos.json', 'b1', { readerSettings: { checks: false } });
  assert.deepEqual(failedRules(run), ['po_lines_own_po']);
});

test('a PO row that carries the wrong PO code is caught by the reader check first', async () => {
  const { run } = await runFixture('03-po-confirmation-two-pos.json', 'b1');
  assert.equal(run.route, 'handoff');
});

test('an unknown PO code fails the PO exists rule', async () => {
  const { ctx } = await runFixture('01-clean-order.json');
  ctx.erp.data.openPos = [];
  const run = await processEmail(ctx, email('04-invoice-european.json'), { bundle: 'b2' });
  assert.ok(failedRules(run).includes('po_codes_exist'));
});

test('a supplier invoice above the limit always goes to a person', async () => {
  const { run } = await runFixture('04-invoice-european.json', 'b2', {}, { review: { invoiceLimit: 1000 } });
  assert.deepEqual(failedRules(run), ['invoice_limit']);
  assert.equal(run.route, 'desk');
});

test('a date in the past fails the date rule', async () => {
  const { run } = await runFixture('01-clean-order.json', 'b2', {}, { clock: { start: '2026-04-01T09:00:00.000Z' } });
  assert.deepEqual(failedRules(run), ['dates_sensible']);
});

test('an invoice with no total cannot pass the amount limit', async () => {
  const { ctx } = await runFixture('01-clean-order.json');
  const mail = email('04-invoice-european.json');
  mail.attachments[0].text = mail.attachments[0].text.replace(/\nTotal: .*/, '');
  const run = await processEmail(ctx, { ...mail, messageId: 'no-total@x' }, { bundle: 'b2' });
  assert.ok(failedRules(run).includes('amounts_present'));
  assert.ok(failedRules(run).includes('invoice_limit'));
  assert.equal(run.route, 'desk');
});

test('an order with no unit prices goes to the desk', async () => {
  const { ctx } = await runFixture('01-clean-order.json');
  const mail = email('01-clean-order.json');
  mail.attachments[0].text = 'ORDER\nPO: BE-2231\nDelivery date: 2026-03-12\ncode | description | qty\nNW-FIX-M8 | Anchor bolt M8 box of 50 | 10';
  const run = await processEmail(ctx, { ...mail, messageId: 'no-price@x' }, { bundle: 'b2' });
  assert.deepEqual(failedRules(run), ['amounts_present']);
});
