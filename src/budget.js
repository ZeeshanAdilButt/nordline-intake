// Pretend-cost budget. The cost is added after each model call; when a run or a day
// goes over its limit, the call throws and the run stops (it goes to a person).
export class BudgetError extends Error {}

export function createBudget(limits, clock) {
  const perRun = new Map();
  const perDay = new Map();
  return {
    charge(runId, cost) {
      const day = clock.date();
      const run = (perRun.get(runId) || 0) + cost;
      const today = (perDay.get(day) || 0) + cost;
      perRun.set(runId, run);
      perDay.set(day, today);
      if (run > limits.perRun) throw new BudgetError(`run ${runId} is over its budget of ${limits.perRun}`);
      if (today > limits.perDay) throw new BudgetError(`the day ${day} is over its budget of ${limits.perDay}`);
    },
    spentToday: () => perDay.get(clock.date()) || 0,
  };
}
