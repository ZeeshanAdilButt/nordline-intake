import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validate } from '../src/contracts.js';

const schema = {
  type: 'object',
  required: ['name', 'qty'],
  additionalProperties: false,
  properties: { name: { type: 'string' }, qty: { type: 'integer' }, note: { type: ['string', 'null'] } },
};

test('a value that fits the schema has no problems', () => {
  assert.deepEqual(validate(schema, { name: 'a', qty: 2, note: null }), []);
});

test('a missing required field is named', () => {
  assert.deepEqual(validate(schema, { name: 'a' }), ['answer.qty is missing.']);
});

test('a field that is not in the schema is refused when additionalProperties is false', () => {
  assert.deepEqual(validate(schema, { name: 'a', qty: 1, approved: true }), ['answer.approved is not allowed.']);
});

test('a wrong type is reported with the path', () => {
  assert.match(validate(schema, { name: 'a', qty: 'two' })[0], /answer\.qty must be integer but it is string/);
});

test('a number with decimals is not an integer, but is a number', () => {
  assert.equal(validate({ type: 'integer' }, 1.5).length, 1);
  assert.deepEqual(validate({ type: 'number' }, 1.5), []);
});

test('enum, minItems and items are checked', () => {
  const list = { type: 'array', minItems: 1, items: { type: 'string', enum: ['a', 'b'] } };
  assert.match(validate(list, [])[0], /at least 1/);
  assert.match(validate(list, ['a', 'c'])[0], /answer\[1\] must be one of: a, b/);
});
