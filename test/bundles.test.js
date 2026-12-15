import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assignBundle, isCanary, loadBundles } from '../src/bundles.js';
import { ROOT } from '../src/context.js';

const ids = Array.from({ length: 2000 }, (_, i) => `msg-${i}@example.test`);

test('canary assignment is stable: the same message id always gets the same answer', () => {
  for (const id of ids.slice(0, 50)) assert.equal(isCanary(id, 20), isCanary(id, 20));
});

test('about a fifth of the message ids go to the canary at 20 percent', () => {
  const share = ids.filter((id) => isCanary(id, 20)).length / ids.length;
  assert.ok(share > 0.17 && share < 0.23, `share was ${share}`);
});

test('with no canary label everything goes to live, and with one the split applies', () => {
  const bundles = loadBundles(ROOT, null);
  assert.ok(ids.every((id) => assignBundle(bundles, id) === 'b2'));
  bundles.labels.canary = 'b3';
  const canaryCount = ids.filter((id) => assignBundle(bundles, id) === 'b3').length;
  assert.ok(canaryCount > 300 && canaryCount < 500);
});

test('a bundle freezes the prompt version of every model box', () => {
  const { bundles } = loadBundles(ROOT, null);
  assert.deepEqual(bundles.b3.prompts, { kind: 'v1', read_order: 'v3', read_po: 'v2', read_invoice: 'v2', tiebreak: 'v1' });
  assert.equal(bundles.b1.model, 'standin');
});
