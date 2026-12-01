#!/usr/bin/env node
// Generates the work item files in desk/items/ (k001.json to k063.json):
// three seed documentation items (k001 to k003) and sixty open work items
// across four wings (k004 to k063).
//   node tools/desk-check/make-items.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { yardStudy } from './yard-studies.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ITEMS_DIR = join(ROOT, 'desk', 'items');

const profiles = {
  starter: [1, 12, 16, 4, 10, 'light', 'Two loads in a small room keep reverse building and route checks short.'],
  standard: [3, 24, 24, 8, 25, 'standard', 'Three loads compete for standing space. Expect to revise the staging order after solving.'],
  showcase: [6, 42, 30, 18, 55, 'heavy', 'Long forced detours need many layouts and repeated shortest-route searches.'],
};

function makeItem(n) {
  const id = 'k' + String(n).padStart(3, '0');
  const wing = n <= 3 ? n - 1 : Math.floor((n - 4) / 15);
  const tier = wing === 0 ? 'starter' : wing === 1 || (n >= 34 && n <= 40) ? 'standard' : 'showcase';
  const [points, pushes, floor, detour, minutes, model, why] = profiles[tier];
  const size = 7 + wing;
  const min_crates = [2, 3, 3, 4][wing];
  const max_crates = [2, 3, 4, 5][wing];
  const min_pushes = Math.max(pushes, [8, 20, 40, 70][wing]);
  const spec = { max_width: size, max_height: size, min_crates, max_crates, min_pushes,
    quality: { min_floor: floor, min_detour: detour, min_distance: 6 } };
  const study = yardStudy(n, spec);
  const title = n <= 3 ? ['Side Bay','North Alcove','Three Pillars'][n-1] : study.name + ' · ' + study.wing;
  const crates = min_crates === max_crates ? String(min_crates) : min_crates + '–' + max_crates;
  const summary = n <= 3 ? [
    'Guide both loads into the narrow east bay. This first room teaches how clearing one crate opens the approach for another.',
    'Send three loads through a shared doorway into the northern alcove. This room introduces packing order under pressure.',
    'Unpack the lower storeroom and thread each crate through the central hall. This study shows how a few pillars can force a long return trip.',
  ][n-1] : `${study.instruction} in the ${study.wing.toLowerCase()}. Give this part of the book a ${crates}-crate route where at least ${detour} pushes pay for repositioning.`;
  const needs = [
    `Enclose at least ${floor} floor squares within ${size} × ${size}.`,
    `Give ${crates} crates matching marks and make each crate work.`,
    `Force at least ${min_pushes} optimal pushes, including ${detour} above the direct matching cost.`,
    'Keep at least 6 floor, crate or mark differences from every room after best alignment.',
  ];
  const path = `puzzles/${id}.json`;
  const detail = { summary, tier, effort: { minutes: wing === 3 ? 95 : wing === 2 && tier === 'standard' ? 40 : minutes, model, why },
    preview: `thumbs/slot-${id}.svg`, needs };
  return { item_id: id, title, brief: `${tier} room. ${summary}\n\n${needs.join(' ')} Work backwards from the marks. See docs/PUZZLE.md and docs/QUALITY.md. Add only ${path} and title the pull request ${id}. Check with node tools/desk-check/local.mjs ${path}.`,
    acceptance: `${tier} · ${needs.join(' ')} Submit one valid JSON room of at most 4,096 bytes. The local checker must return ACCEPTED.`,
    slot_path: path, check_kind: 'auto', points, depends_on: [], spec, detail };
}

export function buildAllItems() {
  return Array.from({ length: 63 }, (_, i) => makeItem(i + 1));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  mkdirSync(ITEMS_DIR, { recursive: true });
  for (const item of buildAllItems()) writeFileSync(join(ITEMS_DIR, item.item_id + '.json'), JSON.stringify(item, null, 2) + '\n');
}
