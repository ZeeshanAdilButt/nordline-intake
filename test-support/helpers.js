// Small helpers for the tests. This file has no tests of its own.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createContext, ROOT } from '../src/context.js';
import { processEmail } from '../src/engine.js';

export const email = (name) => JSON.parse(readFileSync(join(ROOT, 'fixtures', 'emails', name), 'utf8'));
export const prompt = (box, version) => readFileSync(join(ROOT, 'prompts', box, `${version}.md`), 'utf8');

// Runs one fixture on a fresh in-memory context. Returns { ctx, run }.
export async function runFixture(name, bundle = 'b2', options = {}, config = {}) {
  const ctx = createContext({ config });
  const run = await processEmail(ctx, email(name), { bundle, ...options });
  return { ctx, run };
}

// A model that returns the answers you give it, one per call, and records the requests.
export function fakeModel(answers, cost = 0.01) {
  const requests = [];
  return {
    requests,
    async complete(request) {
      requests.push(request);
      const answer = answers[Math.min(requests.length - 1, answers.length - 1)];
      if (answer instanceof Error) throw answer;
      return { output: answer, cost };
    },
  };
}
