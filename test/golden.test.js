import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gate, runGolden, scoreRun } from '../src/golden.js';

test('golden totals: b1 passes 9 of 13, b2 12, b3 11', async () => {
  assert.deepEqual((await runGolden('b1')).passed, 9);
  assert.deepEqual((await runGolden('b2')).passed, 12);
  assert.deepEqual((await runGolden('b3')).passed, 11);
  assert.equal((await runGolden('b2')).total, 13);
});

test('b2 fails only the body-only inquiry', async () => {
  const failed = (await runGolden('b2')).cases.filter((c) => !c.pass).map((c) => c.id);
  assert.deepEqual(failed, ['02-inquiry-body-only']);
});

test('b3 fixes the inquiry and breaks the two body-and-attachment cases', async () => {
  const b2 = await runGolden('b2');
  const b3 = await runGolden('b3');
  const broken = b3.cases.filter((c, i) => !c.pass && b2.cases[i].pass).map((c) => c.id);
  assert.deepEqual(broken, ['05-body-attachment-quantity', '06-body-attachment-date']);
  assert.equal(b3.cases.find((c) => c.id === '02-inquiry-body-only').pass, true);
});

test('scores are kept per field: one wrong delivery date is one wrong field', () => {
  const ctx = { erp: { records: [{ deliveryDate: '2026-03-20', total: 5 }] } };
  const run = { route: 'published', facts: {} };
  const fields = scoreRun(ctx, run, { route: 'published', record: { deliveryDate: '2026-03-13', total: 5 } });
  assert.deepEqual(fields, { route: true, deliveryDate: false, total: true });
});

test('a desk case is scored on the exact set of failed rule names', () => {
  const run = { route: 'desk', facts: { rules: [{ name: 'a', ok: false }, { name: 'b', ok: true }, { name: 'c', ok: false }] } };
  assert.equal(scoreRun({}, run, { route: 'desk', rules: ['c', 'a'] }).rules, true);
  assert.equal(scoreRun({}, run, { route: 'desk', rules: ['a'] }).rules, false);
});

test('the gate refuses b3 against live b2 and names the broken cases', async () => {
  const verdict = await gate('b3', 'b2');
  assert.equal(verdict.allowed, false);
  assert.deepEqual(verdict.broken, ['05-body-attachment-quantity', '06-body-attachment-date']);
});

test('the gate lets b2 through against itself, and refuses a low score even with nothing broken', async () => {
  assert.equal((await gate('b2', 'b2')).allowed, true);
  const strict = await gate('b2', 'b2', 0.99);
  assert.equal(strict.allowed, false);
  assert.deepEqual(strict.broken, []);
});

test('scoring ignores the order of keys inside an object but keeps the order of lines', () => {
  const ctx = { erp: { records: [{ lines: [{ code: 'A', quantity: 1 }, { code: 'B', quantity: 2 }] }] } };
  const run = { route: 'published', facts: {} };
  const same = [{ quantity: 1, code: 'A' }, { quantity: 2, code: 'B' }];
  assert.equal(scoreRun(ctx, run, { route: 'published', record: { lines: same } }).lines, true);
  assert.equal(scoreRun(ctx, run, { route: 'published', record: { lines: [...same].reverse() } }).lines, false);
});
