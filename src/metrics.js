// Metrics from the run log, per bundle and per prompt version, and the canary decision.
// Success means "published without a person". Skipped emails are counted apart.
// All costs are pretend costs from the stand-in model.
import { existsSync, readFileSync } from 'node:fs';

export function readEvents(file) {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

// The last run.end event of each run tells how the run finished (a resumed run ends twice).
function finishedRuns(events) {
  const latest = new Map();
  for (const event of events) if (event.type === 'run.end') latest.set(event.runId, event);
  return [...latest.values()];
}

function tally() {
  return { runs: 0, success: 0, retried: 0, handoffs: 0, corrections: 0, cost: 0 };
}

function finishTally(t, minRuns) {
  const per = (n) => (t.runs ? n / t.runs : 0);
  return {
    runs: t.runs, success: t.success, successRate: per(t.success), retryRate: per(t.retried),
    handoffRate: per(t.handoffs), correctionsPerRun: per(t.corrections), costPerRun: per(t.cost),
    tooFew: t.runs < minRuns,
  };
}

export function computeMetrics(events, minRuns = 30) {
  const bundles = {};
  const versions = {};
  let skipped = 0;
  for (const run of finishedRuns(events)) {
    if (run.route === 'skipped') { skipped++; continue; }
    const success = run.route === 'published' && !run.viaPerson;
    const add = (t, retried, cost) => {
      t.runs++;
      if (success) t.success++;
      if (retried) t.retried++;
      if (run.route === 'handoff') t.handoffs++;
      t.corrections += run.corrections;
      t.cost += cost;
    };
    const used = Object.entries(run.boxes).filter(([, box]) => box.model);
    add(bundles[run.bundle] ||= tally(), used.some(([, box]) => box.attempts > 1), run.cost);
    for (const [name, box] of used) add(versions[`${name}@${run.versions[name]}`] ||= tally(), box.attempts > 1, box.cost);
  }
  const finish = (group) => Object.fromEntries(Object.entries(group).sort().map(([k, t]) => [k, finishTally(t, minRuns)]));
  return { skipped, minRuns, byBundle: finish(bundles), byVersion: finish(versions) };
}

const pct = (n) => `${(n * 100).toFixed(1)}%`;

function table(title, group) {
  const rows = Object.entries(group).map(([name, m]) => [
    name, String(m.runs), pct(m.successRate), pct(m.retryRate), m.correctionsPerRun.toFixed(2), m.costPerRun.toFixed(4),
    m.tooFew ? 'too few runs to judge' : '',
  ]);
  const head = [title, 'runs', 'success', 'retry', 'fixes/run', 'pretend cost/run', 'note'];
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
  const line = (r) => r.map((cell, i) => cell.padEnd(widths[i])).join('  ').trimEnd();
  return [line(head), ...rows.map(line)];
}

export function formatMetrics(metrics) {
  return [
    ...table('bundle', metrics.byBundle), '', ...table('prompt version', metrics.byVersion), '',
    `skipped (not counted above): ${metrics.skipped}. Costs are pretend costs from the stand-in model.`,
  ];
}

// Safety stops first, then a minimum count, then the thresholds. Returns { decision, reasons }.
export function canaryDecision(metrics, labels, plan) {
  const live = metrics.byBundle[labels.live];
  const canary = labels.canary && metrics.byBundle[labels.canary];
  if (!canary || !live) return { decision: 'wait', reasons: ['there are no runs for both the live and the canary bundle yet'] };
  // A zero live cost cannot give a ratio. A canary that costs anything then is a clear change.
  const zeroBase = live.costPerRun === 0;
  const costRatio = zeroBase ? (canary.costPerRun > 0 ? Infinity : 1) : canary.costPerRun / live.costPerRun;
  const drop = live.successRate - canary.successRate;
  const facts = `canary success ${pct(canary.successRate)} vs live ${pct(live.successRate)}, cost ratio ${Number.isFinite(costRatio) ? costRatio.toFixed(2) : 'unknown'}, canary handoffs ${pct(canary.handoffRate)}`;
  const stops = [];
  if (canary.handoffRate > plan.safety.maxHandoffRate) stops.push(`canary handoff rate ${pct(canary.handoffRate)} is over ${pct(plan.safety.maxHandoffRate)}`);
  if (costRatio > plan.safety.maxCostRatio) stops.push(zeroBase ? 'the live cost is zero but the canary costs money, so no ratio can be judged' : `cost ratio ${costRatio.toFixed(2)} is over ${plan.safety.maxCostRatio}`);
  if (stops.length) return { decision: 'stop', reasons: [...stops, facts] };
  if (live.runs < plan.minLiveRuns) return { decision: 'wait', reasons: [`only ${live.runs} live runs to compare with, the plan needs ${plan.minLiveRuns}`, facts] };
  if (canary.runs < plan.minCanaryRuns) return { decision: 'wait', reasons: [`only ${canary.runs} canary runs, the plan needs ${plan.minCanaryRuns}`, facts] };
  const reasons = [];
  if (drop > plan.rollBackIf.successRateDropOver) reasons.push(`success rate fell by ${pct(drop)}, more than ${pct(plan.rollBackIf.successRateDropOver)}`);
  if (costRatio > plan.rollBackIf.costRatioOver) reasons.push(`cost ratio ${costRatio.toFixed(2)} is over ${plan.rollBackIf.costRatioOver}`);
  if (reasons.length) return { decision: 'roll back', reasons: [...reasons, facts] };
  if (drop < plan.promoteIf.successRateDropUnder && costRatio < plan.promoteIf.costRatioUnder) {
    return { decision: 'promote', reasons: ['success and cost are within the plan', facts] };
  }
  return { decision: 'wait', reasons: ['not clearly worse and not clearly good enough, keep watching', facts] };
}
