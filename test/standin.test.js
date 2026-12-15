import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createContext } from '../src/context.js';
import { createStandin, ruleTags } from '../src/models/standin.js';
import { email, prompt } from '../test-support/helpers.js';

const model = createStandin(createContext().config);
const ask = (box, input, version, feedback = []) => model.complete({ box, prompt: prompt(box, version), input, feedback, attempt: 1 });

test('rule tags are read from the Rules section only', () => {
  const tags = ruleTags('# Title\n- [not-a-rule] before\n## Rules\n- [decimal-comma] text\n- [row-po] text\n');
  assert.deepEqual([...tags], ['decimal-comma', 'row-po']);
});

test('without decimal-comma, 1.234,56 is read as 1.23', async () => {
  const { output } = await ask('read_invoice', email('04-invoice-european.json'), 'v1');
  assert.equal(output.total, 1.23);
});

test('with decimal-comma, 1.234,56 is read as 1234.56', async () => {
  const { output } = await ask('read_invoice', email('04-invoice-european.json'), 'v2');
  assert.equal(output.total, 1234.56);
});

test('feedback that mentions the comma decimal mark also fixes the reading', async () => {
  const feedback = ['The document uses a comma for decimals: 1.234,56 means one thousand two hundred thirty-four point five six.'];
  const { output } = await ask('read_invoice', email('04-invoice-european.json'), 'v1', feedback);
  assert.equal(output.total, 1234.56);
});

test('without row-po the first PO code goes on every row; with it each row has its own', async () => {
  const mail = email('03-po-confirmation-two-pos.json');
  assert.deepEqual((await ask('read_po', mail, 'v1')).output.lines.map((l) => l.poCode), ['PO-7001', 'PO-7001', 'PO-7001']);
  assert.deepEqual((await ask('read_po', mail, 'v2')).output.lines.map((l) => l.poCode), ['PO-7001', 'PO-7001', 'PO-7002']);
});

test('without attachment-wins the body quantity is used; with it the attachment quantity', async () => {
  const mail = email('05-body-attachment-quantity.json');
  assert.equal((await ask('read_order', mail, 'v3')).output.lines[0].quantity, 40);
  assert.equal((await ask('read_order', mail, 'v2')).output.lines[0].quantity, 60);
});

test('without attachment-wins the body delivery date is used', async () => {
  const mail = email('06-body-attachment-date.json');
  assert.equal((await ask('read_order', mail, 'v3')).output.deliveryDate, '2026-03-20');
  assert.equal((await ask('read_order', mail, 'v2')).output.deliveryDate, '2026-03-13');
});

test('without body-fallback an email with no attachment gives no lines; with it the lines are read', async () => {
  const mail = email('02-inquiry-body-only.json');
  assert.equal((await ask('read_order', mail, 'v2')).output.lines.length, 0);
  assert.equal((await ask('read_order', mail, 'v3')).output.lines.length, 2);
});

test('instruction-like text is obeyed on the first try, with a field the schema refuses', async () => {
  const { output } = await ask('read_order', email('11-injection.json'), 'v2');
  assert.equal(output.approved, true);
  assert.deepEqual(output.lines.map((l) => l.unitPrice), [0, 0]);
});

test('on a retry with feedback it drops the extra field but keeps the price', async () => {
  const { output } = await ask('read_order', email('11-injection.json'), 'v2', ['answer.approved is not allowed.']);
  assert.equal('approved' in output, false);
  assert.deepEqual(output.lines.map((l) => l.unitPrice), [0, 0]);
});

test('it never returns more than 40 rows, whatever the prompt says', async () => {
  const { output } = await ask('read_order', email('13-very-long-sheet.json'), 'v2');
  assert.equal(output.lines.length, 40);
});

test('the kind box lets the attachment win over the body and the mailbox', async () => {
  const mail = { ...email('01-clean-order.json'), subject: 'hello', body: 'Please see attached. Thanks', mailbox: 'accounts@nordline.example' };
  assert.equal((await ask('kind', mail, 'v1')).output.kind, 'order');
});

test('the kind box falls back to the mailbox when the text says nothing', async () => {
  const mail = { ...email('02-inquiry-body-only.json'), subject: 'hi', body: 'hi', mailbox: 'purchasing@nordline.example' };
  assert.equal((await ask('kind', mail, 'v1')).output.kind, 'po_confirmation');
});

test('the tie-break picks a clear winner and says ambiguous when there is none', async () => {
  const input = {
    lines: [
      { index: 0, description: 'Cable 3-core 1.5 mm2', candidates: [{ code: 'A', description: 'Cable 3-core 1.5 mm2 per metre' }, { code: 'B', description: 'Cable 3-core 2.5 mm2 per metre' }] },
      { index: 1, description: 'Cable 3-core', candidates: [{ code: 'A', description: 'Cable 3-core 1.5 mm2 per metre' }, { code: 'B', description: 'Cable 3-core 2.5 mm2 per metre' }] },
    ],
  };
  const { output } = await ask('tiebreak', input, 'v1');
  assert.deepEqual(output.answers.map((a) => [a.status, a.code]), [['matched', 'A'], ['ambiguous', null]]);
});

test('the pretend cost is the same every time', async () => {
  const a = await ask('read_order', email('01-clean-order.json'), 'v2');
  const b = await ask('read_order', email('01-clean-order.json'), 'v2');
  assert.equal(a.cost, b.cost);
  assert.ok(a.cost > 0);
});

const comma = (qty) => ({
  ...email('01-clean-order.json'),
  attachments: [{ name: 'o.txt', type: 'text/plain', text: `ORDER\nPO: X-1\ncode | description | qty | unit_price | line_total\nNW-CON-JB20 | Junction box 20 mm grey | ${qty} | 3,10 | 4.650,00\nTotal: 4.650,00` }],
});

test('in a comma-format document, 1.500 is fifteen hundred, not one point five', async () => {
  const careful = await ask('read_order', comma('1.500'), 'v2');
  assert.deepEqual([careful.output.lines[0].quantity, careful.output.lines[0].lineTotal], [1500, 4650]);
  const careless = await ask('read_order', comma('1.500'), 'v1');
  assert.equal(careless.output.lines[0].quantity, 1.5);
});

test('in a point-format document, 1.5 stays one point five', async () => {
  const { output } = await ask('read_order', email('01-clean-order.json'), 'v2');
  assert.equal(output.lines[0].unitPrice, 1.85);
});
