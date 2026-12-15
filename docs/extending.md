# Add a document type: packing lists

This guide adds one new document type, a supplier packing list, end to end. Follow it in order. After each step you can run `node --test` and `node cli.js golden b2` to see what changed.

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

A new type touches ten named places. Nothing else needs to change.

| Step | File | What you add |
|---|---|---|
| 1 | `src/schemas.js` | The output shape of the reader, `packingRead`. Add `packing_list` to the `kindOut` enum. |
| 2 | `prompts/read_packing/v1.md` | The reader prompt, with a `## Rules` section. |
| 3 | `src/models/standin.js` | A `readPacking` handler, a line in the `readers` table, and a line in the kind box for the attachment title. |
| 4 | `src/boxes/read.js` and `src/boxes/index.js` | A record builder, and the box itself. |
| 5 | `workflow.json` | The `read_packing` box and its edges. |
| 6 | `src/boxes/who.js` | Tell it that a packing list comes from a supplier. |
| 7 | `src/boxes/rules.js` | The rules for the new type. |
| 8 | `src/boxes/publish.js` | What the ERP record looks like. |
| 9 | `bundles.json` | One prompt version for `read_packing` in each bundle. |
| 10 | `fixtures/emails/`, `golden/cases.json`, `test/` | An email, a golden case and tests. |

## Step 1: the contract

In `src/schemas.js`, add a line shape and a reader shape. Copy `poLine` and `poRead` and change the fields:

```js
const packingLine = {
  type: 'object',
  required: ['quote', 'poCode', 'code', 'quantity', 'cartons'],
  additionalProperties: false,
  properties: { quote: str, poCode: str, code: str, quantity: num, cartons: num },
};
```

Then add `packingRead` to the `schemas` object with `packingNo` and `lines`. Add `'packing_list'` to the `enum` of `kindOut.kind`.

`additionalProperties: false` matters. It is what refuses a field the model was not asked for.

## Step 2: the prompt

Make `prompts/read_packing/v1.md`. Say what to read, tell the model to quote every row and to use null for anything it cannot see. End with a `## Rules` section. Each rule line starts with a tag in square brackets, for example `- [row-po] Each row has its own PO code.`

## Step 3: teach the stand-in

The stand-in reads only the tags. Open `src/models/standin.js`.

1. Write `readPacking(email, tags, feedback)`. Copy `readPo` and `readInvoice` and look at how they use `tableRows`, `headerFields` and `numberReader`. Return an object that fits `packingRead`.
2. Add `read_packing: readPacking` to the `readers` table in `createStandin`.
3. In `kindBox`, add a line for `PACKING LIST` next to the other attachment titles, so the kind box answers `packing_list`.

## Step 4: the reader box and the record

In `src/boxes/read.js`:

- Add `recordBuilders.packing_list`. It turns the reader's answer into the working record: `{ recordType, supplierId, packingNo, lines }`.
- Add `export const readPacking = runReader;`.

In `src/boxes/index.js`, import `readPacking` and add it to the `boxes` object.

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

An edge name is `box.outcome`. The engine follows it. If an outcome has no edge, the run ends.

## Step 6: who sends it

In `src/boxes/who.js`, a packing list comes from a supplier. Add `packing_list` to the list of kinds that look in `suppliers`.

## Step 7: the rules

In `src/boxes/rules.js`, add an entry to `rulesFor`:

```js
packing_list: (ctx, run) => [senderKnown(run), noInjection(run), quantitiesPositive(run), poCodesExist(ctx, run), poLinesOwnPo(run)],
```

Each rule is a function over facts that returns `{ name, ok, detail }`. Reuse the ones that fit. Write a new one when the type has its own rule, for example "shipped quantity is not above what was ordered".

## Step 8: the ERP record

In `src/boxes/publish.js`, add `erpRecords.packing_list`. It maps the working record to what the ERP stores. The key is made for you: `messageId:packing_list`.

## Step 9: the bundles

A bundle freezes one prompt version per model box. In each bundle in `bundles.json`, add `"read_packing": "v1"` to `prompts`. Without it the run has no version to load.

## Step 10: prove it

1. Add `fixtures/emails/16-packing-list.json`. Copy another fixture. The attachment starts with `PACKING LIST`. Use the supplier `nordic-fixings.example`, which has the open PO `PO-7010`.
2. Run it: `node cli.js run fixtures/emails/16-packing-list.json`. You should see `read_packing` and a record at the end.
3. Add a golden case to `golden/cases.json` with the expected record. Now every bundle is scored on 14 cases. The tests in `test/golden.test.js` check 9, 12 and 11 passes out of 13. Update them to the new numbers and run `node cli.js golden b1`, `b2` and `b3` to see them.
4. Add edge cases as golden cases, one per failure you care about: a PO code that does not exist, a row with another row's PO code, a quantity of zero.
5. Add tests in `test/`: one for the reader (use `runFixture` from `test-support/helpers.js`), one per new rule.
6. Think about the attack. A packing list is text from outside. Where would an instruction hide in it? Which of your rules would stop it, and which box should never see it?

When `node --test` passes and `node cli.js gate b2` allows the bundle, the type is done.
