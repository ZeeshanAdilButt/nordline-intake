# Add a document type: packing lists

This guide adds one new document type, a supplier packing list, end to end. Follow it in order. Every code block below is the exact change. After each step you can run `node --test` and `node cli.js golden b2`.

A packing list is a table of what a supplier has shipped against a PO:

```
PACKING LIST
Packing list no: PL-3301
po | code | qty | cartons
PO-7010 | NW-FIX-M8 | 500 | 10
PO-7010 | NW-FIX-M10 | 300 | 6
```

The goal: the intake reads it, checks it, and writes a `packing_list` record, or sends it to the desk with named reasons.

## The shape of the change

| Step | File | What you add |
|---|---|---|
| 1 | `src/schemas.js` | The reader's output shape, and `packing_list` in the kind list. |
| 2 | `prompts/read_packing/v1.md` | The reader prompt. |
| 3 | `src/models/standin.js` | A reader for the stand-in, and the title the kind box looks for. |
| 4 | `src/boxes/read.js`, `src/boxes/index.js` | A record builder and the box. |
| 5 | `workflow.json` | The box and four edges. |
| 6 | `src/boxes/who.js` | A packing list comes from a supplier. |
| 7 | `src/boxes/checks.js` | Which cells the reader's values must equal. |
| 8 | `src/boxes/rules.js` | The rules for the type. |
| 9 | `src/boxes/publish.js` | What the ERP record looks like. |
| 10 | `bundles.json` | A prompt version in every bundle. |
| 11 | `fixtures/`, `golden/`, `test/` | An email, a golden case, tests. |

The names must agree across the steps. The reader's lines carry `quote`, `poCode`, `code`, `quantity` and `cartons`. The record keeps the same names. The checks compare them with the cells `po`, `code`, `qty` and `cartons`. The rules read `poCode` and `quote`. If a name differs anywhere, the type will fail in a confusing way.

## Step 1: the contract

In `src/schemas.js`, add the line shape above `export const schemas`:

```js
const packingLine = {
  type: 'object',
  required: ['quote', 'poCode', 'code', 'quantity', 'cartons'],
  additionalProperties: false,
  properties: { quote: str, poCode: str, code: str, quantity: num, cartons: num },
};
```

Inside `schemas`, add:

```js
  packingRead: {
    type: 'object',
    required: ['packingNo', 'lines'],
    additionalProperties: false,
    properties: { packingNo: strOrNull, lines: { type: 'array', items: packingLine } },
  },
```

In `kindOut`, add `'packing_list'` to the `enum` list of `kind`.

`additionalProperties: false` matters. It is what refuses a field the model was not asked for.

## Step 2: the prompt

Make `prompts/read_packing/v1.md`:

```
# Read packing list box, version 1

Read a supplier packing list. One line per table row, quoted exactly. Use null for anything that is not in the document. JSON only.

## Rules

- [row-po] Each row has its own PO code.
- [quote-rows] Quote every table row.
```

## Step 3: teach the stand-in

The stand-in reads only the rule tags. In `src/models/standin.js`:

1. Add this function above `readInvoice`:

```js
function readPacking(email, tags, feedback) {
  const num = numberReader(tags, feedback);
  const text = attachmentOf(email) ? attachmentOf(email).text : email.body;
  const no = text.match(/^\s*Packing list no:\s*(.+?)\s*$/im);
  return {
    packingNo: no ? no[1] : null,
    lines: tableRows(text).rows.slice(0, MAX_ROWS).map(({ quote, cells }) => ({
      quote, poCode: cells.po, code: cells.code, quantity: num(cells.qty), cartons: num(cells.cartons),
    })),
  };
}
```

2. In `createStandin`, change the `readers` table to `{ read_order: readOrder, read_po: readPo, read_invoice: readInvoice, read_packing: readPacking }`.
3. In `kindBox`, add a line to the chain that reads the attachment title, after the `INVOICE` line:

```js
    : first.match(/^\s*PACKING LIST\b/i) ? 'packing_list'
```

## Step 4: the reader box and the record

In `src/boxes/read.js`, add before the line `recordBuilders.inquiry = recordBuilders.order;`:

```js
recordBuilders.packing_list = (run, out) => ({
  recordType: 'packing_list', supplierId: run.facts.sender.partyId, packingNo: out.packingNo, lines: out.lines,
});
```

and at the bottom add `export const readPacking = runReader;`.

In `src/boxes/index.js`, change the first import from `read.js` to include `readPacking`, and add `readPacking` to the `boxes` object.

## Step 5: the workflow

In `workflow.json`, add the box:

```json
"read_packing": {
  "kind": "reader", "impl": "readPacking",
  "settings": { "tries": 3, "timeoutMs": 2000, "prompt": "read_packing", "feedback": "all" },
  "input": "emailIn", "output": "packingRead"
}
```

and four edges:

```json
"kind.packing_list": "who",
"who.packing_list": "read_packing",
"read_packing.ok": "check",
"read_packing.failed": "handoff"
```

An edge name is `box.outcome`. If an outcome has no edge, the run ends.

## Step 6: who sends it

In `src/boxes/who.js`, change the list of kinds that come from a supplier:

```js
export const SUPPLIER_KINDS = ['invoice', 'po_confirmation', 'packing_list'];
```

Without this the `who` box looks in the customers, finds no sender, and every packing list goes to the desk as an unknown sender.

## Step 7: the checks

The reader check compares each value with the cell of the row it quoted. In `src/boxes/checks.js`:

- In `FIELD_CELLS`, add `cartons: 'cartons'`.
- In `NUMBER_COLUMNS`, add `'cartons'`, so the cell is parsed as a number.
- In `TEXT_FIELDS`, add `'packingNo'`, so a packing number that is not in the document must be null.

## Step 8: the rules

In `src/boxes/rules.js`, add an entry to `rulesFor`:

```js
  packing_list: (ctx, run) => [senderKnown(run), noInjection(run), quantitiesPositive(run), poCodesExist(ctx, run), poLinesOwnPo(run)],
```

Each rule is a function over facts that returns `{ name, ok, detail }`. Reuse the ones that fit. Write a new one when the type has its own rule, for example "shipped quantity is not above what was ordered".

## Step 9: the ERP record

In `src/boxes/publish.js`, add after `erpRecords.inquiry = erpRecords.order;` (or before it, anywhere after `erpRecords` is defined):

```js
erpRecords.packing_list = (run) => ({
  recordType: 'packing_list', supplierId: run.record.supplierId, packingNo: run.record.packingNo,
  lines: run.record.lines.map((l) => ({ poCode: l.poCode, code: l.code, quantity: l.quantity, cartons: l.cartons })),
});
```

The idempotency key is made for you from the message id and the record type.

## Step 10: the bundles

A bundle freezes one prompt version per model box. In each of the three bundles in `bundles.json`, add `"read_packing": "v1"` to `prompts`.

## Step 11: prove it

1. Add `fixtures/emails/16-packing-list.json`. Copy another fixture. The sender is `dispatch@nordic-fixings.example`, the supplier with the open PO `PO-7010`. The attachment is the packing list at the top of this guide.
2. Run it: `node cli.js run fixtures/emails/16-packing-list.json`. You should see `read_packing` and a record at the end.
3. Add a golden case to `golden/cases.json` with the expected record. Every bundle is now scored on 14 cases. The tests in `test/golden.test.js` check 9, 12 and 11 passes out of 13: update them to 10, 13 and 12 out of 14.
4. Add one golden case per failure you care about: a PO code that does not exist, a row that carries another row's PO code, a quantity of zero.
5. Add tests in `test/`: one for the reader (use `runFixture` from `test-support/helpers.js`) and one per new rule.
6. Think about the attack. A packing list is text from outside. Where would an instruction hide in it? Which rule would stop it, and which box should never see it?

When `node --test` passes and `node cli.js gate b2` allows the bundle, the type is done.
