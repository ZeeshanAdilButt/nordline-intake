// The tiebreak box (model). It sees only the ambiguous lines and their candidates.
// It must answer matched (with a listed code), ambiguous, or no_match.
import { giveUp, modelBox } from './common.js';

function candidateChecks(input) {
  return (output) => {
    const problems = [];
    for (const answer of output.answers) {
      const line = input.lines.find((l) => l.index === answer.index);
      if (!line) problems.push(`Answer for line ${answer.index} is not one of the lines you were given.`);
      else if (answer.status === 'matched' && !line.candidates.some((c) => c.code === answer.code)) {
        problems.push(`Answer for line ${answer.index} names ${answer.code}, which is not one of the candidates.`);
      }
    }
    return problems;
  };
}

export async function tiebreak(ctx, run, name, box) {
  const lines = run.record.lines
    .map((line, index) => ({ index, description: line.description, candidates: line.match.candidates }))
    .filter((_, index) => run.record.lines[index].match.status === 'ambiguous');
  const input = { lines };
  const result = await modelBox(ctx, run, name, box, { input, extraChecks: candidateChecks(input) });
  if (!result.ok) return giveUp(run, name, result);
  for (const answer of result.output.answers) {
    const line = run.record.lines[answer.index];
    line.match = answer.status === 'matched'
      ? { status: 'matched', code: answer.code, via: 'tiebreak', candidates: [] }
      : { ...line.match, status: answer.status };
  }
  const settled = result.output.answers.filter((a) => a.status === 'matched').length;
  return { outcome: 'done', model: true, attempts: result.attempts, note: `${settled} of ${lines.length} ambiguous lines settled` };
}
