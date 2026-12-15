import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClock, createLog } from '../src/events.js';

test('the clock is fixed until it is moved', () => {
  const clock = createClock('2026-03-02T09:00:00.000Z');
  assert.equal(clock.now(), '2026-03-02T09:00:00.000Z');
  clock.advance(2000);
  assert.equal(clock.now(), '2026-03-02T09:00:02.000Z');
});

test('email text is masked in the log when masking is on', () => {
  const clock = createClock('2026-03-02T09:00:00Z');
  const log = createLog({ clock, maskText: true });
  log.emit({ type: 'run.start', subject: 'Order 5', runId: 'r1' });
  assert.equal(log.events[0].subject, '[masked]');
  assert.equal(log.events[0].runId, 'r1');
});

test('email text is kept when masking is off', () => {
  const log = createLog({ clock: createClock('2026-03-02T09:00:00Z') });
  log.emit({ type: 'run.start', subject: 'Order 5' });
  assert.equal(log.events[0].subject, 'Order 5');
});
