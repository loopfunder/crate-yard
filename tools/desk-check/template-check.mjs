// The project's own check, called by tools/desk-check/local.mjs.
// CI calls puzzle.mjs directly with the same functions.
// Copies are compared with the puzzles/ folder and specs are read from
// desk/items/ of the checkout it runs in, leaving out the slot being checked.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, basename } from 'node:path';
import { checkPuzzle, loadSpec, loadExistingKeys, statsSummary } from './puzzle.mjs';

export async function runTemplateCheck({ text, itemId, path, root, published = false }) {
  let spec;
  try {
    spec = loadSpec(join(root, 'desk', 'items'), itemId);
    if (published) {
      const archive = JSON.parse(readFileSync(join(root, 'desk/legacy.json'), 'utf8'))[itemId];
      if (archive && archive.sha256 === createHash('sha256').update(text).digest('hex')) {
        spec = { ...archive.spec, quality: { min_floor: 1, min_detour: 0, min_distance: 0 } };
      }
    }
  } catch (e) {
    return { stage: 'puzzle', accepted: false, item_id: itemId, reason: e.message };
  }
  const existing = loadExistingKeys(join(root, 'puzzles'), { skipName: basename(path) });
  const r = checkPuzzle(text, { expectedId: itemId, spec, existing });
  for (const e of r.errors) console.log(`  - ${e}`);
  if (r.stats) {
    console.log(`  stats: ${r.stats.width} x ${r.stats.height}, ${r.stats.crates} crates, ${r.stats.pushes} pushes (${r.stats.states} positions)`);
  }
  return {
    stage: 'puzzle',
    accepted: r.ok,
    item_id: itemId,
    reason: r.errors[0],
    summary: statsSummary(itemId, r.stats),
  };
}
