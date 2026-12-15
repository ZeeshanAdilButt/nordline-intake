// Bundles and labels. A bundle freezes the prompt version of every model box, the model
// name and the reader settings. Labels ("live", "canary") point at bundles.
// Canary assignment: hash(messageId) mod 100 < splitPercent goes to the canary bundle.
// The same message id always gets the same answer, so a retry stays in its bundle.
import { join } from 'node:path';
import { exists, hashInt, readJson, writeJson } from './util.js';

export function loadBundles(root, dataDir) {
  const base = readJson(join(root, 'bundles.json'));
  const overlay = dataDir && exists(join(dataDir, 'labels.json')) ? readJson(join(dataDir, 'labels.json')) : null;
  return { bundles: base.bundles, labels: { ...base.labels, ...(overlay || {}) } };
}

// The label command writes to data/labels.json, so the tracked bundles.json stays clean.
export function saveLabels(dataDir, labels) {
  writeJson(join(dataDir, 'labels.json'), labels);
}

export function isCanary(messageId, splitPercent) {
  return hashInt(messageId) % 100 < splitPercent;
}

export function assignBundle(bundles, messageId) {
  const { live, canary, splitPercent } = bundles.labels;
  return canary && isCanary(messageId, splitPercent) ? canary : live;
}
