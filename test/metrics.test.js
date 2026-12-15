import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canaryDecision, computeMetrics } from '../src/metrics.js';

const end = (runId, bundle, route, extra = {}) => ({
  type: 'run.end', runId, bundle, route, viaPerson: false, corrections: 0, cost: 0.03,
  versions: { read_order: bundle === 'b3' ? 'v3' : 'v2' }, boxes: { read_order: { attempts: 1, cost: 0.02, model: true } }, ...extra,
});
const plan = { safety: { maxHandoffRate: 0.3, maxCostRatio: 2.5 }, minCanaryRuns: 4, rollBackIf: { successRateDropOver: 0.05, costRatioOver: 1.3 }, promoteIf: { successRateDropUnder: 0.02, costRatioUnder: 1.1 } };
const labels = { live: 'b2', canary: 'b3' };

test('metrics count runs, success, retries, fixes and cost per bundle', () => {
  const events = [
    end('1', 'b2', 'published'),
    end('2', 'b2', 'published', { boxes: { read_order: { attempts: 2, cost: 0.04, model: true } }, cost: 0.06 }),
    end('3', 'b2', 'published', { viaPerson: true, corrections: 2 }),
    end('4', 'b2', 'handoff'),
    end('5', 'b2', 'skipped'),
  ];
  const m = computeMetrics(events, 2).byBundle.b2;
  assert.deepEqual([m.runs, m.success, m.retryRate, m.correctionsPerRun, m.handoffRate], [4, 2, 0.25, 0.5, 0.25]);
  assert.equal(computeMetrics(events, 2).skipped, 1);
  assert.ok(Math.abs(m.costPerRun - 0.0375) < 1e-9);
});

test('a run that ended twice (paused, then resumed) is counted once, with its last result', () => {
  const events = [end('1', 'b2', 'desk'), end('1', 'b2', 'published', { viaPerson: true, corrections: 1 })];
  const m = computeMetrics(events).byBundle.b2;
  assert.deepEqual([m.runs, m.success, m.correctionsPerRun], [1, 0, 1]);
});

test('metrics are also kept per prompt version, and small counts are flagged', () => {
  const events = [end('1', 'b2', 'published'), end('2', 'b3', 'published'), end('3', 'b3', 'handoff')];
  const m = computeMetrics(events, 2);
  assert.deepEqual(Object.keys(m.byVersion), ['read_order@v2', 'read_order@v3']);
  assert.equal(m.byVersion['read_order@v2'].tooFew, true);
  assert.equal(m.byVersion['read_order@v3'].tooFew, false);
});

test('the canary decision waits when there are too few canary runs', () => {
  const events = [end('1', 'b2', 'published'), end('2', 'b3', 'published')];
  assert.equal(canaryDecision(computeMetrics(events), labels, plan).decision, 'wait');
});

test('a safety stop comes before everything else', () => {
  const events = [end('1', 'b2', 'published'), ...['a', 'b', 'c'].map((id) => end(id, 'b3', 'handoff')), end('d', 'b3', 'published')];
  assert.equal(canaryDecision(computeMetrics(events), labels, plan).decision, 'stop');
});

test('a clearly worse canary is rolled back and a matching canary is promoted', () => {
  const live = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((id) => end(id, 'b2', 'published'));
  const worse = [end('1', 'b3', 'published'), end('2', 'b3', 'published'), end('3', 'b3', 'published'), end('4', 'b3', 'desk')];
  const same = ['1', '2', '3', '4'].map((id) => end(id, 'b3', 'published'));
  assert.equal(canaryDecision(computeMetrics([...live, ...worse]), labels, plan).decision, 'roll back');
  assert.equal(canaryDecision(computeMetrics([...live, ...same]), labels, plan).decision, 'promote');
});

test('a canary is not promoted when there are too few live runs to compare with', () => {
  const live = [end('a', 'b2', 'published'), end('b', 'b2', 'published')];
  const same = ['1', '2', '3', '4'].map((id) => end(id, 'b3', 'published'));
  const result = canaryDecision(computeMetrics([...live, ...same]), labels, { ...plan, minLiveRuns: 4 });
  assert.equal(result.decision, 'wait');
  assert.match(result.reasons[0], /live runs/);
});

test('a live cost of zero with a positive canary cost is a stop, not a ratio of one', () => {
  const free = (id, bundle) => end(id, bundle, 'published', { cost: bundle === 'b2' ? 0 : 0.05 });
  const events = [...['a', 'b', 'c', 'd'].map((id) => free(id, 'b2')), ...['1', '2', '3', '4'].map((id) => free(id, 'b3'))];
  const result = canaryDecision(computeMetrics(events), labels, { ...plan, minLiveRuns: 4 });
  assert.equal(result.decision, 'stop');
  assert.match(result.reasons.join(' '), /live cost is zero/);
});
