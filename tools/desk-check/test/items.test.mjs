// The desk files in this repository must load into the desk server as-is:
// same field names and limits as the server's work_items table, plus a
// well-formed puzzle spec for every item.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadProject, matchSlot, isSafePath, ITEM_ID_RE } from '../lib/common.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const ITEM_KEYS = ['item_id', 'title', 'brief', 'acceptance', 'slot_path', 'check_kind', 'points', 'depends_on', 'spec'].sort();
const SPEC_KEYS = ['max_width', 'max_height', 'min_crates', 'max_crates', 'min_pushes'].sort();

const project = loadProject(join(ROOT, 'desk', 'project.json'));
const itemsDir = join(ROOT, 'desk', 'items');
const items = readdirSync(itemsDir)
  .filter((f) => f.endsWith('.json'))
  .sort()
  .map((f) => ({ file: f, item: JSON.parse(readFileSync(join(itemsDir, f), 'utf8')) }));

test('project.json is valid and protects the checker and generated puzzle index', () => {
  assert.equal(project.slug, 'crate-yard');
  for (const p of ['tools/**', '.github/**', 'desk/**', 'package.json', 'puzzles/index.json', 'LICENSE-PUZZLES']) {
    assert.ok(project.protected.includes(p), p);
  }
});

test('there are all 63 item files (k001 to k063)', () => {
  assert.equal(items.length, 63);
  for (let n = 1; n <= 63; n++) {
    const id = `k${String(n).padStart(3, '0')}`;
    assert.ok(items.some((i) => i.file === `${id}.json`), `missing ${id}.json`);
  }
});

for (const { file, item } of items) {
  test(`item ${file} matches the desk server's fields, limits and spec`, () => {
    assert.deepEqual(Object.keys(item).sort(), ITEM_KEYS);
    assert.match(item.item_id, ITEM_ID_RE);
    assert.equal(`${item.item_id}.json`, file);
    assert.ok(typeof item.title === 'string' && item.title.length >= 1 && item.title.length <= 120);
    assert.ok(typeof item.brief === 'string' && item.brief.length >= 1 && item.brief.length <= 12000);
    assert.ok(typeof item.acceptance === 'string' && item.acceptance.length >= 1 && item.acceptance.length <= 8000);
    assert.equal(isSafePath(item.slot_path), null);
    assert.ok(!item.slot_path.includes('\\'));
    const slot = matchSlot(project, item.slot_path);
    assert.ok(slot, `slot_path ${item.slot_path} is not inside a slot`);
    assert.equal(slot.itemId, item.item_id, 'the item id must be the one derived from its slot path');
    assert.ok(['auto', 'creator'].includes(item.check_kind));
    assert.ok(Number.isInteger(item.points) && item.points >= 1 && item.points <= 200);
    assert.ok(Array.isArray(item.depends_on));
    for (const dep of item.depends_on) {
      assert.ok(items.some((o) => o.item.item_id === dep), `unknown dependency ${dep}`);
      assert.notEqual(dep, item.item_id);
    }

    // Validate item.spec
    assert.ok(item.spec && typeof item.spec === 'object' && !Array.isArray(item.spec));
    assert.deepEqual(Object.keys(item.spec).sort(), SPEC_KEYS);
    assert.ok(Number.isInteger(item.spec.max_width) && item.spec.max_width >= 3 && item.spec.max_width <= 12);
    assert.ok(Number.isInteger(item.spec.max_height) && item.spec.max_height >= 3 && item.spec.max_height <= 12);
    assert.ok(Number.isInteger(item.spec.min_crates) && item.spec.min_crates >= 1);
    assert.ok(Number.isInteger(item.spec.max_crates) && item.spec.max_crates >= item.spec.min_crates && item.spec.max_crates <= 12);
    assert.ok(Number.isInteger(item.spec.min_pushes) && item.spec.min_pushes >= 1);
  });
}

test('tier specs for k004 to k063 match the four-tier schedule', () => {
  const byId = new Map(items.map((i) => [i.item.item_id, i.item]));
  const tiers = [
    [4, 18, 'A warm-up', { max_width: 7, max_height: 7, min_crates: 2, max_crates: 2, min_pushes: 8 }, 10],
    [19, 33, 'A proper puzzle', { max_width: 8, max_height: 8, min_crates: 3, max_crates: 3, min_pushes: 20 }, 20],
    [34, 48, 'A hard one', { max_width: 9, max_height: 9, min_crates: 3, max_crates: 4, min_pushes: 40 }, 30],
    [49, 63, 'A brute', { max_width: 10, max_height: 10, min_crates: 4, max_crates: 5, min_pushes: 70 }, 40],
  ];
  for (const [start, end, title, spec, points] of tiers) {
    for (let n = start; n <= end; n++) {
      const id = `k${String(n).padStart(3, '0')}`;
      const item = byId.get(id);
      assert.ok(item, `missing ${id}`);
      assert.equal(item.title, title, id);
      assert.equal(item.points, points, id);
      assert.equal(item.check_kind, 'auto', id);
      assert.deepEqual(item.depends_on, [], id);
      assert.deepEqual(item.spec, spec, id);
      assert.equal(item.slot_path, `puzzles/${id}.json`, id);
      assert.ok(item.brief.includes(`node tools/desk-check/local.mjs puzzles/${id}.json`), `${id}: brief includes exact check command`);
      assert.ok(item.brief.includes('docs/PUZZLE.md'), `${id}: brief points to docs/PUZZLE.md`);
      assert.ok(item.acceptance.includes('ACCEPTED'), `${id}: acceptance mentions ACCEPTED`);
    }
  }
});

test('slot paths are unique', () => {
  const paths = items.map((i) => i.item.slot_path);
  assert.equal(new Set(paths).size, paths.length);
});
