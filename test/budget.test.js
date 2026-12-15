import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BudgetError, createBudget } from '../src/budget.js';
import { createClock } from '../src/events.js';

test('a run over its own limit throws', () => {
  const budget = createBudget({ perRun: 1, perDay: 10 }, createClock('2026-03-02T09:00:00Z'));
  budget.charge('a', 0.6);
  assert.throws(() => budget.charge('a', 0.6), BudgetError);
});

test('the day limit adds up over runs and resets on a new day', () => {
  const clock = createClock('2026-03-02T09:00:00Z');
  const budget = createBudget({ perRun: 5, perDay: 1 }, clock);
  budget.charge('a', 0.6);
  assert.throws(() => budget.charge('b', 0.6), BudgetError);
  clock.advance(86400000);
  assert.doesNotThrow(() => budget.charge('c', 0.6));
});
