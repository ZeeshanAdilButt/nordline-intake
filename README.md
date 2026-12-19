# nordline-intake

A small email intake for a made-up company, Nordline Wholesale. Emails come in. The intake sorts them, reads them, checks them, and writes a record to a pretend ERP. A person looks at anything that does not pass.

It is built for teaching. It is small (about 2,000 lines of JavaScript), it has no dependencies, and it needs no account, no key and no network.

## Quick start

You need Node.js 20 or later. Nothing else.

```
node --test
node cli.js demo clean-order
```

`npm test` and `npm run demo` do the same.

## What is real and what is pretend

- The company, customers, suppliers, products, VAT numbers and emails are all invented.
- The ERP is a stand-in. It lives in a JSON file under `data/`.
- **The model is a stand-in.** `src/models/standin.js` plays a model without keys. It is deterministic. It reacts to the prompts, but it reads only the rule tags in each prompt's `## Rules` section, for example `- [decimal-comma] ...`. A real model reads the whole prompt. The stand-in is a teaching tool, not a model, and its results say nothing about how a real model would score.
- All costs are **pretend costs** from the length of the text. They are not money.
- `src/models/anthropic.js` is an optional adapter for a real model. It is off unless you pass `--real` to the `run` command and set `ANTHROPIC_API_KEY` and `NORDLINE_MODEL`. It spends real money. The tests and the demos never call it. A real model takes seconds to answer, so every model box waits up to 60 seconds (`timeoutMs` in `workflow.json`); the stand-in answers at once. A call that times out is charged as an unknown cost (`budget.unknownCallCost` in `config.json`), so a timeout that is too short makes a run look far more expensive than it is.

## The path of one email

```
screen -> kind -> who -> read_order   -> match -> check -> publish
  |        |              read_po     -> check            |
  |        |              read_invoice-> check            +-> desk -> publish
  v        v                 (a reader that fails its last try) -> handoff
 skip     skip
```

| Box | Kind | What it does |
|---|---|---|
| `screen` | code | Drops automatic replies. Keeps the message id exactly as given. Flags text that tries to give orders to the model. Never obeys it. |
| `kind` | model | Order, inquiry, PO confirmation, invoice or irrelevant. An attachment wins over the body. |
| `who` | code | Finds the sender in the ERP by the email domain of the From address. A VAT number or a name in the text is public, so it is only a candidate: the email goes to the desk with that reason. |
| `read_order`, `read_po`, `read_invoice` | model | Read the document into a strict shape. Business checks run on the answer, including a check that each value equals the cell of the row it quotes. A failed try is retried with specific feedback, up to the bundle's `tries`. |
| `match` | code | Matches each line to the catalogue: exact code, the customer's own code, then the description. Never invents a code. |
| `tiebreak` | model | Sees only the ambiguous lines and their candidates. |
| `check` | rules | Plain code over facts. All rules must be true to publish. |
| `desk` | review | Waits for a person when a rule failed. |
| `handoff` | review | Waits for a person when a reader gave up. |
| `publish` | action | Writes one ERP record. The key is a hash of the pair `[messageId, recordType]`, so two different message ids can never share a key. |
| `skip` | action | Records an email that needs no work, for billing. |

`workflow.json` holds the boxes and the edges. `src/engine.js` walks it.

## Commands

```
node cli.js run <email-file> [--bundle b2] [--naive] [--lost-answer] [--real]
node cli.js review list
node cli.js review approve <id> [--set field=value ...]
node cli.js review reject <id>
node cli.js golden <bundle>
node cli.js gate <candidate> [--min 0.9]
node cli.js label <label> <bundle|none> [--split 20]
node cli.js simulate [--days 1] [--per-day 63] [--seed 7]
node cli.js metrics
node cli.js canary-decision
node cli.js demo <name>
node cli.js reset
```

`run`, `review`, `simulate` and `metrics` keep their state in `data/` (ignored by git). `reset` empties it. `golden`, `gate` and `demo` use memory only.

A person fixes a field with `--set`, for example `--set deliveryDate=2026-03-15` or `--set lines.0.quantity=60`. A handoff has no record to approve: handle the email by hand, then `review reject` to close it.

## The demos

Every demo is deterministic: a fixed clock, fixed ids, seeded randomness and a stand-in model. Run one twice and the output is the same.

| Demo | What it shows |
|---|---|
| `clean-order` | One email through every box to one record, and which boxes used the model. |
| `day-two` | A misread total, an unknown sender, and a duplicate message id. |
| `eu-invoice` | A valid answer with the wrong total (1.23 instead of 1.234,56). Nothing crashes. |
| `retry-with-feedback` | A retry fixed by specific feedback. A 120-row sheet that is never fixed and goes to a person. |
| `injection` | An email that tells the model to approve it. The schema refuses one trick, and the reader check catches the changed price. With the reader checks off, the rules stop it. |
| `lost-answer` | The ERP writes the record, but the answer is lost. No key: two records. With a key: one. |
| `prompt-versions` | Golden scores for three bundles, and the gate refusing b3. |
| `canary-report` | A seeded simulation with 20 percent of mail on a candidate bundle, then the numbers and the decision. |
| `monday` | One simulated Monday of 63 emails. |

## Prompt versions, bundles and the golden set

Prompts live in `prompts/<box>/vN.md`. A bundle in `bundles.json` freezes one version per model box, the model name and the reader settings. A label (`live`, `canary`) points at a bundle. Every run records its bundle and the prompt version of each model box.

| Bundle | Prompts | Reader settings |
|---|---|---|
| `b1` | all v1 | 3 tries, business problems are not sent back (blind retry) |
| `b2` | all v2 | 3 tries, all problems sent back |
| `b3` | `read_order` v3, the rest v2 | 3 tries, all problems sent back |

`golden/cases.json` has 13 emails with known right answers. Scores are kept per case and per field.

| Bundle | Passes | Notes |
|---|---|---|
| `b1` | 9 of 13 | Fails the European invoice, the messy European sheet, the multi-PO confirmation and the body-only inquiry. |
| `b2` | 12 of 13 | Fails only the body-only inquiry. |
| `b3` | 11 of 13 | Fixes the body-only inquiry. Breaks the two cases where the body and the attachment disagree. |

`node cli.js gate b3` refuses b3 against live b2 and names the broken cases.

## The ERP and the publish client

`src/erp.js` behaves like a real ERP in the ways that matter: idempotency keys (same body returns the first result, a different body is an error, a repeat while the first is running is `in_progress`), lost answers, 429 rate limits, and signed callbacks (the signature covers the timestamp, the event id and the body, and the timestamp must be a whole number). Chaos is set in `config.json` or with `--lost-answer`, and it depends on a hash of the message id, never on luck.

`publishOnce` uses the same key on every try. `publishNaive` has no key and shows two deals for one order. A new email with a new message id for the same customer order is a different key, and it does create a second record. A key protects against retries, not against a customer who sends the order twice.

## Money and the budget

- Every cost the stand-in reports is a pretend cost.
- A run has a budget and so does a day. The daily total is saved in `data/budget.json`, so the limit holds across separate commands.
- A model call that times out is aborted, but it may still have been billed. Its cost is **unknown**. It is recorded as unknown and counted against the budget at its maximum (`budget.unknownCallCost` in `config.json`), so a run of timeouts cannot spend without limit.
- The real adapter refuses to run unless you set `NORDLINE_PRICE_INPUT` and `NORDLINE_PRICE_OUTPUT` (your price per million tokens). Its cost is then an estimate from token counts, and the reports say so. It is not a bill.

## Layout

```
cli.js            the commands
workflow.json     boxes and edges
bundles.json      bundles and labels
config.json       budgets, rules, ERP behaviour, log masking, canary plan
prompts/          one folder per model box, one file per version
fixtures/         synthetic emails and the ERP seed
golden/           known-answer cases
src/              engine, harness, contracts, boxes, stand-in model, ERP, bundles, golden, metrics, simulate, demos
test/             node:test files
test-support/     helpers for the tests
docs/extending.md how to add a document type
```

## Add a document type

`docs/extending.md` walks through adding packing lists, step by step.

## Not included

A web console, a database, real mailboxes, PDF or image reading, users and sign-in, and the packing-list document type itself (that is the exercise).
