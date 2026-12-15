// The match box (code). For each order line it looks for a catalogue product:
// 1. the exact catalogue code, 2. the customer's own code, 3. the description by word overlap.
// Two to five close candidates make a line ambiguous. It never invents a code.

const STOP_WORDS = new Set(['per', 'of', 'the', 'a']);

export function wordsOf(text) {
  const words = text.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w && !STOP_WORDS.has(w));
  return new Set(words);
}

function overlap(a, b) {
  const shared = [...a].filter((word) => b.has(word)).length;
  const union = new Set([...a, ...b]).size;
  return union ? shared / union : 0;
}

// Returns { status, code, via, candidates } for one line.
export function matchLine(line, catalogue, customerCodes, settings) {
  const byCode = catalogue.find((p) => p.code === line.code);
  if (byCode) return { status: 'matched', code: byCode.code, via: 'exact', candidates: [] };
  const own = line.code && customerCodes[line.code];
  if (own && catalogue.some((p) => p.code === own)) return { status: 'matched', code: own, via: 'customer_code', candidates: [] };

  const wanted = wordsOf(line.description || '');
  const scored = catalogue
    .map((p) => ({ code: p.code, description: p.description, score: overlap(wanted, wordsOf(p.description)) }))
    .filter((c) => c.score >= settings.floor)
    .sort((a, b) => b.score - a.score || a.code.localeCompare(b.code));
  if (!scored.length) return { status: 'no_match', code: null, via: null, candidates: [] };
  const close = scored.filter((c) => c.score >= scored[0].score - settings.closeMargin);
  if (close.length === 1 && close[0].score >= settings.minScore) {
    return { status: 'matched', code: close[0].code, via: 'description', candidates: [] };
  }
  if (close.length >= 2 && close.length <= settings.maxCandidates) {
    return { status: 'ambiguous', code: null, via: null, candidates: close };
  }
  return { status: 'no_match', code: null, via: null, candidates: [] };
}

export async function match(ctx, run) {
  const codes = ctx.erp.data.customerCodes[run.record.customerId] || {};
  for (const line of run.record.lines) line.match = matchLine(line, ctx.erp.data.catalogue, codes, ctx.config.match);
  const lines = run.record.lines;
  const count = (status) => lines.filter((l) => l.match.status === status).length;
  const ambiguous = count('ambiguous');
  return {
    outcome: ambiguous ? 'ambiguous' : 'clear',
    note: `${count('matched')} of ${lines.length} lines matched${ambiguous ? `, ${ambiguous} ambiguous` : ''}${count('no_match') ? `, ${count('no_match')} with no match` : ''}`,
  };
}
