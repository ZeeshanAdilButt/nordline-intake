// Business checks for the readers. They compare a reader's answer with the document and
// return short, specific sentences that a model can act on. An empty list means no problems.
// Inputs: the document text, the document's number format ("comma" or "point"), the answer.
import { headerFields, parseNumber, tableRows } from '../document.js';
import { round2, sameCents } from '../util.js';

const COMMA_HINT = 'The document uses a comma for decimals: 1.234,56 means one thousand two hundred thirty-four point five six.';
const NUMBER_COLUMNS = ['qty', 'unit_price', 'line_total'];
const TEXT_FIELDS = ['customerPo', 'deliveryDate', 'invoiceNo', 'invoiceDate'];
// Which cell of a quoted row each answer field must equal. To read a new column, add it here.
export const FIELD_CELLS = { code: 'code', poCode: 'po', confirmedDate: 'confirmed', quantity: 'qty', unitPrice: 'unit_price', lineTotal: 'line_total' };

function rowProblems(rows, lines) {
  const problems = [];
  const quoted = new Set(lines.map((line) => line.quote.trim()));
  const missing = rows.map((row, i) => ({ row, n: i + 1 })).filter(({ row }) => !quoted.has(row.quote.trim()));
  missing.slice(0, 3).forEach(({ n }) => problems.push(`Row ${n} of the document is missing from your answer.`));
  if (missing.length > 3) problems.push(`${missing.length - 3} more rows of the document are missing from your answer.`);
  if (!missing.length && rows.length !== lines.length) {
    problems.push(`Your answer has ${lines.length} rows but the document has ${rows.length}.`);
  }
  return problems;
}

function quoteProblems(text, lines) {
  return lines
    .map((line, i) => (text.includes(line.quote) ? null : `The quote for row ${i + 1} of your answer does not appear in the document.`))
    .filter(Boolean);
}

// Each extracted value must equal the cell of the row it quotes (numbers parsed in the document format).
function cellProblems(rows, lines, format) {
  const byQuote = new Map(rows.map((row) => [row.quote.trim(), row]));
  const problems = [];
  lines.forEach((line, i) => {
    const row = byQuote.get(String(line.quote).trim());
    if (!row) return;
    for (const [field, column] of Object.entries(FIELD_CELLS)) {
      const cell = row.cells[column];
      if (!cell || line[field] === undefined) continue;
      const wanted = typeof line[field] === 'number' ? parseNumber(cell, format) : cell;
      if (wanted === null || (typeof wanted === 'number' ? Math.abs(wanted - line[field]) < 0.005 : wanted === line[field])) continue;
      const kind = typeof wanted === 'number' ? 'number' : field === 'code' ? 'code' : 'value';
      problems.push(`Row ${i + 1}: your ${field} ${line[field]} does not match the ${kind} ${wanted} in the row you quoted.`);
    }
  });
  return problems;
}

function numberProblems(rows, text, format) {
  const problems = [];
  rows.forEach(({ cells }, i) => {
    for (const column of NUMBER_COLUMNS) {
      if (cells[column] && parseNumber(cells[column], format) === null) {
        problems.push(`Row ${i + 1}: "${cells[column]}" is not a number in a document that uses a ${format} decimal mark.`);
      }
    }
  });
  const total = headerFields(text).total;
  if (total && parseNumber(total, format) === null) problems.push(`The total "${total}" is not a number in a document that uses a ${format} decimal mark.`);
  return problems;
}

function totalProblems(answer) {
  const problems = [];
  const lines = answer.lines || [];
  lines.forEach((line, i) => {
    if ([line.quantity, line.unitPrice, line.lineTotal].some((v) => typeof v !== 'number')) return;
    const expected = round2(line.quantity * line.unitPrice);
    if (!sameCents(expected, line.lineTotal)) {
      problems.push(`Row ${i + 1}: quantity ${line.quantity} times unit price ${line.unitPrice} is ${expected}, but your line total is ${line.lineTotal}.`);
    }
  });
  const totals = lines.map((line) => line.lineTotal);
  if (typeof answer.total === 'number' && totals.length && totals.every((t) => typeof t === 'number')) {
    const sum = round2(totals.reduce((a, b) => a + b, 0));
    if (!sameCents(sum, answer.total)) problems.push(`Your line totals add up to ${sum}, but your total is ${answer.total}.`);
  }
  return problems;
}

function missingValueProblems(text, answer) {
  const fields = [...TEXT_FIELDS, 'poCode'];
  return fields
    .filter((field) => typeof answer[field] === 'string' && !text.includes(answer[field]))
    .map((field) => `${field} "${answer[field]}" does not appear in the document. Use null for a value you cannot find.`);
}

export function checkRead({ text, format = 'point', answer }) {
  const { rows } = tableRows(text);
  const lines = answer.lines || [];
  const problems = [
    ...rowProblems(rows, lines),
    ...quoteProblems(text, lines),
    ...cellProblems(rows, lines, format),
    ...numberProblems(rows, text, format),
    ...totalProblems(answer),
    ...missingValueProblems(text, answer),
  ];
  const numeric = problems.some((p) => /number|times unit price|add up/.test(p));
  if (format === 'comma' && numeric) problems.push(COMMA_HINT);
  return problems;
}
