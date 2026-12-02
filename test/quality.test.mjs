import test from 'node:test';
import assert from 'node:assert/strict';
import { roomDistance, directPushes } from '../tools/desk-check/lib/room-quality.mjs';
import { parseLevel } from '../tools/desk-check/lib/solver.mjs';

const room = ['#######','#.   .#','#     #','#$   $#','#  @  #','#######'];
test('direct hauling matches different crates to different destinations', () => {
  assert.equal(directPushes(parseLevel(room)), 4);
});
test('moving the keeper, reflecting or padding the room buys no distance', () => {
  const shifted = room.map(row => '#' + [...row.replace('  @  ',' @   ')].reverse().join('') + '#');
  assert.equal(roomDistance(room, shifted), 0);
  const edited = [...shifted];
  edited[2] = '## #   ##';
  assert.equal(roomDistance(room, edited), 1);
});

test('the publishing renderer distinguishes an open study from its filled board', async () => {
  const { thumbnailSet } = await import('../tools/make-thumbs.mjs');
  const { buildAllItems } = await import('../tools/desk-check/make-items.mjs');
  const [item] = buildAllItems();
  const open = thumbnailSet([item], []);
  assert.match(open.get('slot-k001.svg'), /starter/i);
  const filled = thumbnailSet([item], [{id:item.item_id,rows:room,title:'Workshop'}]);
  assert.equal(filled.get('slot-k001.svg'), filled.get('k001.svg'));
  assert.notEqual(filled.get('k001.svg'), open.get('slot-k001.svg'));
  assert.match(filled.get('k001.svg'), /Workshop/);
  assert.ok(Buffer.byteLength(filled.get('k001.svg')) < 20000);
});

test('the book loader carries the open commissions alongside the playable collection', async () => {
  const { loadBook } = await import('../src/main.js');
  const open = [{id:'k011',title:'Pocket siding',detail:{tier:'starter',summary:'A small rail room with an inset destination.',effort:{minutes:10,model:'light',why:'Short haul'},needs:['Two loads'],preview:'thumbs/slot-k011.svg'}}];
  const result = await loadBook(async () => ({ok:true,json:async () => ({puzzles:[],open})}));
  assert.deepEqual(result.open,open);
});

import { readFileSync } from 'node:fs';
import { checkPuzzle, loadSpec } from '../tools/desk-check/puzzle.mjs';
import { canonicalKey } from '../tools/desk-check/lib/solver.mjs';
const studiedPushes = { k011:13, k021:24, k042:42, k049:70 };
const textOf = path => readFileSync(new URL('../'+path, import.meta.url),'utf8');
const references = ['k001','k002','k003'].map(id => {
  const { rows } = JSON.parse(textOf('puzzles/'+id+'.json'));
  return { name:id+'.json', rows, key:canonicalKey(parseLevel(rows)) };
});
for (const [id, pushes] of Object.entries(studiedPushes)) {
  const spec = loadSpec(new URL('../desk/items/', import.meta.url).pathname,id);
  test(id + ' worked route demonstrates its tier but cannot earn a ticket', () => {
    const text = textOf('test/fixtures/rooms/'+id+'.json');
    const result = checkPuzzle(text,{expectedId:id,spec,existing:references});
    assert.equal(result.stats?.pushes,pushes);
    assert.deepEqual(result.errors, ['published teaching layout: design an original room']);
    assert.equal(result.ok,false);
  });
  if (id === 'k049') continue;
  test(id + ' short route misses its tier', () => {
    const text = textOf('test/fixtures/rooms/lazy-'+id+'.json');
    const result = checkPuzzle(text,{expectedId:id,spec,existing:references});
    assert.equal(result.ok,false);
    assert.match(result.errors.join(' '), /shortest solution is .*requires at least/);
  });
}

test('a reflected teaching plan with a new slot, title and keeper is still reserved', () => {
  const id = 'k013';
  const spec = loadSpec(new URL('../desk/items/', import.meta.url).pathname,id);
  const original = JSON.parse(textOf('test/fixtures/rooms/k011.json'));
  const rows = original.rows.map(row => [...row.replace('@',' ')].reverse().join(''));
  rows[1] = rows[1].replace(' ', '@');
  const result = checkPuzzle(JSON.stringify({id,title:'Siding practice',rows}),{expectedId:id,spec,existing:references});
  assert.match(result.errors.join(' '),/published teaching layout/);
});

test('the short showcase route also cannot earn a lower-tier ticket', () => {
  const id = 'k034';
  const spec = loadSpec(new URL('../desk/items/', import.meta.url).pathname,id);
  const original = JSON.parse(textOf('test/fixtures/rooms/lazy-k042.json'));
  const result = checkPuzzle(JSON.stringify({...original,id}),{expectedId:id,spec,existing:references});
  assert.match(result.errors.join(' '),/published teaching layout/);
});

test('an almost identical room fails with a measured shortage and peer id', () => {
  const text = textOf('test/fixtures/rooms/k011.json');
  const peer = JSON.parse(text);
  peer.rows[1] = '##    #';
  const existing = [{name:'k099.json',rows:peer.rows,key:canonicalKey(parseLevel(peer.rows))}];
  const spec = JSON.parse(textOf('desk/items/k011.json')).spec;
  assert.match(checkPuzzle(text,{spec,existing}).errors.join(' '),/distance 1 from puzzles\/k099.json.*6.*short by 5/);
});

test('publication alone can revalidate the exact historical bytes under their original rules', async () => {
  const { mkdtempSync,mkdirSync,writeFileSync,rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { createHash } = await import('node:crypto');
  const { runTemplateCheck } = await import('../tools/desk-check/template-check.mjs');
  const root = mkdtempSync(join(tmpdir(),'room-archive-'));
  const path = 'puzzles/k011.json';
  const item = JSON.parse(textOf('desk/items/k011.json'));
  const text = textOf('test/fixtures/rooms/lazy-k011.json');
  try {
    mkdirSync(join(root,'puzzles'));
    mkdirSync(join(root,'desk/items'),{recursive:true});
    writeFileSync(join(root,'desk/items/k011.json'),JSON.stringify(item));
    const { quality, ...old } = item.spec;
    old.min_pushes = 8;
    const sha256 = createHash('sha256').update(text).digest('hex');
    writeFileSync(join(root,'desk/legacy.json'),JSON.stringify({ k011:{sha256,spec:old} }));
    const submission = {root,text,path,itemId:'k011'};
    assert.equal((await runTemplateCheck(submission)).accepted,false);
    assert.equal((await runTemplateCheck({...submission,published:true})).accepted,true);
    assert.equal((await runTemplateCheck({...submission,published:true,text:text+' '})).accepted,false);
    delete item.spec.quality;
    writeFileSync(join(root,'desk/items/k011.json'),JSON.stringify(item));
    assert.match((await runTemplateCheck(submission)).reason,/spec/);
  } finally { rmSync(root,{recursive:true,force:true}); }
});
