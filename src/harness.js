// The harness wraps every model box. For each try it: checks the input, calls the model
// with a timeout (and an abort signal), charges the budget, checks the output against its schema, then runs the
// business checks. If a try fails it tries again, sending the problems back as feedback.
// It stops after settings.tries tries and says so. It never guesses a value.
import { validate } from './contracts.js';
import { BudgetError } from './budget.js';

// The model call gets an AbortSignal, so a real request can be cancelled when time runs out.
function withTimeout(start, ms) {
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => { controller.abort(); reject(new Error(`timed out after ${ms} ms`)); }, ms);
  });
  return Promise.race([start(controller.signal), timeout]).finally(() => clearTimeout(timer));
}

// spec: { name, settings, prompt, input, inputSchema, outputSchema, extraChecks }
// Returns { ok, output, attempts, tries, problems, reason }.
export async function callModelBox(ctx, run, spec) {
  const { name, settings, prompt, input, inputSchema, outputSchema, extraChecks = () => [] } = spec;
  const inputProblems = validate(inputSchema, input, 'input');
  if (inputProblems.length) return { ok: false, reason: 'bad_input', attempts: 0, tries: [], problems: inputProblems };

  const tries = [];
  let feedback = [];
  for (let attempt = 1; attempt <= settings.tries; attempt++) {
    let response;
    try {
      response = await withTimeout((signal) => ctx.model.complete({ box: name, prompt, input, feedback, attempt, signal, schema: outputSchema }), settings.timeoutMs);
    } catch (error) {
      // A call that failed or timed out may still have been billed. We cannot know, so it is
      // recorded as unknown and counted at its maximum before we try again.
      const problems = [`The model call failed: ${error.message}.`];
      const worst = ctx.config.budget.unknownCallCost;
      tries.push({ attempt, ok: false, problems, cost: null, costUnknown: true });
      run.cost += worst;
      run.boxes[name] = { attempts: attempt, cost: (run.boxes[name]?.cost || 0) + worst, model: true };
      try {
        ctx.budget.charge(run.id, worst);
      } catch (budgetError) {
        if (!(budgetError instanceof BudgetError)) throw budgetError;
        return { ok: false, reason: 'over_budget', attempts: attempt, tries, problems: [budgetError.message] };
      }
      continue;
    }
    run.cost += response.cost;
    run.boxes[name] = { attempts: attempt, cost: (run.boxes[name]?.cost || 0) + response.cost, model: true };
    try {
      ctx.budget.charge(run.id, response.cost);
    } catch (error) {
      if (!(error instanceof BudgetError)) throw error;
      tries.push({ attempt, ok: false, problems: [error.message], cost: response.cost });
      return { ok: false, reason: 'over_budget', attempts: attempt, tries, problems: [error.message] };
    }
    const schemaProblems = validate(outputSchema, response.output);
    const businessProblems = schemaProblems.length ? [] : extraChecks(response.output);
    const problems = [...schemaProblems, ...businessProblems];
    tries.push({ attempt, ok: problems.length === 0, problems, cost: response.cost });
    ctx.log.emit({ type: 'model.try', runId: run.id, box: name, attempt, ok: problems.length === 0, problems, cost: response.cost });
    if (!problems.length) return { ok: true, output: response.output, attempts: attempt, tries, problems: [] };
    // Schema problems are always sent back. Business problems are sent back only when the bundle allows it.
    feedback = schemaProblems.length || settings.feedback !== 'schema' ? problems : [];
  }
  const last = tries[tries.length - 1];
  return { ok: false, reason: 'out_of_tries', attempts: settings.tries, tries, problems: last ? last.problems : [] };
}
