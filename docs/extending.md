# Add a document type: packing lists

This guide adds one new document type, a supplier packing list, end to end. Follow the steps in order. Every code block is the exact change. Every step leaves the repo runnable, and each step ends with the command that proves it.

A packing list is a table of what a supplier has shipped against a PO:

```
PACKING LIST
Packing list no: PL-3301
po | code | qty | cartons
PO-7010 | NW-FIX-M8 | 500 | 10
PO-7010 | NW-FIX-M10 | 300 | 6
```

The goal: the intake reads it, checks it, and writes a `packing_list` record, or sends it to the desk with named reasons. You will ship it the way you would ship any change: as a new candidate bundle, `b4`, that you compare with the live bundle `b2` before it takes any mail.

## The steps

| Step | Title | File |
|---|---|---|
| 1 | The example email | `fixtures/emails/` |
| 2 | The contract | `src/schemas.js` |
| 3 | The prompt | `prompts/read_packing/v1.md` |
| 4 | The stand-in reader | `src/models/standin.js` |
| 5 | The checks | `src/boxes/checks.js` |
| 6 | The rules | `src/boxes/rules.js` |
| 7 | The ERP record | `src/boxes/publish.js` |
| 8 | The reader box and the record builder | `src/boxes/read.js`, `src/boxes/index.js` |
| 9 | Who sends it | `src/boxes/who.js` |
| 10 | Wire it into the workflow | `workflow.json`, `src/models/standin.js` |
| 11 | A candidate bundle, b4 | `bundles.json` |
| 12 | Prove it, compare it, ship it | `golden/`, `test/` |

The names must agree across the steps. The reader's lines carry `quote`, `poCode`, `code`, `quantity` and `cartons`. The record keeps the same names. The checks compare them with the cells `po`, `code`, `qty` and `cartons`. The rules read `poCode` and `quote`. If a name differs anywhere, the type fails in a confusing way.

Steps 2 to 9 add code that nothing can reach yet, so the run is not changed by them. Step 10 connects it. Until step 11, a packing list on any existing bundle goes to a person with the reason "bundle b2 has no prompt version for read_packing".

## Step 1: the example email

Make `fixtures/emails/16-packing-list.json`. Copy another fixture and change it:

```json
{
  "messageId": "msg-0016@nordic-fixings.example",
  "mailbox": "purchasing@nordline.example",
  "from": "Dispatch <dispatch@nordic-fixings.example>",
  "subject": "Packing list PL-3301",
  "body": "Goods are on the way. Packing list attached.",
  "attachments": [
    {
      "name": "PL-3301.txt",
      "type": "text/plain",
      "text": "PACKING LIST\nPacking list no: PL-3301\npo | code | qty | cartons\nPO-7010 | NW-FIX-M8 | 500 | 10\nPO-7010 | NW-FIX-M10 | 300 | 6"
    }
  ]
}
```

`nordic-fixings.example` is the supplier with the open PO `PO-7010`. Do not run this email yet.

Proof: `node --test` passes. Nothing uses the file.

## Step 2: the contract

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

Proof: `node --test` passes.

## Step 3: the prompt

Make `prompts/read_packing/v1.md`:

```
# Read packing list box, version 1

Read a supplier packing list. One line per table row, quoted exactly. Use null for anything that is not in the document. JSON only.

## Rules

- [row-po] Each row has its own PO code.
- [quote-rows] Quote every table row.
```

Proof: `node --test` passes.

## Step 4: the stand-in reader

The stand-in reads only the rule tags. In `src/models/standin.js`, add this function above `readInvoice`:

```js
function readPacking(email, tags, feedback) {
  const text = attachmentOf(email) ? attachmentOf(email).text : email.body;
  const num = numberReader(tags, feedback, text);
  const no = text.match(/^\s*Packing list no:\s*(.+?)\s*$/im);
  return {
    packingNo: no ? no[1] : null,
    lines: tableRows(text).rows.slice(0, MAX_ROWS).map(({ quote, cells }) => ({
      quote, poCode: cells.po, code: cells.code, quantity: num(cells.qty), cartons: num(cells.cartons),
    })),
  };
}
```

In `createStandin`, change the `readers` table to:

```js
  const readers = { read_order: readOrder, read_po: readPo, read_invoice: readInvoice, read_packing: readPacking };
```

Proof: `node --test` passes.

## Step 5: the checks

The reader check compares each value with the cell of the row it quoted. In `src/boxes/checks.js`:

- In `FIELD_CELLS`, add `cartons: 'cartons'`.
- In `NUMBER_COLUMNS`, add `'cartons'`, so the cell is parsed as a number.
- In `TEXT_FIELDS`, add `'packingNo'`, so a packing number that is not in the document must be null.

Proof: `node --test` passes.

## Step 6: the rules

In `src/boxes/rules.js`, add an entry to `rulesFor`:

```js
  packing_list: (ctx, run) => [senderKnown(run), noInjection(run), quantitiesPositive(run), poCodesExist(ctx, run), poLinesOwnPo(run)],
```

Each rule is a function over facts that returns `{ name, ok, detail }`. Reuse the ones that fit. Write a new one when the type has its own rule, for example "shipped quantity is not above what was ordered".

Proof: `node --test` passes.

## Step 7: the ERP record

In `src/boxes/publish.js`, add this just after the line `erpRecords.inquiry = erpRecords.order;`:

```js
erpRecords.packing_list = (run) => ({
  recordType: 'packing_list', supplierId: run.record.supplierId, packingNo: run.record.packingNo,
  lines: run.record.lines.map((l) => ({ poCode: l.poCode, code: l.code, quantity: l.quantity, cartons: l.cartons })),
});
```

The idempotency key is made for you from the message id and the record type.

Proof: `node --test` passes.

## Step 8: the reader box and the record builder

In `src/boxes/read.js`, add before the line `recordBuilders.inquiry = recordBuilders.order;`:

```js
recordBuilders.packing_list = (run, out) => ({
  recordType: 'packing_list', supplierId: run.facts.sender.partyId, packingNo: out.packingNo, lines: out.lines,
});
```

and at the bottom add:

```js
export const readPacking = runReader;
```

In `src/boxes/index.js`, add `readPacking` to the import from `./read.js` and to the `boxes` object.

Proof: `node --test` passes.

## Step 9: who sends it

In `src/boxes/who.js`, change the list of kinds that come from a supplier:

```js
export const SUPPLIER_KINDS = ['invoice', 'po_confirmation', 'packing_list'];
```

Without this the `who` box looks in the customers, finds no sender, and every packing list goes to the desk as an unknown sender.

Proof: `node --test` passes.

## Step 10: wire it into the workflow

Two edits make the type reachable.

In `workflow.json`, add the box next to the other readers:

```json
"read_packing": {
  "kind": "reader", "impl": "readPacking",
  "settings": { "tries": 3, "timeoutMs": 60000, "prompt": "read_packing", "feedback": "all" },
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

In `src/models/standin.js`, in `kindBox`, add a line to the chain that reads the attachment title, right after the `INVOICE` line:

```js
    : first.match(/^\s*PACKING LIST\b/i) ? 'packing_list'
```

Proof: `node cli.js run fixtures/emails/16-packing-list.json --bundle b2`. The type is now reachable, but `b2` has no prompt for it, so the run ends at `handoff` with the problem "bundle b2 has no prompt version for read_packing." That is the right answer: no live bundle changed. Then run `node --test` and `node cli.js reset`.

## Step 11: a candidate bundle, b4

A bundle freezes one prompt version per model box. Do not edit the live bundles. Add a new bundle `b4` to `bundles.json`: a copy of `b2` plus the packing reader.

```json
    "b4": {
      "model": "standin",
      "prompts": { "kind": "v1", "read_order": "v2", "read_po": "v2", "read_invoice": "v2", "tiebreak": "v1", "read_packing": "v1" },
      "readers": { "tries": 3, "feedback": "all" }
    }
```

Put it inside `"bundles"`, after `b3` (add a comma after `b3`'s closing brace).

Proof: `node cli.js run fixtures/emails/16-packing-list.json --bundle b4` ends with `publish published` and one `packing_list` record. Then `node cli.js reset`. Existing tests do not change: `b1`, `b2` and `b3` are untouched.

## Step 12: prove it, compare it, ship it

1. Add a golden case to `golden/cases.json` (add a comma after the last case):

```json
  {
    "id": "16-packing-list",
    "email": "16-packing-list.json",
    "expect": {
      "route": "published",
      "record": {
        "recordType": "packing_list", "supplierId": "S002", "packingNo": "PL-3301",
        "lines": [
          { "poCode": "PO-7010", "code": "NW-FIX-M8", "quantity": 500, "cartons": 10 },
          { "poCode": "PO-7010", "code": "NW-FIX-M10", "quantity": 300, "cartons": 6 }
        ]
      }
    }
  }
```

2. Update the tests in `test/golden.test.js`. There are now 14 cases. The old bundles have no packing reader, so they fail the new case. Their number of passes does not change (9, 12 and 11).
   - In the first test, change the total check to `assert.equal((await runGolden('b2')).total, 14);`.
   - In `b2 fails only the body-only inquiry`, expect `['02-inquiry-body-only', '16-packing-list']` and rename the test to say that b2 fails the inquiry and the packing list.
   - In the gate test that lets `b2` through against itself, use `gate('b4', 'b2')` instead of `gate('b2', 'b2')`. Keep the strict `0.99` line as it is, but use `'b4'` there too.
3. Add tests of your own: one for the reader (use `runFixture` from `test-support/helpers.js` with bundle `'b4'`) and one per new rule. Add golden cases for the failures you care about: a PO code that does not exist, a row that carries another row's PO code, a quantity of zero.
4. Score and compare:

```
node cli.js golden b4
node cli.js gate b4
```

   `gate b4` compares `b4` with the live bundle (`b2`). It lets `b4` through when it scores at least 0.9 and breaks no case that `b2` passes. Try it with `node cli.js gate b3` to see what a refusal looks like.
5. Ship it a little at a time. Send a fifth of the mail to `b4`, then look at the numbers:

```
node cli.js label canary b4 --split 20
node cli.js simulate --days 5
node cli.js metrics
node cli.js canary-decision
```

   If the numbers are good, make it live with `node cli.js label live b4`. If they are not, roll back with `node cli.js label canary none` (stop the split) or, if it was already live, `node cli.js label live b2`. Nothing else changes: a bundle is the unit of change.
6. Think about the attack. A packing list is text from outside. Where would an instruction hide in it? Which rule would stop it, and which box should never see it?

When `node --test` passes and `node cli.js gate b4` lets the bundle through, the type is ready to ship.
