// Hostile plot files. A plot is data only; the checker must reject anything
// outside the format before a person or the viewer ever sees it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPlot, LIMITS, SHAPES } from '../plot.mjs';
import { parseStrictJson } from '../lib/strict-json.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

// A 30 m tower with a lit lantern on top: passes both rules of the city, so
// each test below fails only for the reason it tests.
const lamp = () => ({ shape: 'box', size: [2, 2, 2], position: [0, 30, 0], color: '#ffd89a', emissive: '#ffb84d' });
const base = () => ({
  id: 'p004',
  title: 'Test tower',
  primitives: [{ shape: 'box', size: [10, 30, 10], position: [0, 0, 0], color: '#aa8844' }, lamp()],
});
const check = (plot, id = 'p004') => checkPlot(typeof plot === 'string' ? plot : JSON.stringify(plot), { expectedId: id });
const rejects = (plot, pattern, id) => {
  const r = check(plot, id);
  assert.equal(r.ok, false, `expected rejection for ${typeof plot === 'string' ? plot.slice(0, 80) : JSON.stringify(plot).slice(0, 120)}`);
  if (pattern) assert.match(r.errors.join(' | '), pattern);
  for (const e of r.errors) assert.ok(!e.includes('\n'), 'errors are one line');
  return r;
};

test('the example plots are accepted', () => {
  const files = readdirSync(join(ROOT, 'plots')).filter((f) => /^p[0-9]{3}\.json$/.test(f));
  assert.ok(files.length >= 3);
  for (const f of files) {
    const r = checkPlot(readFileSync(join(ROOT, 'plots', f), 'utf8'), { expectedId: f.slice(0, 4) });
    assert.equal(r.ok, true, `${f}: ${r.errors.join('; ')}`);
    assert.ok(r.budget.primitives >= 1);
  }
});

test('a minimal plot is accepted with a budget report', () => {
  const r = check(base());
  assert.equal(r.ok, true, r.errors.join('; '));
  assert.deepEqual(r.budget.min, [-5, 0, -5]);
  assert.deepEqual(r.budget.max, [5, 32, 5]);
  assert.equal(r.budget.primitives, 2);
});

test('every plot needs a tower: the highest point is at least 25 m', () => {
  const low = base();
  low.primitives = [
    { shape: 'box', size: [10, 12, 10], position: [0, 0, 0], color: '#aa8844' },
    { shape: 'box', size: [2, 9.25, 2], position: [0, 12, 0], color: '#ffd89a', emissive: '#ffb84d' },
  ];
  const r = rejects(low);
  assert.ok(r.errors.includes('every plot needs a tower: the highest point is 21.3 m, the minimum is 25 m'), r.errors.join(' | '));
  assert.ok(!r.errors.some((e) => e.includes('needs a light')), 'the light is at 21.25 m, high enough');
  low.primitives[1].size[1] = 13; // top at exactly 25 m
  assert.equal(check(low).ok, true);
  const ball = base();
  ball.primitives = [{ shape: 'sphere', size: [12.5], position: [0, 0, 0], color: '#aa8844', emissive: '#ffb84d' }];
  assert.equal(check(ball).ok, true, 'a sphere reaches 2 x radius');
});

test('every tower needs a light: an emissive part whose top is 20 m or higher', () => {
  const message = 'every tower needs a light: add an emissive colour to a part whose top is 20 m or higher';
  const dark = base();
  delete dark.primitives[1].emissive;
  assert.ok(rejects(dark).errors.includes(message));
  const black = base();
  black.primitives[1].emissive = '#000000';
  assert.ok(rejects(black).errors.includes(message));
  const low = base();
  low.primitives[1].position = [0, 17.9, 0]; // lit part's top at 19.9 m
  const r = rejects(low);
  assert.deepEqual(r.errors, [message]);
  low.primitives[1].position = [0, 18, 0]; // top at exactly 20 m
  assert.equal(check(low).ok, true);
  const upper = base();
  upper.primitives[1].emissive = '#FFB84D';
  assert.equal(check(upper).ok, true, 'upper-case hex counts');
});

test('the JSON example in docs/PLOT.md passes the check', () => {
  const doc = readFileSync(join(ROOT, 'docs', 'PLOT.md'), 'utf8');
  const blocks = [...doc.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => m[1]);
  assert.ok(blocks.length >= 1, 'docs/PLOT.md has a json example');
  for (const text of blocks) {
    const id = JSON.parse(text).id;
    const r = checkPlot(text, { expectedId: id });
    assert.equal(r.ok, true, r.errors.join('; '));
  }
});

test('not JSON, trailing data and the wrong top-level type', () => {
  rejects('{"id": "p004",', /JSON/);
  rejects(JSON.stringify(base()) + ' {}', /JSON/);
  rejects('[]', /object/);
  rejects('"p004"', /object/);
});

test('nesting bombs are refused before deep recursion', () => {
  rejects('['.repeat(100000) + ']'.repeat(100000), /nesting|JSON|large/);
  rejects('{"id":"p004","title":"x","primitives":[{"shape":"box","size":[[[[1]]]],"position":[0,0,0],"color":"#000000"}]}', /nesting/);
});

test('duplicate and prototype keys', () => {
  rejects('{"id":"p004","id":"p005","title":"x","primitives":[]}', /duplicate/);
  rejects('{"__proto__":{"ok":true},"id":"p004","title":"x","primitives":[]}', /forbidden key/);
  rejects('{"id":"p004","title":"x","primitives":[{"constructor":1}]}', /forbidden key/);
});

test('unknown keys anywhere are rejected', () => {
  rejects({ ...base(), script: 'alert(1)' }, /unknown key/);
  const p = base();
  p.primitives[0].onload = 'x';
  rejects(p, /unknown key/);
  const q = base();
  q.primitives[0].texture = 'grass.png';
  rejects(q, /unknown key/);
});

test('primitive count limits', () => {
  rejects({ ...base(), primitives: [] }, /1\.\.64/);
  const many = base();
  many.primitives = Array.from({ length: 65 }, () => ({ shape: 'box', size: [1, 1, 1], position: [0, 0, 0], color: '#ffffff' }));
  many.primitives[0] = lamp();
  rejects(many, /1\.\.64/);
  many.primitives.length = 64;
  assert.equal(check(many).ok, true);
});

test('shapes and size arity', () => {
  for (const shape of ['pyramid', 'mesh', 'gltf', 'BOX', '']) {
    const p = base();
    p.primitives[0].shape = shape;
    rejects(p, /shape/);
  }
  for (const [shape, names] of Object.entries(SHAPES)) {
    const p = base();
    p.primitives[0].shape = shape;
    p.primitives[0].size = Array(names.length + 1).fill(1);
    rejects(p, /size/);
  }
});

test('numbers must be finite, in range and actually numbers', () => {
  const cases = [
    (p) => (p.primitives[0].size = [10, 1e999, 10]),
    (p) => (p.primitives[0].size = [10, '20', 10]),
    (p) => (p.primitives[0].size = [0, 20, 10]),
    (p) => (p.primitives[0].size = [-1, 20, 10]),
    (p) => (p.primitives[0].position = [0, null, 0]),
    (p) => (p.primitives[0].position = [0, 0]),
    (p) => (p.primitives[0].rotation_y = 720),
    (p) => (p.primitives[0].rotation_y = true),
    (p) => (p.primitives[0].roughness = 2),
    (p) => (p.primitives[0].roughness = -0.1),
  ];
  for (const mutate of cases) {
    const p = base();
    mutate(p);
    const text = JSON.stringify(p).replace('"__INF__"', '1e999');
    rejects(text);
  }
  rejects('{"id":"p004","title":"x","primitives":[{"shape":"box","size":[1,1e999,1],"position":[0,0,0],"color":"#000000"}]}', /number out of range|JSON/);
  rejects('{"id":"p004","title":"x","primitives":[{"shape":"box","size":[1,NaN,1],"position":[0,0,0],"color":"#000000"}]}', /JSON/);
});

test('every primitive must stay inside the 30 x 30 m footprint', () => {
  const edge = base();
  edge.primitives[0] = { shape: 'box', size: [2, 2, 2], position: [14.5, 0, 0], color: '#000000' };
  rejects(edge, /footprint/);
  edge.primitives[0].position = [14, 0, 14];
  assert.equal(check(edge).ok, true);
  // fits unrotated, pokes out when turned 45 degrees
  const turned = base();
  turned.primitives[0] = { shape: 'box', size: [28, 2, 28], position: [0, 0, 0], color: '#000000', rotation_y: 45 };
  rejects(turned, /footprint/);
  const round = base();
  round.primitives[0] = { shape: 'cylinder', size: [1, 6, 4], position: [-10, 0, 0], color: '#000000' };
  rejects(round, /footprint/);
});

test('every primitive must sit between the ground and 100 m', () => {
  const below = base();
  below.primitives[0].position = [0, -0.5, 0];
  rejects(below, /ground|height|position/);
  const above = base();
  above.primitives[0] = { shape: 'box', size: [2, 10, 2], position: [0, 95, 0], color: '#000000' };
  rejects(above, /100/);
  const ball = base();
  ball.primitives[0] = { shape: 'sphere', size: [3], position: [0, 95, 0], color: '#000000' };
  rejects(ball, /100/);
  const ok = base();
  ok.primitives[0] = { shape: 'box', size: [2, 100, 2], position: [0, 0, 0], color: '#000000' };
  assert.equal(check(ok).ok, true);
});

test('colours are 6-digit hex', () => {
  for (const color of ['red', '#fff', '#12345g', '#1234567', 'rgb(1,2,3)', '#ffffff00', 0xffffff]) {
    const p = base();
    p.primitives[0].color = color;
    rejects(p, /colou?r/);
  }
  const p = base();
  p.primitives[0].emissive = 'url(#x)';
  rejects(p, /emissive/);
  p.primitives[0].emissive = '#FFAA00';
  assert.equal(check(p).ok, true);
});

test('no URLs anywhere, even escaped', () => {
  for (const title of ['see https://evil.example', 'www.evil.example', 'javascript:alert(1)', 'data:text/html,x', '//evil.example/x', 'visit evil.com']) {
    rejects({ ...base(), title }, /URL/);
  }
  rejects({ ...base(), author_note: 'ftp://files.example/x' }, /URL/);
  rejects('{"id":"p004","title":"\\u0068ttps:\\/\\/evil.example","primitives":[{"shape":"box","size":[1,1,1],"position":[0,0,0],"color":"#000000"}]}', /URL/);
});

test('id must equal the file name', () => {
  rejects({ ...base(), id: 'p005' }, /id/);
  rejects(base(), /id/, 'p005');
  rejects({ ...base(), id: '../p004' }, /id/);
});

test('title and note limits', () => {
  rejects({ ...base(), title: '' }, /title/);
  rejects({ ...base(), title: '   ' }, /title/);
  rejects({ ...base(), title: 'x'.repeat(LIMITS.titleMax + 1) }, /title/);
  rejects({ ...base(), title: 'line one\nline two' }, /title/);
  rejects({ ...base(), title: 'bidi ‮ trick' }, /title/);
  rejects({ ...base(), author_note: 'x'.repeat(LIMITS.noteMax + 1) }, /author_note/);
  rejects({ ...base(), author_note: 5 }, /author_note/);
  assert.equal(check({ ...base(), author_note: 'A quiet corner.' }).ok, true);
});

test('files over 32 KB are rejected', () => {
  const p = base();
  p.author_note = 'x';
  const text = JSON.stringify(p) + ' '.repeat(LIMITS.maxBytes);
  rejects(text, /32768|large/);
});

test('desk/plot.schema.json states the same limits as the checker', () => {
  const schema = JSON.parse(readFileSync(join(ROOT, 'desk', 'plot.schema.json'), 'utf8'));
  assert.equal(schema.properties.primitives.maxItems, LIMITS.maxPrimitives);
  assert.equal(schema.properties.primitives.minItems, LIMITS.minPrimitives);
  assert.equal(schema.properties.title.maxLength, LIMITS.titleMax);
  assert.equal(schema.properties.author_note.maxLength, LIMITS.noteMax);
  assert.deepEqual(schema.$defs.primitive.properties.shape.enum.sort(), Object.keys(SHAPES).sort());
  assert.equal(schema.$defs.length.minimum, LIMITS.minSize);
  assert.equal(schema.$defs.length.maximum, LIMITS.maxSize);
  assert.deepEqual(Object.keys(schema.properties).sort(), ['author_note', 'id', 'primitives', 'title']);
  assert.deepEqual(Object.keys(schema.$defs.primitive.properties).sort(), ['color', 'emissive', 'position', 'rotation_y', 'roughness', 'shape', 'size']);
});

test('the strict parser itself', () => {
  assert.deepEqual(parseStrictJson('{"a":[1,2.5,-3e2,true,false,null,"x\\n"]}'), { a: [1, 2.5, -300, true, false, null, 'x\n'] });
  assert.throws(() => parseStrictJson('{"a":01}'));
  assert.throws(() => parseStrictJson("{'a':1}"));
  assert.throws(() => parseStrictJson('{"a":1,}'));
  assert.throws(() => parseStrictJson('{"a":"\t"}'));
  assert.equal(Object.getPrototypeOf(parseStrictJson('{"a":1}')), Object.prototype);
});
