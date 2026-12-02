import test from 'node:test';
import assert from 'node:assert/strict';
import { loadBook } from '../src/main.js';

test('a failed publication refresh keeps the last playable collection and open slots', async () => {
  const previous = { puzzles: [], open: [], fallback: false };
  const result = await loadBook(async () => { throw Error('Offline'); }, previous);
  assert.strictEqual(result, previous);
});

import { readFileSync } from 'node:fs';
import { Yard, markerLabel, deskUrl, makeReplay, watchYard, countLine } from '../src/world.js';
import { connectPresence, presencePeers } from '../src/presence.js';

const fixture = name => JSON.parse(readFileSync(new URL('./fixtures/yard-'+name+'.json',import.meta.url)));
const recorded = fixture('activity'), history = fixture('timeline');
const book = puzzles => ({puzzles,open:[],fallback:false});
const room = {id:'k004',title:'Published room',author:'~neon-builder',rows:['local art']};

test('recorded acceptance, withdrawal and replacement keep the current placement and exact handle', () => {
  const yard = new Yard(book([room]));
  yard.activity(recorded);
  assert.equal(yard.cursor,recorded.cursor);
  assert.equal(yard.latest.get(room.id).handle,'~neon-builder');
  assert.deepEqual(yard.puzzles,[room]);
  yard.activity({...recorded,events:recorded.events.slice(0,2)});
  assert.equal(yard.latest.get(room.id).kind,'accepted');
  assert.equal(deskUrl('activity','a/b+c').searchParams.get('since'),'a/b+c');
});

test('lease snapshots mark claimed and checking slots and terminal events reconcile against published art', () => {
  const yard = new Yard(book([]));
  let seq = 0;
  function send(state,kind = state) {
    seq++;
    const row = {item_id:room.id,handle:'ada',at:recorded.now,since:recorded.now};
    yard.activity({now:recorded.now,cursor:String(seq),live:state ? [{...row,state}] : [],
      events:[{...row,seq,kind,rows:['untrusted board']}]});
  }
  send('claimed'); assert.equal(markerLabel(yard.marker(room.id)),'Claimed by ada');
  send(null,'released'); assert.equal(yard.marker(room.id),null);
  send('claimed');
  for (const s of ['submitted','checked','agreeing']) {
    send(s); assert.equal(markerLabel(yard.marker(room.id)),'Being checked · ada');
  }
  send(null,'rejected'); assert.equal(yard.marker(room.id),null);
  send(null,'accepted'); assert.deepEqual(yard.puzzles,[]);
  assert.equal(markerLabel(yard.marker(room.id)),'Accepted · awaiting publication');
  yard.publish(book([room])); assert.deepEqual(yard.puzzles,[room]);
  send(null,'removed');
  yard.publish(book([room])); assert.deepEqual(yard.puzzles,[]);
  send(null,'accepted');
  yard.publish(book([room])); assert.deepEqual(yard.puzzles,[]);
  const replacement = {...room,rows:['new published art']};
  yard.publish(book([replacement])); assert.deepEqual(yard.puzzles,[replacement]);
});

test('replay leaves removed pieces out, shows the refill as a normal arrival, includes undated seeds and returns the exact live order', () => {
  const seed = {id:'k001',title:'Seed'}, puzzles = [room,seed];
  const items = history.items.filter(r => r.item_id === room.id).reverse();
  const plan = makeReplay(puzzles,{...history,items});
  assert.equal(plan.events.length,2);
  assert.ok(plan.events.every(e => !e.remove && e.row.handle !== '~pilot-builder'));
  assert.deepEqual(plan.frame(0),[]);
  assert.deepEqual(plan.frame(1),[seed]);
  assert.strictEqual(plan.frame(2),puzzles);
  assert.equal(plan.duration,500);
  const partial = makeReplay(puzzles,{...history,items:[items[1]],truncated:true});
  assert.equal(partial.events.length,2);
  assert.equal(partial.events.at(-1).id,room.id);
  assert.strictEqual(partial.frame(partial.events.length),puzzles);
  const offline = makeReplay(puzzles,null);
  assert.equal(offline.events.length,2);
  assert.deepEqual(offline.frame(2),puzzles);
});

test('one count line separates founding rooms from contributors and takes open and ticket numbers only from the desk', () => {
  const built = ['k001','k002','k003','k004','k019'].map(id => ({id}));
  const items = new Map([['k004','merged'],['k019','merged'],['k020','merged'],['k011','open'],['k013','open'],['k014','taken']]
    .map(([item_id,state]) => [item_id,{item_id,state}]));
  assert.equal(countLine(built,items),'6 puzzles built: 3 founding, 3 by contributors · 2 open of 6 tickets');
  assert.equal(countLine(built,null),'5 puzzles built: 3 founding, 2 by contributors');
  assert.doesNotMatch(countLine(built,null),/open|ticket/);
  assert.equal(countLine([{id:'k001'}],new Map()),'1 puzzle built: 1 founding, 0 by contributors · 0 open of 0 tickets');
});

test('desk backoff keeps polling the publication and a paused read cannot mutate the yard', async () => {
  const yard = new Yard(book([]));
  let calls = 0, local = 0, time = 0, scheduled, cancelled = false;
  let resolvePending;
  const watch = watchYard(yard,async () => { local++; return book([room]); },() => {},async action => {
    if (action === 'board') return deskBoard([]);
    calls++;
    if (calls === 1) throw Error('Desk unavailable');
    return new Promise(resolve => {resolvePending=resolve;});
  },(fn,ms) => { assert.equal(ms,15000); scheduled=fn; return 8; },id => { cancelled = id === 8; },() => time);
  watch(true); await new Promise(setImmediate);
  assert.equal(calls,1); assert.deepEqual(yard.puzzles,[room]);
  time=15000; await scheduled();
  assert.equal(local,2); assert.equal(calls,1);
  time=30000; const pending=scheduled();
  watch(false); assert.ok(cancelled);
  resolvePending(recorded); await pending;
  assert.equal(yard.cursor,null);
});

test('optional presence caps valid peers, hides self, uses stable slot coordinates and leaves on hide', async () => {
  const updates=[],moves=[];
  let left=0;
  const raw={slot:room.id,key:'peer',x:2,y:3,handle:'<b>bad</b>'};
  const api={join(project,opts) {
    assert.equal(project,'crate-yard');
    opts.onChange({enabled:true,count:80,selfKey:'self',visitors:[{...raw,key:'self'},{x:NaN,y:5},...Array(80).fill(raw)]});
    return {active:true,move:p=>moves.push(p),leave:()=>left++};
  }};
  const presence=connectPresence(update=>updates.push(update),async()=>api);
  presence.focus('k042'); await presence.enable(true);
  assert.deepEqual(moves,[{slot:'k042',x:1,y:4}]);
  assert.equal(updates.at(-1).peers.length,50);
  assert.deepEqual(updates.at(-1).peers[0],{slot:room.id,label:'a visitor'});
  assert.equal(updates.at(-1).count,80);
  await presence.enable(false); assert.equal(left,1);
  assert.deepEqual(updates.at(-1),{peers:[],count:null});
  assert.deepEqual(presencePeers({enabled:false,visitors:[raw]}),{peers:[],count:null});
});

test('a desk removal and reacceptance in the same refresh cannot hide the already published replacement', async () => {
  const yard = new Yard(book([{...room,author:'~pilot-builder'}]));
  const [old,removed,replacement] = recorded.events.filter(e=>e.item_id===room.id);
  yard.activity({...recorded,cursor:'old',events:[old]});
  let respond;
  const watch=watchYard(yard,async()=>book([room]),()=>{},async action=>action === 'board' ? deskBoard([]) : new Promise(r=>{respond=r;}));
  watch(true);
  await new Promise(setImmediate);
  respond({...recorded,events:[removed,replacement]}); await new Promise(setImmediate);
  watch(false);
  assert.deepEqual(yard.puzzles,[room]);
});

test('initial history never labels a still-published former tenant as its replacement', () => {
  const yard = new Yard(book([{...room,author:'~pilot-builder'}]));
  yard.activity(recorded);
  assert.deepEqual(yard.puzzles,[]);
  yard.publish(book([room]));
  assert.deepEqual(yard.puzzles,[room]);
});

test('hiding during a pending presence join stops the active publisher immediately', async () => {
  let finish, leaving = 0, started;
  const began = new Promise(resolve=>{started=resolve;});
  const api={join() {started();return new Promise(resolve=>{finish=resolve;});},move(){},leave(){leaving++;}};
  const updates=[];
  const presence=connectPresence(s=>updates.push(s),async()=>api);
  const joining=presence.enable(true);
  await began;
  const closed=presence.enable(false);
  const stopped=leaving;
  finish({active:false});
  await Promise.all([joining,closed]);
  assert.equal(stopped,1);
  assert.equal(updates.at(-1).count,null);
});

const commissionRow = (id, props = {}) => ({
  item_id:id, state:'open', slot_path:'puzzles/'+id+'.json', live_agents:0, ...props,
});
const deskBoard = (items, state = 'open') => ({project:{slug:'crate-yard',state},items});

test('only a permitted, available board row can open a published commission', () => {
  const ids = ['k011','k021','k034','k042','k049','k064','k065','k066','k120'];
  const yard = new Yard({...book([room]),open:ids.map(id=>({id}))});
  const state = id => yard.commission(id).state;
  assert.equal(state('k011'),'unknown');
  const rows = [commissionRow('k011'),commissionRow('k021',{blocked:true}),
    commissionRow('k042',{live_agents:1}),commissionRow('k049',{state:'merged'}),
    commissionRow('k064',{slot_path:'puzzles/k011.json'}),commissionRow('k065',{state:'review'}),
    commissionRow('k066',{state:'declined'}),commissionRow('k120'),commissionRow('k121'),
    commissionRow(room.id)];
  yard.board(deskBoard(rows));
  assert.deepEqual(ids.map(state), ['open','blocked','pending','claimed','accepted','pending','review','closed','open']);
  assert.notEqual(state('k121'),'open');
  assert.notEqual(state(room.id),'open');
  yard.activity({...recorded,events:[],live:[{item_id:'k011',state:'claimed',handle:'ada'}]});
  assert.equal(markerLabel(yard.commission('k011')),'Claimed by ada');
  yard.board(deskBoard(rows,'paused'));
  assert.notEqual(state('k120'),'open');
  for (const invalid of [{...deskBoard(rows),project:{slug:'other',state:'open'}},deskBoard([rows[0],rows[0]])]) {
    assert.throws(()=>yard.board(invalid));
    assert.equal(state('k120'),'unknown');
  }
});

test('a failed board refresh and a paused watcher revoke earlier open status', async () => {
  const source = {...book([]),open:[{id:'k011'}]};
  const yard = new Yard(source);
  let poll, time=0, fail=false;
  const watch = watchYard(yard,async()=>source,()=>{},async action=>{
    if (action === 'activity') return {...recorded,events:[],live:[]};
    assert.equal(action,'board');
    if (fail) throw Error('Desk offline');
    return deskBoard([commissionRow('k011')]);
  },fn=>{poll=fn;return 1;},()=>{},()=>time);
  watch(true); await new Promise(setImmediate);
  assert.equal(yard.commission('k011').state,'open');
  fail=true; time+=15000; await poll();
  assert.equal(yard.commission('k011').state,'unknown');
  fail=false; time+=60000; await poll();
  assert.equal(yard.commission('k011').state,'open');
  watch(false);
  assert.equal(yard.commission('k011').state,'unknown');
});

test('creator seeds stay outside commissions even if both the source and desk list them as open', async () => {
  const json = path => JSON.parse(readFileSync(new URL('../'+path,import.meta.url)));
  const {seedIds} = json('desk/kit.json');
  const ids = Array.from({length:120},(_,i)=>'k'+String(i+1).padStart(3,'0'));
  const example = json('desk/items/k011.json');
  const open = ids.map(id=>({id,title:example.title,detail:{...example.detail,preview:'thumbs/slot-'+id+'.svg'}}));
  const yard = new Yard({...book([]),open});
  yard.board(deskBoard(ids.map(id=>commissionRow(id))));
  const permitted = ids.filter(id=>!seedIds.includes(id));
  assert.deepEqual(ids.filter(id=>yard.commission(id).state === 'open'),permitted);
  const index = await loadBook(async()=>({ok:true,json:async()=>({puzzles:[],open})}));
  assert.deepEqual(index.open.map(slot=>slot.id),permitted);
  yard.board(deskBoard([commissionRow('k011',{state:'taken'})]));
  assert.notEqual(yard.commission('k011').state,'open');
});
