// The skip box (action). It records an email that needs no work (an automatic reply or
// something irrelevant) so that it can be counted for billing. It writes no ERP record.

export async function skip(ctx, run) {
  const reason = run.facts.skipReason || 'irrelevant';
  run.route = 'skipped';
  run.facts.skipReason = reason;
  ctx.log.emit({ type: 'skip.recorded', runId: run.id, messageId: run.messageId, reason });
  return { outcome: 'done', note: `recorded for billing: ${reason}` };
}
