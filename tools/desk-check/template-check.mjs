// The world template's own check, called by tools/desk-check/local.mjs.
// CI calls plot.mjs directly with the same function.
// Copies are compared with the plots/ folder of the checkout it runs in,
// leaving out the slot being checked.
import { join, basename } from 'node:path';
import { checkPlot } from './plot.mjs';
import { loadFingerprints } from './lib/fingerprint.mjs';

export async function runTemplateCheck({ text, itemId, path, root }) {
  const existing = loadFingerprints(join(root, 'plots'), { skipName: basename(path) });
  const r = checkPlot(text, { expectedId: itemId, existing });
  for (const e of r.errors) console.log(`  - ${e}`);
  if (r.budget) console.log(`  budget: ${r.budget.primitives} primitives, x ${r.budget.min[0]}..${r.budget.max[0]}, z ${r.budget.min[2]}..${r.budget.max[2]}, height ${r.budget.max[1]} m`);
  return { stage: 'plot', accepted: r.ok, item_id: itemId, reason: r.errors[0], summary: `${itemId} (${r.budget?.primitives ?? 0} primitives)` };
}
