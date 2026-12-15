// The engine walks workflow.json. It runs one box, follows the edge for the box's outcome,
// and stops at "end" or at a review pause. A paused run is saved. resume() loads it and
// carries on from the box after the pause, so earlier boxes are not run again.
import { assignBundle } from './bundles.js';

function newRun(ctx, email, bundleName, options) {
  const bundle = ctx.bundles.bundles[bundleName];
  if (!bundle) throw new Error(`There is no bundle called "${bundleName}".`);
  return {
    id: ctx.nextId('run'), messageId: email.messageId, bundle: bundleName, email, options,
    bundleSettings: bundle, versions: bundle.prompts, facts: {}, record: null, route: null,
    status: 'running', pausedAt: null, cost: 0, boxes: {}, tries: {}, trace: [],
    viaPerson: false, corrections: 0, publishResult: null,
  };
}

function finish(ctx, run) {
  ctx.log.emit({
    type: 'run.end', runId: run.id, messageId: run.messageId, bundle: run.bundle, route: run.route,
    status: run.status, viaPerson: run.viaPerson, corrections: run.corrections,
    cost: Math.round(run.cost * 10000) / 10000, versions: run.versions, boxes: run.boxes,
  });
  if (run.status === 'paused') ctx.saveRun(run);
}

async function walk(ctx, run, start) {
  let name = start;
  while (name && name !== 'end') {
    const box = ctx.workflow.boxes[name];
    const result = await ctx.boxes[box.impl](ctx, run, name, box);
    run.trace.push({ box: name, how: box.kind, model: Boolean(result.model), outcome: result.outcome, attempts: result.attempts || null, note: result.note || '' });
    ctx.log.emit({ type: 'box.done', runId: run.id, box: name, outcome: result.outcome, attempts: result.attempts || null });
    if (result.pause) {
      run.status = 'paused';
      run.pausedAt = name;
      break;
    }
    name = ctx.workflow.edges[`${name}.${result.outcome}`];
  }
  if (run.status !== 'paused') run.status = 'done';
  finish(ctx, run);
  return run;
}

// options: { bundle, naive, readerSettings }
export async function processEmail(ctx, email, options = {}) {
  const bundleName = options.bundle || assignBundle(ctx.bundles, email.messageId);
  const run = newRun(ctx, email, bundleName, options);
  ctx.log.emit({ type: 'run.start', runId: run.id, messageId: run.messageId, bundle: bundleName, versions: run.versions, subject: email.subject });
  return walk(ctx, run, ctx.workflow.start);
}

// Sets a value by a path like "lines.0.quantity" or "deliveryDate". Numbers stay numbers.
function setPath(record, path, text) {
  const parts = path.split('.');
  const last = parts.pop();
  const target = parts.reduce((obj, part) => obj[part], record);
  if (target === undefined) throw new Error(`There is no field "${path}" on this record.`);
  target[last] = typeof target[last] === 'number' ? Number(text) : text;
  if (last === 'code' && target.match) target.match = { status: 'matched', code: text, via: 'person', candidates: [] };
}

// decision: { approve: true, fixes: { 'lines.0.quantity': '60' } } or { approve: false }
export async function resume(ctx, runId, decision) {
  const run = ctx.loadRun(runId);
  const item = ctx.review.openFor(runId);
  if (!run || run.status !== 'paused' || !item) throw new Error(`Run ${runId} is not waiting for a person.`);
  if (decision.approve && item.kind === 'handoff') {
    throw new Error('A handoff has no record to approve. Handle the email by hand, then reject the item to close it.');
  }
  item.status = decision.approve ? 'approved' : 'rejected';
  run.status = 'running';
  if (!decision.approve) {
    run.route = 'rejected';
    run.trace.push({ box: run.pausedAt, how: 'review', model: false, outcome: 'rejected', attempts: null, note: 'closed by a person' });
    ctx.log.emit({ type: 'review.rejected', runId, item: item.id });
    return walk(ctx, run, ctx.workflow.edges[`${run.pausedAt}.rejected`] || 'end');
  }
  const fixes = Object.entries(decision.fixes || {});
  for (const [path, text] of fixes) setPath(run.record, path, text);
  run.viaPerson = true;
  run.corrections = fixes.length;
  run.trace.push({ box: run.pausedAt, how: 'review', model: false, outcome: 'approved', attempts: null, note: `${fixes.length} fix(es) by a person` });
  ctx.log.emit({ type: 'review.approved', runId, item: item.id, fixes: fixes.length });
  return walk(ctx, run, ctx.workflow.edges[`${run.pausedAt}.approved`]);
}
