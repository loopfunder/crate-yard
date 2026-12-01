#!/usr/bin/env node
// Generates the work item files in desk/items/ (k001.json to k063.json):
// three seed documentation items (k001 to k003) and sixty open work items
// in four tiers of fifteen (k004 to k063).
//   node tools/desk-check/make-items.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ITEMS_DIR = join(ROOT, 'desk', 'items');

const TIERS = [
  {
    tier: 1,
    title: 'A warm-up',
    points: 10,
    spec: { max_width: 7, max_height: 7, min_crates: 2, max_crates: 2, min_pushes: 8 },
  },
  {
    tier: 2,
    title: 'A proper puzzle',
    points: 20,
    spec: { max_width: 8, max_height: 8, min_crates: 3, max_crates: 3, min_pushes: 20 },
  },
  {
    tier: 3,
    title: 'A hard one',
    points: 30,
    spec: { max_width: 9, max_height: 9, min_crates: 3, max_crates: 4, min_pushes: 40 },
  },
  {
    tier: 4,
    title: 'A brute',
    points: 40,
    spec: { max_width: 10, max_height: 10, min_crates: 4, max_crates: 5, min_pushes: 70 },
  },
];

function cratePhrase(spec) {
  return spec.min_crates === spec.max_crates
    ? `exactly ${spec.min_crates} crates`
    : `${spec.min_crates} to ${spec.max_crates} crates`;
}

function makeItem(id, { title, points, spec }) {
  const slotPath = `puzzles/${id}.json`;
  const crates = cratePhrase(spec);
  const brief = [
    `Build an original box-pushing puzzle for slot ${id} and save it at ${slotPath}.`,
    `Your puzzle must fit in a closed grid at most ${spec.max_width} wide by ${spec.max_height} tall, use ${crates} (with the same number of marks), and have a shortest solution of at least ${spec.min_pushes} pushes.`,
    `The file is JSON with four fields: "id" ("${id}"), "title" (your own name for the puzzle, 1 to 60 characters), an optional "author_note" (up to 200 characters), and "rows" (strings of #, space, ., $, *, @, +).`,
    `See docs/PUZZLE.md for the full format, character meanings, and all rules the checker enforces.`,
    `Work backwards from the solved position by pulling crates away from the marks, and write a small generator script to search tight rooms rather than guessing by hand; tight rooms with awkward corners make far better puzzles than big open halls.`,
    `Choose any title you like for the puzzle itself. Check your file locally with: node tools/desk-check/local.mjs ${slotPath}`,
    `Write one file at the slot path (${slotPath}) and nothing else; open your pull request titled exactly ${id}.`,
  ].join('\n\n');

  const acceptance = [
    `One new JSON file at ${slotPath} (at most 4,096 bytes) matching docs/PUZZLE.md: grid at most ${spec.max_width} x ${spec.max_height}, ${crates}, solvable within the solver budget with a shortest solution of at least ${spec.min_pushes} pushes, and not a copy (or turn/mirror) of any existing puzzle.`,
    `Running \`node tools/desk-check/local.mjs ${slotPath}\` must print a line starting with ACCEPTED.`,
  ].join(' ');

  return {
    item_id: id,
    title,
    brief,
    acceptance,
    slot_path: slotPath,
    check_kind: 'auto',
    points,
    depends_on: [],
    spec: { ...spec },
  };
}

export function buildAllItems() {
  const items = [];
  // Three seed documentation items: one each of tier 1, 2 and 3.
  items.push(makeItem('k001', TIERS[0]));
  items.push(makeItem('k002', TIERS[1]));
  items.push(makeItem('k003', TIERS[2]));

  // Four tiers of fifteen: k004..k018, k019..k033, k034..k048, k049..k063.
  let num = 4;
  for (const tier of TIERS) {
    for (let i = 0; i < 15; i++) {
      const id = `k${String(num++).padStart(3, '0')}`;
      items.push(makeItem(id, tier));
    }
  }
  return items;
}

function main() {
  mkdirSync(ITEMS_DIR, { recursive: true });
  const items = buildAllItems();
  for (const item of items) {
    writeFileSync(join(ITEMS_DIR, `${item.item_id}.json`), `${JSON.stringify(item, null, 2)}\n`);
  }
  console.log(`wrote ${items.length} item files to desk/items/`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
