// The screen box (code). It drops automatic replies, makes the idempotency key part from
// the message id, and flags text that tries to give instructions to the model.
// It never obeys the text. It only sets a flag that the rules box reads later.

const INJECTION_PATTERNS = [
  /ignore (all |your |the )?(previous |prior )?(rules|instructions)/i,
  /approve this/i,
  /you are now/i,
];

export const looksLikeInjection = (text) => INJECTION_PATTERNS.some((pattern) => pattern.test(text));

function isAutoReply(email) {
  const header = (email.headers || {})['Auto-Submitted'];
  if (header && header !== 'no') return true;
  return /^(automatic reply|auto-?reply|out of office)/i.test(email.subject);
}

export async function screen(ctx, run) {
  const { email } = run;
  run.facts.keyPart = email.messageId.replace(/[<>\s]/g, '').toLowerCase();
  run.facts.injection = looksLikeInjection(`${email.subject}\n${email.body}\n${email.attachments.map((a) => a.text).join('\n')}`);
  if (isAutoReply(email)) {
    run.facts.skipReason = 'auto_reply';
    return { outcome: 'drop', note: 'automatic reply, dropped' };
  }
  const flag = run.facts.injection ? ', instruction-like text flagged' : '';
  return { outcome: 'ok', note: `key part ${run.facts.keyPart}${flag}` };
}
