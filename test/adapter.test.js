import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAnthropic } from '../src/models/anthropic.js';

// These tests only check that the adapter refuses to be built. They never call it.
test('the real adapter refuses to run without configured token prices', () => {
  assert.throws(() => createAnthropic({ apiKey: 'k', model: 'm' }), /token prices/);
  assert.throws(() => createAnthropic({ apiKey: 'k', model: 'm', pricePerMillion: { input: 0, output: 0 } }), /token prices/);
  assert.throws(() => createAnthropic({ apiKey: 'k', model: 'm', pricePerMillion: { input: 1 } }), /token prices/);
});

test('the real adapter refuses to run without a key or a model name', () => {
  const pricePerMillion = { input: 1, output: 2 };
  assert.throws(() => createAnthropic({ model: 'm', pricePerMillion }), /ANTHROPIC_API_KEY/);
  assert.throws(() => createAnthropic({ apiKey: 'k', pricePerMillion }), /NORDLINE_MODEL/);
});
