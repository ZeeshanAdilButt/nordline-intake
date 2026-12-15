import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchLine } from '../src/boxes/match.js';
import { createContext } from '../src/context.js';

const ctx = createContext();
const catalogue = ctx.erp.data.catalogue;
const settings = ctx.config.match;
const find = (line, codes = {}) => matchLine(line, catalogue, codes, settings);

test('an exact catalogue code matches', () => {
  assert.deepEqual([find({ code: 'NW-FIX-M8', description: '' }).status, find({ code: 'NW-FIX-M8', description: '' }).via], ['matched', 'exact']);
});

test("the customer's own code matches", () => {
  const result = find({ code: 'HH-KAB-15', description: '' }, { 'HH-KAB-15': 'NW-CAB-3C15' });
  assert.deepEqual([result.status, result.code, result.via], ['matched', 'NW-CAB-3C15', 'customer_code']);
});

test('a clear description matches by word overlap', () => {
  const result = find({ code: null, description: 'Claw hammer 2 kg' });
  assert.deepEqual([result.status, result.code, result.via], ['matched', 'NW-TOOL-HM2', 'description']);
});

test('two close candidates make a line ambiguous and are listed', () => {
  const result = find({ code: null, description: 'Cable 3-core 1.5 mm2' });
  assert.equal(result.status, 'ambiguous');
  assert.deepEqual(result.candidates.map((c) => c.code).sort(), ['NW-CAB-3C15', 'NW-CAB-3C25']);
});

test('more than five close candidates is no match, not a guess', () => {
  const many = Array.from({ length: 6 }, (_, i) => ({ code: `P${i}`, description: 'steel plate', price: 1 }));
  assert.equal(matchLine({ code: null, description: 'steel plate' }, many, {}, settings).status, 'no_match');
});

test('an unknown product has no match and no invented code', () => {
  const result = find({ code: 'NW-TIT-999', description: 'Titanium torque wrench' });
  assert.deepEqual([result.status, result.code], ['no_match', null]);
});
