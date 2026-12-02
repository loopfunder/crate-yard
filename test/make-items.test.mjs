import test, { before, after } from 'node:test';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { constants, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { thumbnailSet } from '../tools/make-thumbs.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = path => readFileSync(path, 'utf8');
const sourceItems = join(root, 'desk/items');
// The one-crate lane is below the crate minimum of every commission.
const testLane = { id: 'k001', title: 'Test lane', rows: ['#####', '#@$.#', '#####'] };
const template = JSON.parse(read(join(sourceItems, 'k004.json')));
const numbered = dir => readdirSync(dir).filter(name => /^k\d{3}\.json$/.test(name)).sort();
const idFor = n => 'k' + String(n).padStart(3, '0');

let baseline;
before(() => {
  baseline = mkdtempSync(join(tmpdir(), 'crate-baseline-'));
  function copy(path) {
    mkdirSync(dirname(join(baseline, path)), { recursive: true });
    cpSync(join(root, path), join(baseline, path), { recursive: true });
  }
  for (const path of ['package.json', 'tools', 'src/engine.js', 'desk/project.json', 'desk/kit.json', 'desk/legacy.json']) copy(path);
  for (let n = 1; n <= 63; n++) {
    copy('desk/items/' + idFor(n) + '.json');
    copy('thumbs/slot-' + idFor(n) + '.svg');
  }
  // This fixture models the original ticket range, even in a fully installed checkout.
  for (const file of numbered(join(root, 'puzzles')).filter(file => file < 'k064.json')) {
    copy('puzzles/' + file);
  }
  command(baseline, 'tools/make-thumbs.mjs');
});
after(() => rmSync(baseline, { recursive: true, force: true }));

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), 'crate-slot-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function run(dir, count, source = baseline) {
  return spawnSync(process.execPath, [join(source, 'tools/make-items.mjs'), '--count', String(count), '--out-dir', dir],
    { cwd: source, windowsHide: true, encoding: 'utf8' });
}

function generate(dir, count, source = baseline) {
  const result = run(dir, count, source);
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

test('small batches are reproducible prefixes, extend in place, and preserve previous bytes and timestamps', t => {
  const dir = scratch(t);
  const other = join(dir, 'other');
  const paths = ['k064.json', 'thumbs/slot-k064.svg'];
  generate(dir, 1);
  const first = paths.map(p => statSync(join(dir, p)).mtimeMs);
  generate(dir, 1);
  generate(dir, 3);
  generate(other, 3);
  assert.deepEqual(paths.map(p => statSync(join(dir, p)).mtimeMs), first);
  for (const id of ['k064', 'k065', 'k066']) {
    for (const p of [id + '.json', 'thumbs/slot-' + id + '.svg']) {
      assert.equal(read(join(dir, p)), read(join(other, p)));
    }
  }
});

test('a conflicting ticket or plate stops the batch before writing any earlier files', t => {
  for (const conflict of ['k065.json', 'thumbs/slot-k065.svg']) {
    const dir = scratch(t);
    mkdirSync(join(dir, 'thumbs'));
    writeFileSync(join(dir, conflict), 'held for another draft');
    const result = run(dir, 2);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /conflict/i);
    assert.equal(read(join(dir, conflict)), 'held for another draft');
    assert.equal(existsSync(join(dir, 'k064.json')), false);
    assert.equal(existsSync(join(dir, 'thumbs/slot-k064.svg')), false);
  }
});

test('the count-only command writes to a separate dry directory and repairs a missing plate', t => {
  const dir = scratch(t);
  const result = spawnSync(process.execPath, [join(baseline, 'tools/make-items.mjs'), '--count', '1'], { cwd: dir, windowsHide: true });
  assert.equal(result.status, 0);
  const bundle = join(dir, 'slot-output');
  const path = join(bundle, 'thumbs', 'slot-k064.svg');
  const plate = read(path);
  rmSync(path);
  assert.match(generate(bundle, 1), /Emitted 0 new tickets/);
  assert.equal(read(path), plate);
});

test('invalid and over-capacity counts leave no output', t => {
  const dir = scratch(t);
  for (const count of [0, -1, 2.5, '2x', 58, 200]) {
    const result = run(dir, count);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /count|capacity/i);
    assert.deepEqual(readdirSync(dir), []);
  }
});

test('commission text and sketches describe handling without plotting a board', t => {
  const dir = scratch(t);
  generate(dir, 57);
  for (const file of numbered(dir)) {
    const item = JSON.parse(read(join(dir, file)));
    assert.doesNotMatch(item.title + ' ' + item.brief, /\b[A-L]\d{1,2}\b|[UDLR]{5}/);
    const svg = read(join(dir, item.detail.preview));
    assert.match(svg, /<desc>/);
    assert.doesNotMatch(svg, /width="10" height="10"|<image|<metadata|data:|<!--/);
  }
});

test('the finite catalogue exports 57 distinct briefs and the intended preview for each slot', t => {
  const dir = scratch(t);
  generate(dir, 57);
  const source = join(dir, 'installed');
  cpSync(baseline, source, { recursive: true });
  installBundle(source, dir);
  const items = join(source, 'desk/items');
  const puzzles = join(source, 'puzzles');
  const titles = new Set();
  const summaries = new Set();
  const tiers = new Set();
  const commissions = JSON.parse(read(join(root, 'tools/commissions.json')));
  const distinctTasks = new Set(commissions.map(({ crates, floor, pushes, detour, motif, handling }) =>
    JSON.stringify([crates, floor, pushes, detour, motif, handling])));
  assert.equal(distinctTasks.size, commissions.length, 'each illustrated commission needs a distinct handling task');
  const files = numbered(dir);
  const digest = createHash('sha256');
  assert.equal(files.length, 57);
  assert.equal(readdirSync(join(dir, 'thumbs')).length, files.length);
  for (const [index, file] of files.entries()) {
    const id = 'k' + String(64 + index).padStart(3, '0');
    assert.equal(file, id + '.json');
    assert.equal(existsSync(join(baseline, 'desk/items', file)) || existsSync(join(puzzles, file)), false);
    const item = JSON.parse(read(join(items, file)));
    assert.deepEqual(Object.keys(item).sort(), Object.keys(template).sort());
    assert.deepEqual(Object.keys(item.detail).sort(), Object.keys(template.detail).sort());
    assert.equal(item.item_id, id);
    assert.equal(item.slot_path, 'puzzles/' + file);
    assert.equal(item.check_kind, 'auto');
    assert.deepEqual(item.depends_on, []);
    const { tier, effort, needs, preview, summary } = item.detail;
    tiers.add(tier);
    assert.equal(item.points, { starter: 1, standard: 3, showcase: 6 }[tier]);
    assert.equal(effort.model, { starter: 'light', standard: 'standard', showcase: 'heavy' }[tier]);
    assert.ok(effort.minutes > 0 && effort.minutes <= 600 && effort.why.length > 10);
    assert.ok(needs.length && needs.length <= 8 && needs.every(n => n.length <= 120));
    assert.ok(item.brief.includes('node tools/desk-check/local.mjs ' + item.slot_path));
    assert.ok(summary.length >= 20 && summary.length <= 600);
    assert.ok(item.title.length > 0 && item.title.length <= 120);
    titles.add(item.title);
    summaries.add(summary);
    assert.doesNotMatch(JSON.stringify(item), /!|\b(?:tokens?|money|prizes?|sokoban)\b/i);
    assert.equal(preview, 'thumbs/slot-' + id + '.svg');
    const plate = read(join(source, preview));
    digest.update(readFileSync(join(dir, file))).update(readFileSync(join(dir, preview)));
    // Verify the real checkout's commissioned prefix independently of the CLI inventory.
    if (existsSync(join(sourceItems, file))) {
      assert.deepEqual(readFileSync(join(sourceItems, file)), readFileSync(join(dir, file)), file);
      if (!existsSync(join(root, item.slot_path))) {
        assert.deepEqual(readFileSync(join(root, preview)), readFileSync(join(dir, preview)), preview);
      }
    }
    assert.ok(Buffer.byteLength(plate) < 20000);
    assert.equal(plate, thumbnailSet([item], []).get('slot-' + id + '.svg'));
    assert.ok(item.spec.quality.min_distance >= 6);
  }
  assert.equal(digest.digest('hex'), '59a1c5579064720aac7e00ef3ac16dd84d565102aa82d7ff97146ec5b9bc1aec');
  assert.equal(titles.size, files.length);
  assert.equal(summaries.size, files.length);
  assert.equal(tiers.size, 2);
});

test('a plate already in the catalogue blocks a conflicting batch before export', t => {
  const dir = scratch(t);
  const source = join(dir, 'source');
  cpSync(baseline, source, { recursive: true });
  const reserved = join(source, 'thumbs/slot-k065.svg');
  writeFileSync(reserved, 'independent draft');
  const output = join(dir, 'output');
  const result = run(output, 2, source);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /k065/);
  assert.equal(existsSync(output), false);
  assert.equal(read(reserved), 'independent draft');
});

function installBundle(source, bundle) {
  for (const file of numbered(bundle)) {
    const item = JSON.parse(read(join(bundle, file)));
    copyFileSync(join(bundle, item.detail.preview), join(source, item.detail.preview), constants.COPYFILE_EXCL);
    copyFileSync(join(bundle, file), join(source, 'desk/items', file), constants.COPYFILE_EXCL);
  }
}

function command(source, script, ...args) {
  const result = spawnSync(process.execPath, [script, ...args], { cwd: source, encoding: 'utf8' });
  assert.equal(result.status, 0, [script, result.stdout, result.stderr].join('\n'));
  return result.stdout;
}

function verifyRegistry(source, expectedTickets) {
  // Check the installed plates first: a registry build may repair a missing or stale SVG.
  command(source, 'tools/make-thumbs.mjs', '--check');
  command(source, 'tools/registry/build-puzzles-index.mjs');
  command(source, 'tools/registry/build-puzzles-index.mjs', '--check');
  const index = JSON.parse(read(join(source, 'puzzles/index.json')));
  const roomIds = numbered(join(source, 'puzzles')).map(file => file.slice(0, -5));
  assert.deepEqual(index.puzzles.map(room => room.id), roomIds);
  const reserved = new Set(JSON.parse(read(join(source, 'desk/kit.json'))).seedIds);
  for (const id of roomIds) reserved.add(id);
  const expectedOpen = numbered(join(source, 'desk/items'))
    .filter(file => !reserved.has(file.slice(0, -5)))
    .map(file => JSON.parse(read(join(source, 'desk/items', file))))
    .map(({ item_id, title, detail }) => ({ id: item_id, title, detail }));
  assert.equal(expectedOpen.length, expectedTickets - reserved.size);
  assert.deepEqual(index.open, expectedOpen);
  for (const { id, detail } of index.open) {
    assert.equal(detail.preview, 'thumbs/slot-' + id + '.svg');
    assert.ok(existsSync(join(source, detail.preview)), detail.preview);
  }
}

test('the installed catalogue grows from a prefix to capacity', t => {
  const dir = scratch(t);
  const source = join(dir, 'source');
  cpSync(baseline, source, { recursive: true });
  const prefix = join(dir, 'prefix');
  assert.match(generate(prefix, 2, source), /k064 through k065.*Emitted 2 new tickets/);
  installBundle(source, prefix);
  verifyRegistry(source, 65);

  const suffix = join(dir, 'suffix');
  const tooMany = run(suffix, 56, source);
  assert.notEqual(tooMany.status, 0);
  assert.match(tooMany.stderr, /remaining capacity of 55/);
  assert.equal(existsSync(suffix), false);
  assert.match(generate(suffix, 55, source), /k066 through k120.*Emitted 55 new tickets/);
  assert.match(generate(suffix, 55, source), /Emitted 0 new tickets/);
  installBundle(source, suffix);
  verifyRegistry(source, 120);

  const full = run(prefix, 1, source);
  assert.notEqual(full.status, 0);
  assert.match(full.stderr, /remaining capacity of 0/);
  for (const bundle of [prefix, suffix]) {
    for (const file of numbered(bundle)) {
      const item = JSON.parse(read(join(bundle, file)));
      assert.deepEqual(readFileSync(join(source, 'desk/items', file)), readFileSync(join(bundle, file)));
      assert.deepEqual(readFileSync(join(source, item.detail.preview)), readFileSync(join(bundle, item.detail.preview)));
    }
  }

});

test('the local checker requires a matching base spec and rejects a copied room in a synthetic catalogue', t => {
  const source = scratch(t);
  for (const name of ['tools', 'package.json', 'desk/project.json']) {
    mkdirSync(dirname(join(source, name)), { recursive: true });
    cpSync(join(root, name), join(source, name), { recursive: true });
  }
  mkdirSync(join(source, 'puzzles'));
  mkdirSync(join(source, 'desk/items'));
  const slot = 'puzzles/k001.json';
  const room = testLane;
  writeFileSync(join(source, slot), JSON.stringify(room));
  const check = () => spawnSync(process.execPath, ['tools/desk-check/local.mjs', slot], { cwd: source, encoding: 'utf8' });
  const reject = pattern => {
    const result = check();
    assert.notEqual(result.status, 0);
    assert.match(result.stdout, pattern);
  };
  reject(/no item spec found/);
  const spec = { max_width: 5, max_height: 3, min_crates: 1, max_crates: 1, min_pushes: 2,
    quality: { min_floor: 3, min_detour: 0, min_distance: 6 } };
  const putSpec = () => writeFileSync(join(source, 'desk/items/k001.json'), JSON.stringify({ item_id: 'k001', spec }));
  putSpec();
  reject(/requires at least 2/);
  spec.min_pushes = 1;
  putSpec();
  assert.match(command(source, 'tools/desk-check/local.mjs', slot), /^ACCEPTED:/m);
  writeFileSync(join(source, 'puzzles/k002.json'), JSON.stringify({ ...room, id: 'k002' }));
  reject(/same as puzzles\/k002/);
});

test('gaps, changed installed tickets and missing installed previews stop export', t => {
  for (const cause of ['gap', 'ticket', 'preview']) {
    const dir = scratch(t);
    const source = join(dir, 'source');
    cpSync(baseline, source, { recursive: true });
    const bundle = join(dir, 'prefix');
    generate(bundle, 2, source);
    installBundle(source, bundle);
    if (cause === 'gap') rmSync(join(source, 'desk/items/k064.json'));
    if (cause === 'preview') rmSync(join(source, 'thumbs/slot-k065.svg'));
    if (cause === 'ticket') {
      const file = join(source, 'desk/items/k065.json');
      writeFileSync(file, read(file) + ' ');
    }
    const output = join(dir, 'next');
    const result = run(output, 1, source);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /prefix|conflict|missing installed preview/i);
    assert.equal(existsSync(output), false);
  }
});

test('a commissioned room can fill before or after its thumbnails are built', t => {
  const dir = scratch(t);
  const source = join(dir, 'source');
  cpSync(baseline, source, { recursive: true });
  const bundle = join(dir, 'prefix');
  generate(bundle, 2, source);
  installBundle(source, bundle);
  // Exercise occupancy and the renderer only. Admission uses the ordinary checker.
  const room = { ...testLane, id: 'k065' };
  const slot = join(source, 'puzzles/k065.json');
  writeFileSync(slot, JSON.stringify(room));
  const output = join(dir, 'next');
  assert.match(generate(output, 1, source), /k066 through k066/);
  command(source, 'tools/make-thumbs.mjs');
  const preview = join(source, 'thumbs/slot-k065.svg');
  const filled = read(preview);
  assert.equal(filled, read(join(source, 'thumbs/k065.svg')));
  assert.match(generate(output, 1, source), /Emitted 0 new tickets/);
  assert.equal(read(preview), filled);
  assert.equal(read(slot), JSON.stringify(room));
  writeFileSync(preview, 'unrelated artwork');
  assert.match(run(output, 1, source).stderr, /conflict.*k065/i);
});

for (const reservation of ['room', 'seed', 'archived ID', 'filled plate', 'misfiled ticket']) {
  test(reservation + ' claiming an uncommissioned slot stops export before writing', t => {
    const dir = scratch(t);
    const source = join(dir, 'source');
    cpSync(baseline, source, { recursive: true });
    const id = 'k068';
    if (reservation === 'room') writeFileSync(join(source, 'puzzles', id + '.json'), '{}');
    if (reservation === 'filled plate') writeFileSync(join(source, 'thumbs', id + '.svg'), 'reserved');
    if (reservation === 'misfiled ticket') {
      const item = { ...template, item_id: id, slot_path: 'puzzles/' + id + '.json' };
      writeFileSync(join(source, 'desk/items', 'held.json'), JSON.stringify(item));
    }
    if (reservation === 'archived ID') {
      const path = join(source, 'desk/legacy.json');
      const archive = JSON.parse(read(path));
      archive[id] = archive.k001;
      writeFileSync(path, JSON.stringify(archive));
    }
    if (reservation === 'seed') {
      const kit = join(source, 'desk/kit.json');
      const data = JSON.parse(read(kit));
      data.seedIds.push(id);
      writeFileSync(kit, JSON.stringify(data));
    }
    const output = join(dir, 'new');
    const result = run(output, 1, source);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, reservation === 'misfiled ticket' ? /held.json/ : /k068/);
    assert.equal(existsSync(output), false);
  });
}

test('the normal CLI respects every installed ticket in the current checkout', t => {
  const output = scratch(t);
  const installed = numbered(sourceItems);
  const result = run(output, 1, root);
  if (installed.at(-1) === 'k120.json') {
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /remaining capacity of 0/);
    assert.deepEqual(readdirSync(output), []);
  } else {
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(numbered(output), [idFor(installed.length + 1) + '.json']);
  }
});
