// The context holds everything a run needs: config, workflow, bundles, model, ERP, review
// list, run log, budget and clock. With a dataDir it keeps state in files under data/.
// Without one (tests, demos, golden scoring) everything stays in memory.
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boxes } from './boxes/index.js';
import { createReview } from './boxes/review.js';
import { loadBundles } from './bundles.js';
import { createBudget } from './budget.js';
import { createErp, seedErp } from './erp.js';
import { createClock, createLog } from './events.js';
import { createStandin } from './models/standin.js';
import { deepMerge, readJson, writeJson } from './util.js';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

function createPrompts(root) {
  const cache = new Map();
  return {
    get(name, version) {
      const file = join(root, 'prompts', name, `${version}.md`);
      if (!cache.has(file)) cache.set(file, readFileSync(file, 'utf8'));
      return cache.get(file);
    },
  };
}

// Reads a JSON file from data/ if it exists, otherwise makes it with init().
function loadStored(dataDir, name, init) {
  const file = dataDir && join(dataDir, name);
  return file && existsSync(file) ? readJson(file) : init();
}

// options: { dataDir, config (overrides), model, root }
export function createContext(options = {}) {
  const root = options.root || ROOT;
  const dataDir = options.dataDir || null;
  const config = deepMerge(readJson(join(root, 'config.json')), options.config || {});
  const clock = createClock(config.clock.start);
  const erp = createErp(loadStored(dataDir, 'erp.json', () => seedErp(readJson(join(root, 'fixtures', 'erp-seed.json')))), { config: config.erp, clock });
  const reviewFile = loadStored(dataDir, 'review.json', () => ({ items: [], counters: {} }));
  const spent = loadStored(dataDir, 'budget.json', () => ({ days: {} }));
  const runs = new Map();

  const ctx = {
    root, dataDir, config, clock, erp, boxes,
    workflow: readJson(join(root, 'workflow.json')),
    bundles: loadBundles(root, dataDir),
    model: options.model || createStandin(config),
    prompts: createPrompts(root),
    review: createReview(reviewFile.items),
    budget: createBudget(config.budget, clock, spent.days),
    log: createLog({ file: dataDir && join(dataDir, 'runs.jsonl'), clock, maskText: config.log.maskEmailText }),
    // Pauses do not really wait. They move the fixed clock forward so demos stay fast.
    sleep: async (ms) => clock.advance(ms),
    nextId(prefix) {
      reviewFile.counters[prefix] = (reviewFile.counters[prefix] || 0) + 1;
      return `${prefix}-${String(reviewFile.counters[prefix]).padStart(4, '0')}`;
    },
    saveRun(run) {
      runs.set(run.id, run);
      if (dataDir) writeJson(join(dataDir, 'state', `${run.id}.json`), run);
    },
    loadRun(id) {
      if (runs.has(id)) return runs.get(id);
      const file = dataDir && join(dataDir, 'state', `${id}.json`);
      return file && existsSync(file) ? readJson(file) : null;
    },
    // Writes the files. Call it at the end of a command.
    save() {
      if (!dataDir) return;
      writeJson(join(dataDir, 'erp.json'), erp.data);
      writeJson(join(dataDir, 'review.json'), reviewFile);
      writeJson(join(dataDir, 'budget.json'), { days: ctx.budget.snapshot() });
    },
  };
  return ctx;
}

// Used by the reset command.
export function resetData(dataDir) {
  if (existsSync(dataDir)) for (const name of readdirSync(dataDir)) rmSync(join(dataDir, name), { recursive: true, force: true });
}
