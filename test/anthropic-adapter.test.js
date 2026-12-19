// The real model adapter is never called over the network here: a fake fetch stands in for the API.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createAnthropic } from '../src/models/anthropic.js';

function fakeFetch(sent, answer = { label: 'order' }) {
  return async (url, options) => {
    sent.push(JSON.parse(options.body));
    return { ok: true, json: async () => ({ content: [{ text: JSON.stringify(answer) }], usage: { input_tokens: 100, output_tokens: 10 } }) };
  };
}
const prices = { input: 1, output: 5 };

test('the box schema is written into the system message so the model knows the shape', async () => {
  const sent = [];
  const model = createAnthropic({ apiKey: 'test-key', model: 'm', fetchImpl: fakeFetch(sent), pricePerMillion: prices });
  const schema = { type: 'object', required: ['label'], additionalProperties: false, properties: { label: { type: 'string' } } };
  await model.complete({ prompt: 'Classify.', input: { subject: 's' }, feedback: [], schema });
  assert.match(sent[0].system, /"required":\["label"\]/);
  assert.match(sent[0].system, /Classify\./);
});

test('a call without a schema still works, and the cost comes from tokens and prices', async () => {
  const sent = [];
  const model = createAnthropic({ apiKey: 'test-key', model: 'm', fetchImpl: fakeFetch(sent), pricePerMillion: prices });
  const result = await model.complete({ prompt: 'Classify.', input: {}, feedback: [] });
  assert.equal(result.cost, (100 * 1 + 10 * 5) / 1e6);
  assert.doesNotMatch(sent[0].system, /schema/);
});

test('an API error says what the API answered, and a non-JSON answer shows its start', async () => {
  const failing = async () => ({ ok: false, status: 400, text: async () => '{"error":"bad request"}' });
  const m1 = createAnthropic({ apiKey: 'k', model: 'm', fetchImpl: failing, pricePerMillion: prices });
  await assert.rejects(() => m1.complete({ prompt: 'p', input: {}, feedback: [] }), /answered 400: .*bad request/);
  const chatty = async () => ({ ok: true, json: async () => ({ content: [{ text: 'Sure! Here you go.' }], usage: { input_tokens: 1, output_tokens: 1 } }) });
  const m2 = createAnthropic({ apiKey: 'k', model: 'm', fetchImpl: chatty, pricePerMillion: prices });
  await assert.rejects(() => m2.complete({ prompt: 'p', input: {}, feedback: [] }), /not one JSON object: Sure!/);
});
