// The who box (code, reads the ERP). A sender is known only when the email domain of the
// From address matches a customer or supplier. A VAT number or a company name in the text
// is public and can be copied into any message, so it is only a candidate: the rules box
// sends the email to the desk with the reason. It returns a score and the reasons.
import { documentText } from '../document.js';

function addressOf(from) {
  const match = from.match(/<([^>]+)>/);
  return (match ? match[1] : from).trim().toLowerCase();
}

function findParty(parties, email) {
  const domain = addressOf(email.from).split('@')[1] || '';
  const text = `${email.body}\n${documentText(email)}`.toLowerCase();
  const byDomain = parties.find((p) => p.domain === domain);
  if (byDomain) return { party: byDomain, known: true, reason: `email domain ${domain}` };
  const byVat = parties.find((p) => text.includes(p.vat.toLowerCase()));
  if (byVat) return { party: byVat, known: false, score: 0.9, reason: `the text has the VAT number ${byVat.vat} of ${byVat.name}, but the sender domain ${domain} is not theirs` };
  const byName = parties.find((p) => text.includes(p.name.toLowerCase()));
  if (byName) return { party: byName, known: false, score: 0.6, reason: `the text names ${byName.name}, but the sender domain ${domain} is not theirs` };
  return null;
}

// The kinds of email that come from a supplier. All others come from a customer.
export const SUPPLIER_KINDS = ['invoice', 'po_confirmation'];

export async function who(ctx, run) {
  const kind = run.facts.kind;
  const partyType = SUPPLIER_KINDS.includes(kind) ? 'supplier' : 'customer';
  const parties = partyType === 'supplier' ? ctx.erp.data.suppliers : ctx.erp.data.customers;
  const found = findParty(parties, run.email);
  const known = Boolean(found && found.known);
  run.facts.sender = {
    found: known, partyType, partyId: known ? found.party.id : null, name: known ? found.party.name : null,
    score: known ? 1 : 0,
    candidate: found && !known ? { partyId: found.party.id, name: found.party.name, score: found.score } : null,
    reasons: [found ? found.reason : 'no domain, VAT number or name matched'],
  };
  run.facts.numberFormat = known ? found.party.numberFormat : 'point';
  const sender = run.facts.sender;
  const note = known ? `${sender.name} (${sender.partyId}) by ${sender.reasons[0]}, score 1.00` : `unknown ${partyType}: ${sender.reasons[0]}`;
  return { outcome: kind, note };
}
