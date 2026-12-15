// Shared helpers for the boxes that call a model.
import { callModelBox } from '../harness.js';
import { schemas } from '../schemas.js';

// Settings come from workflow.json, then the bundle, then options passed for one run.
export function boxSettings(run, box) {
  const fromBundle = box.kind === 'reader' ? run.bundleSettings.readers || {} : {};
  const fromOptions = box.kind === 'reader' ? run.options.readerSettings || {} : {};
  return { ...box.settings, ...fromBundle, ...fromOptions };
}

// Runs one model box through the harness and records the facts about it on the run.
export async function modelBox(ctx, run, name, box, { input, extraChecks }) {
  if (!run.versions[box.settings.prompt]) {
    const problems = [`bundle ${run.bundle} has no prompt version for ${box.settings.prompt}.`];
    return { ok: false, reason: 'no_prompt_version', attempts: 0, tries: [], problems };
  }
  const result = await callModelBox(ctx, run, {
    name,
    settings: boxSettings(run, box),
    prompt: ctx.prompts.get(box.settings.prompt, run.versions[box.settings.prompt]),
    input,
    inputSchema: schemas[box.input],
    outputSchema: schemas[box.output],
    extraChecks,
  });
  run.boxes[name] = { ...(run.boxes[name] || { cost: 0 }), attempts: result.attempts, model: true };
  run.tries[name] = result.tries;
  return result;
}

// When a model box gives up, the run goes to a person with this reason.
export function giveUp(run, name, result) {
  run.facts.handoff = { box: name, reason: result.reason, problems: result.problems };
  return { outcome: 'failed', model: true, attempts: result.attempts, note: `gave up: ${result.reason}` };
}
