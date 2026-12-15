// The who box (code, reads the ERP). It finds the sender: email domain first, then a VAT
// number in the text, then the company name. It returns a score and the reasons.
// An unknown sender is not an error here. It is a fact that the rules box reads.
import { documentText } from '../document.js';

function addressOf(from) {
  const match = from.match(/<([^>]+)>/);
  return (match ? match[1] : from).trim().toLowerCase();
}

function findParty(parties, email) {
  const domain = addressOf(email.from).split('@')[1] || '';
  const text = `${email.body}\n${documentText(email)}`.toLowerCase();
  const byDomain = parties.find((p) => p.domain === domain);
  if (byDomain) return { party: byDomain, score: 1, reason: `email domain ${domain}` };
  const byVat = parties.find((p) => text.includes(p.vat.toLowerCase()));
  if (byVat) return { party: byVat, score: 0.9, reason: `VAT number ${byVat.vat}` };
  const byName = parties.find((p) => text.includes(p.name.toLowerCase()));
  if (byName) return { party: byName, score: 0.6, reason: `company name ${byName.name}` };
  return null;
}

export async function who(ctx, run) {
  const kind = run.facts.kind;
  const partyType = kind === 'invoice' || kind === 'po_confirmation' ? 'supplier' : 'customer';
  const parties = partyType === 'supplier' ? ctx.erp.data.suppliers : ctx.erp.data.customers;
  const found = findParty(parties, run.email);
  run.facts.sender = found
    ? { found: true, partyType, partyId: found.party.id, name: found.party.name, score: found.score, reasons: [found.reason] }
    : { found: false, partyType, partyId: null, name: null, score: 0, reasons: ['no domain, VAT number or name matched'] };
  run.facts.numberFormat = found ? found.party.numberFormat : 'point';
  const sender = run.facts.sender;
  const note = sender.found ? `${sender.name} (${sender.partyId}) by ${sender.reasons[0]}, score ${sender.score.toFixed(2)}` : `unknown ${partyType}`;
  return { outcome: kind, note };
}
