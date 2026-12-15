// Plain-text reports shared by the CLI and the demos: the trace of one run, and a summary.

// One line per box: name, how it ran (model or code), outcome, and the key facts.
export function formatTrace(run) {
  return run.trace.map((step) => {
    const version = run.versions[step.box] || 'no prompt version';
    const tries = step.attempts || 0;
    const how = step.model ? `model, ${version}, ${tries} ${tries === 1 ? 'try' : 'tries'}` : 'code';
    return `  ${step.box.padEnd(13)}${`${step.outcome} `.padEnd(11)}${step.note}  [${how}]`;
  });
}

export function formatSummary(run, ctx) {
  const used = run.trace.map((s) => s.box);
  const modelBoxes = run.trace.filter((s) => s.model).map((s) => s.box);
  const codeBoxes = used.filter((b) => !modelBoxes.includes(b));
  const records = ctx.erp.records.filter((r) => r.source && r.source.messageId === run.messageId).length;
  return [
    `summary: route ${run.route}, ${records} ERP record${records === 1 ? '' : 's'} for this email`,
    `  model boxes: ${modelBoxes.join(', ') || 'none'}`,
    `  code boxes:  ${codeBoxes.join(', ')}`,
    `  ${ctx.model.name === 'standin' ? `pretend cost: ${run.cost.toFixed(4)} (stand-in model, not real money)` : `estimated cost: ${run.cost.toFixed(4)} (from token counts and your prices, not a bill)`}`,
  ];
}
