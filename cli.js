#!/usr/bin/env node
// The command line. Run "node cli.js" with no arguments to see the commands.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { saveLabels } from './src/bundles.js';
import { createContext, resetData, ROOT } from './src/context.js';
import { runDemo, scenarios } from './src/demo.js';
import { processEmail, resume } from './src/engine.js';
import { gate, runGolden } from './src/golden.js';
import { canaryDecision, computeMetrics, formatMetrics, readEvents } from './src/metrics.js';
import { formatSummary, formatTrace } from './src/report.js';
import { simulate } from './src/simulate.js';

const DATA = join(ROOT, 'data');

const HELP = `nordline-intake: emails in, checked records out. Everything here uses a stand-in model.

  run <email-file> [--bundle b2] [--naive] [--lost-answer] [--real]
  review list
  review approve <id> [--set field=value ...]
  review reject <id>
  golden <bundle>
  gate <candidate> [--min 0.9]
  label <label> <bundle|none> [--split 20]
  simulate [--days 1] [--per-day 63] [--seed 7]
  metrics
  canary-decision
  demo <${Object.keys(scenarios).join('|')}>
  reset`;

// Splits arguments into words, --flags with a value, and repeated --set pairs.
function parseArgs(args) {
  const parsed = { words: [], flags: {}, sets: {} };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--set') {
      const [path, ...value] = args[++i].split('=');
      parsed.sets[path] = value.join('=');
    } else if (args[i].startsWith('--')) {
      const next = args[i + 1];
      const hasValue = next !== undefined && !next.startsWith('--');
      parsed.flags[args[i].slice(2)] = hasValue ? args[++i] : true;
    } else parsed.words.push(args[i]);
  }
  return parsed;
}

async function run({ words, flags }) {
  const options = { bundle: flags.bundle, naive: Boolean(flags.naive) };
  const config = flags['lost-answer'] ? { erp: { chaos: { lostAnswerPercent: 100 } } } : {};
  let model;
  if (flags.real) {
    const { createAnthropic } = await import('./src/models/anthropic.js');
    const pricePerMillion = { input: Number(process.env.NORDLINE_PRICE_INPUT), output: Number(process.env.NORDLINE_PRICE_OUTPUT) };
    model = createAnthropic({ apiKey: process.env.ANTHROPIC_API_KEY, model: process.env.NORDLINE_MODEL, pricePerMillion });
  }
  const ctx = createContext({ dataDir: DATA, config, model });
  const email = JSON.parse(readFileSync(resolve(words[0]), 'utf8'));
  const result = await processEmail(ctx, email, options);
  ctx.save();
  console.log([`${result.id} on bundle ${result.bundle}`, ...formatTrace(result), ...formatSummary(result, ctx)].join('\n'));
}

async function review({ words, sets }) {
  const ctx = createContext({ dataDir: DATA });
  const [action, id] = words;
  if (action === 'list') {
    const open = ctx.review.open();
    console.log(open.length ? open.map((i) => `${i.id}  ${i.kind}  run ${i.runId}  ${i.subject}\n    ${i.failed.map((f) => `${f.name}: ${f.detail}`).join('\n    ')}`).join('\n') : 'Nothing is waiting.');
    return;
  }
  const item = ctx.review.get(id);
  if (!item || !['approve', 'reject'].includes(action)) throw new Error('Use: review list | review approve <id> [--set field=value] | review reject <id>');
  const result = await resume(ctx, item.runId, { approve: action === 'approve', fixes: sets });
  ctx.save();
  console.log([`${item.id} ${item.status}`, ...formatTrace(result).slice(-3)].join('\n'));
}

async function golden({ words }) {
  const result = await runGolden(words[0]);
  for (const c of result.cases) console.log(`${c.pass ? 'pass' : 'FAIL'}  ${c.id}${c.pass ? '' : `  (wrong: ${c.failedFields.join(', ')})`}`);
  console.log(`${result.bundle}: ${result.passed} of ${result.total} cases pass`);
}

async function gateCommand({ words, flags }) {
  const ctx = createContext({ dataDir: DATA });
  const live = ctx.bundles.labels.live;
  const verdict = await gate(words[0], live, flags.min ? Number(flags.min) : 0.9);
  console.log(`${words[0]}: ${verdict.candidate.passed} of ${verdict.candidate.total} cases pass; live ${live}: ${verdict.live.passed} of ${verdict.live.total}`);
  console.log(verdict.allowed ? `gate: ${words[0]} may go ahead` : `gate: ${words[0]} is refused`);
  verdict.reasons.forEach((reason) => console.log(`  - ${reason}`));
  if (!verdict.allowed) process.exitCode = 1;
}

function label({ words, flags }) {
  const ctx = createContext({ dataDir: DATA });
  const [name, bundle] = words;
  if (bundle !== 'none' && !ctx.bundles.bundles[bundle]) throw new Error(`There is no bundle called "${bundle}".`);
  if (bundle === 'none' && name === 'live') throw new Error('The live label must point at a bundle.');
  const labels = { ...ctx.bundles.labels, [name]: bundle === 'none' ? null : bundle };
  if (flags.split) labels.splitPercent = Number(flags.split);
  saveLabels(DATA, labels);
  console.log(`labels now: ${JSON.stringify(labels)}`);
}

async function simulateCommand({ flags }) {
  const ctx = createContext({ dataDir: DATA });
  const { summary } = await simulate(ctx, { days: Number(flags.days || 1), perDay: Number(flags['per-day'] || 63), seed: Number(flags.seed || 7) });
  ctx.save();
  console.log(`${summary.emails} emails: ${JSON.stringify(summary.routes)}`);
}

function metricsCommand(decide) {
  const ctx = createContext({ dataDir: DATA });
  const metrics = computeMetrics(readEvents(join(DATA, 'runs.jsonl')), ctx.config.canary.minRunsPerBundle);
  if (!decide) return console.log(formatMetrics(metrics).join('\n'));
  const decision = canaryDecision(metrics, ctx.bundles.labels, ctx.config.canary.plan);
  console.log([`canary decision: ${decision.decision}`, ...decision.reasons.map((r) => `  - ${r}`)].join('\n'));
}

const commands = {
  run, review, golden, gate: gateCommand, label, simulate: simulateCommand,
  metrics: () => metricsCommand(false),
  'canary-decision': () => metricsCommand(true),
  demo: async ({ words }) => console.log((await runDemo(words[0])).join('\n')),
  reset: () => { resetData(DATA); console.log('data/ is empty.'); },
};

const [name, ...rest] = process.argv.slice(2);
if (!commands[name]) {
  console.log(HELP);
} else {
  try {
    await commands[name](parseArgs(rest));
  } catch (error) {
    console.error(`Error: ${error.message}`);
    process.exitCode = 1;
  }
}
