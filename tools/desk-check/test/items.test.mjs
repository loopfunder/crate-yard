// The desk files in this repository must load into the desk server as-is:
// same field names and limits as the server's work_items table, plus a
// well-formed puzzle spec for every item.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadProject, matchSlot, isSafePath, ITEM_ID_RE } from '../lib/common.mjs';

import { buildAllItems } from '../make-items.mjs';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const ITEM_KEYS = ['item_id', 'title', 'brief', 'acceptance', 'slot_path', 'check_kind', 'points', 'depends_on', 'spec', 'detail'].sort();
const SPEC_KEYS = ['max_width', 'max_height', 'min_crates', 'max_crates', 'min_pushes', 'quality'].sort();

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

test('the catalogue contains all 63 historical files and a legal contiguous extension prefix', () => {
  assert.ok(items.length >= 63 && items.length <= 120);
  for (let n = 1; n <= items.length; n++) {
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

test('every historical commission reproduces byte for byte and all installed rows meet desk detail limits', () => {
  const historical = buildAllItems();
  assert.equal(historical.length, 63);
  assert.deepEqual(items.slice(0, 63).map(({ item }) => item), historical);
  for (const item of historical) {
    const file = join(itemsDir, item.item_id + '.json');
    assert.deepEqual(readFileSync(file), Buffer.from(JSON.stringify(item, null, 2) + '\n'), file);
  }
  for (const { item } of items) {
    const d = item.detail;
    assert.deepEqual(Object.keys(d).sort(), ['effort','needs','preview','summary','tier']);
    assert.ok(d.summary.length >= 20 && d.summary.length <= 600);
    assert.equal(item.points, { starter: 1, standard: 3, showcase: 6 }[d.tier]);
    assert.deepEqual(Object.keys(d.effort).sort(), ['minutes','model','why']);
    assert.ok(['light','standard','heavy'].includes(d.effort.model));
    assert.ok(Number.isInteger(d.effort.minutes) && d.effort.minutes >= 1 && d.effort.minutes <= 600);
    assert.ok(d.effort.why.length > 0 && d.effort.why.length <= 200);
    assert.equal(d.preview, 'thumbs/slot-' + item.item_id + '.svg');
    assert.ok(d.needs.length >= 1 && d.needs.length <= 8 && d.needs.every(line => line.length && line.length <= 120));
    assert.ok(item.brief.includes('node tools/desk-check/local.mjs ' + item.slot_path));
    assert.ok(item.brief.includes('docs/PUZZLE.md') && item.acceptance.includes('ACCEPTED'));
  }
});

test('slot paths are unique', () => {
  const paths = items.map((i) => i.item.slot_path);
  assert.equal(new Set(paths).size, paths.length);
});
