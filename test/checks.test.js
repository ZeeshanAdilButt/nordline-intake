import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkRead } from '../src/boxes/checks.js';
import { parseNumber } from '../src/document.js';

const text = 'ORDER\nPO: A-1\ncode | description | qty | unit_price | line_total\nX | Thing | 2 | 1.50 | 3.00\nY | Other | 1 | 4.00 | 4.00\nTotal: 7.00';
const line = (quote, over = {}) => ({ quote, code: 'X', description: 'd', quantity: 2, unitPrice: 1.5, lineTotal: 3, ...over });
const good = () => ({
  customerPo: 'A-1', deliveryDate: null, total: 7,
  lines: [line('X | Thing | 2 | 1.50 | 3.00'), line('Y | Other | 1 | 4.00 | 4.00', { code: 'Y', quantity: 1, unitPrice: 4, lineTotal: 4 })],
});

test('a correct answer has no problems', () => {
  assert.deepEqual(checkRead({ text, answer: good() }), []);
});

test('a missing row is named by its number', () => {
  const answer = good();
  answer.lines.pop();
  answer.total = 3;
  assert.deepEqual(checkRead({ text, answer }), ['Row 2 of the document is missing from your answer.']);
});

test('a row count that differs without a missing row is reported', () => {
  const answer = good();
  answer.lines.push(answer.lines[0]);
  answer.total = 10;
  assert.match(checkRead({ text, answer })[0], /Your answer has 3 rows but the document has 2/);
});

test('a quote that is not in the document is reported', () => {
  const answer = good();
  answer.lines[1].quote = 'Y | Other | 1 | 9.99 | 9.99';
  assert.ok(checkRead({ text, answer }).some((p) => p.includes('quote for row 2')));
});

test('a line total that is not quantity times price is reported', () => {
  const answer = good();
  answer.lines[0].lineTotal = 3.5;
  assert.ok(checkRead({ text, answer }).some((p) => p.includes('Row 1: quantity 2 times unit price 1.5 is 3')));
});

test('a grand total that does not add up is reported, to the cent', () => {
  const answer = good();
  answer.total = 7.01;
  assert.deepEqual(checkRead({ text, answer }), ['Your line totals add up to 7, but your total is 7.01.']);
});

test('a value that is not in the document must be null', () => {
  const answer = good();
  answer.customerPo = 'Z-99';
  assert.match(checkRead({ text, answer })[0], /customerPo "Z-99" does not appear in the document/);
});

test('a document with a comma format gets the comma hint when numbers are wrong', () => {
  const euro = 'INVOICE\ndescription | qty | unit_price | line_total\nA | 4 | 1,50 | 6,00\nTotal: 1.234,56';
  const answer = { total: 1.23, lines: [{ quote: 'A | 4 | 1,50 | 6,00', description: 'A', quantity: 4, unitPrice: 1, lineTotal: 6 }] };
  const problems = checkRead({ text: euro, format: 'comma', answer });
  assert.ok(problems.some((p) => p.startsWith('The document uses a comma for decimals')));
});

test('a number that does not parse in the declared format is a problem', () => {
  const bad = 'INVOICE\ndescription | qty | unit_price | line_total\nA | 4 | 1,5,0 | 6,00';
  const answer = { total: null, lines: [{ quote: 'A | 4 | 1,5,0 | 6,00', description: 'A', quantity: 4, unitPrice: 1.5, lineTotal: 6 }] };
  assert.ok(checkRead({ text: bad, format: 'comma', answer }).some((p) => p.includes('"1,5,0" is not a number')));
});

test('numbers parse in the declared format only', () => {
  assert.equal(parseNumber('1.234,56', 'comma'), 1234.56);
  assert.equal(parseNumber('1,234.56', 'point'), 1234.56);
  assert.equal(parseNumber('1.234,56', 'point'), null);
  assert.equal(parseNumber('12,50', 'comma'), 12.5);
});

test('a changed quantity with recalculated totals is caught against the quoted row', () => {
  const answer = good();
  answer.lines[0] = line('X | Thing | 2 | 1.50 | 3.00', { quantity: 20, lineTotal: 30 });
  answer.total = 34;
  const problems = checkRead({ text, answer });
  assert.equal(problems[0], 'Row 1: your quantity 20 does not match the number 2 in the row you quoted.');
});

test('a changed unit price or code is caught against the quoted row', () => {
  const answer = good();
  answer.lines[1] = line('Y | Other | 1 | 4.00 | 4.00', { code: 'Z', quantity: 1, unitPrice: 0, lineTotal: 0 });
  answer.total = 3;
  const problems = checkRead({ text, answer });
  assert.ok(problems.some((p) => p.includes('Row 2: your code Z does not match the code Y')));
  assert.ok(problems.some((p) => p.includes('Row 2: your unitPrice 0 does not match the number 4')));
});

test('row values are compared in the document format', () => {
  const euro = 'INVOICE\ndescription | qty | unit_price | line_total\nA | 4 | 1.234,50 | 4.938,00';
  const answer = { total: null, lines: [{ quote: 'A | 4 | 1.234,50 | 4.938,00', description: 'A', quantity: 4, unitPrice: 1234.5, lineTotal: 4938 }] };
  assert.deepEqual(checkRead({ text: euro, format: 'comma', answer }), []);
});
