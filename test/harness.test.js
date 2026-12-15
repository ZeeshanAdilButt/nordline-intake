import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callModelBox } from '../src/harness.js';
import { createContext } from '../src/context.js';
import { fakeModel } from '../test-support/helpers.js';

const outputSchema = { type: 'object', required: ['n'], additionalProperties: false, properties: { n: { type: 'number' } } };
const inputSchema = { type: 'object', required: ['q'] };
const newRun = () => ({ id: 'run-test', cost: 0, boxes: {} });

function spec(overrides = {}) {
  return {
    name: 'demo', settings: { tries: 3, timeoutMs: 200, feedback: 'all' }, prompt: '## Rules', input: { q: 1 },
    inputSchema, outputSchema, extraChecks: (out) => (out.n > 5 ? [] : ['n must be above 5.']), ...overrides,
  };
}

test('a good first answer is accepted on try 1', async () => {
  const ctx = createContext({ model: fakeModel([{ n: 9 }]) });
  const result = await callModelBox(ctx, newRun(), spec());
  assert.equal(result.ok, true);
  assert.equal(result.attempts, 1);
});

test('a retry sends the specific problems back as feedback', async () => {
  const model = fakeModel([{ n: 1 }, { n: 9 }]);
  const result = await callModelBox(createContext({ model }), newRun(), spec());
  assert.equal(result.ok, true);
  assert.equal(result.attempts, 2);
  assert.deepEqual(model.requests[1].feedback, ['n must be above 5.']);
});

test('it stops after the last try and does not guess', async () => {
  const model = fakeModel([{ n: 1 }]);
  const result = await callModelBox(createContext({ model }), newRun(), spec());
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'out_of_tries');
  assert.equal(model.requests.length, 3);
});

test('schema problems are always sent back, business problems only when the bundle allows it', async () => {
  const blind = fakeModel([{ n: 1 }, { n: 1, extra: true }, { n: 9 }]);
  await callModelBox(createContext({ model: blind }), newRun(), spec({ settings: { tries: 3, timeoutMs: 200, feedback: 'schema' } }));
  assert.deepEqual(blind.requests[1].feedback, []);
  assert.deepEqual(blind.requests[2].feedback, ['answer.extra is not allowed.']);
});

test('a bad input is refused before the model is called', async () => {
  const model = fakeModel([{ n: 9 }]);
  const result = await callModelBox(createContext({ model }), newRun(), spec({ input: {} }));
  assert.equal(result.reason, 'bad_input');
  assert.equal(model.requests.length, 0);
});

test('a slow model times out and the try counts', async () => {
  const slow = { async complete() { await new Promise((r) => setTimeout(r, 100)); return { output: { n: 9 }, cost: 0 }; } };
  const result = await callModelBox(createContext({ model: slow }), newRun(), spec({ settings: { tries: 2, timeoutMs: 10, feedback: 'all' } }));
  assert.equal(result.ok, false);
  assert.match(result.tries[0].problems[0], /timed out/);
});

test('a run over its budget stops at once', async () => {
  const ctx = createContext({ model: fakeModel([{ n: 1 }], 0.4), config: { budget: { perRun: 0.5 } } });
  const result = await callModelBox(ctx, newRun(), spec());
  assert.equal(result.reason, 'over_budget');
  assert.equal(result.attempts, 2);
});

test('a timed-out call is aborted, its cost is unknown, and it counts against the budget at its maximum', async () => {
  let aborted = false;
  const slow = {
    async complete({ signal }) {
      signal.addEventListener('abort', () => { aborted = true; });
      await new Promise((r) => setTimeout(r, 60));
      return { output: { n: 9 }, cost: 0.01 };
    },
  };
  const ctx = createContext({ model: slow, config: { budget: { unknownCallCost: 0.3, perRun: 0.5 } } });
  const run = newRun();
  const result = await callModelBox(ctx, run, spec({ settings: { tries: 2, timeoutMs: 10, feedback: 'all' } }));
  assert.equal(aborted, true);
  assert.equal(result.tries[0].costUnknown, true);
  assert.equal(result.tries[0].cost, null);
  assert.equal(run.cost, 0.6);
  assert.equal(result.reason, 'over_budget');
});
