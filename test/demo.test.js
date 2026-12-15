import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runDemo, scenarios } from '../src/demo.js';
import { createContext } from '../src/context.js';
import { simulate } from '../src/simulate.js';

for (const name of Object.keys(scenarios)) {
  test(`demo ${name} gives the same output twice`, async () => {
    const first = (await runDemo(name)).join('\n');
    const second = (await runDemo(name)).join('\n');
    assert.equal(first, second);
    assert.ok(first.length > 100);
  });
}

test('the clean-order demo shows which boxes used the model', async () => {
  const text = (await runDemo('clean-order')).join('\n');
  assert.match(text, /model boxes: kind, read_order/);
  assert.match(text, /1 ERP record for this email/);
});

test('an unknown demo name is an error that lists the choices', async () => {
  await assert.rejects(() => runDemo('nope'), /Choose one of: clean-order/);
});

test('the same seed gives the same simulated emails and results, a different seed does not', async () => {
  const summary = async (seed) => JSON.stringify((await simulate(createContext(), { days: 1, perDay: 30, seed })).summary);
  assert.equal(await summary(7), await summary(7));
  assert.notEqual(await summary(7), await summary(8));
});

test('the monday demo accounts for all 63 emails', async () => {
  const { summary } = await simulate(createContext(), { days: 1, perDay: 63, seed: 7 });
  assert.equal(Object.values(summary.routes).reduce((a, b) => a + b, 0), 63);
});

test('a long outcome label keeps a space before its note', async () => {
  const { formatTrace } = await import('../src/report.js');
  const line = formatTrace({ versions: {}, trace: [{ box: 'kind', model: false, outcome: 'packing_list', note: 'The attachment starts with its kind.' }] })[0];
  assert.match(line, /packing_list The attachment/);
});
