// The kind box (route, model). It sorts the email into order, inquiry, po_confirmation,
// invoice or irrelevant. The mailbox is a hint, an attachment wins over the body.
import { giveUp, modelBox } from './common.js';

export async function kind(ctx, run, name, box) {
  const result = await modelBox(ctx, run, name, box, { input: run.email });
  if (!result.ok) return giveUp(run, name, result);
  run.facts.kind = result.output.kind;
  return { outcome: result.output.kind, model: true, attempts: result.attempts, note: result.output.reason };
}
