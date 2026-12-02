// The desk describes work. Only the local catalogue contains playable rooms.
export const project = 'crate-yard';
export const validId = id => typeof id === 'string' && /^k\d{3}$/.test(id) && +id.slice(1) >= 1 && +id.slice(1) <= 120;
// Creator seed rooms remain playable. The addition gate reserves these IDs in desk/kit.json.
const seedIds = new Set(['k001','k002','k003']);
export const commissionId = id => validId(id) && !seedIds.has(id);
export const handle = value => typeof value === 'string' && /^~?[a-z\d][a-z\d-]{0,38}$/i.test(value) && value !== 'unknown' ? value : '';
const states = new Set(['claimed','submitted','checked','agreeing']);
const transitions = new Set(['accepted','removed','rejected','released']);
const identity = p => p && JSON.stringify([p.rows,p.title,p.author,p.author_note]);
const dated = value => typeof value === 'string' && Number.isFinite(Date.parse(value));

export class Yard {
  constructor(book) {
    this.book = book;
    this.boardItems = null;
    this.live = new Map();
    this.latest = new Map();
    this.withdrawn = new Map();
    this.observed = new Map();
    this.seq = -1;
    this.cursor = null;
  }

  board(page) {
    this.boardItems = null;
    if (page?.project?.slug !== project || typeof page.project.state !== 'string' || !Array.isArray(page.items)) {
      throw Error('Incomplete board');
    }
    const items = new Map();
    for (const row of page.items) {
      const id = row?.item_id;
      if (!validId(id)) continue;
      if (items.has(id)) throw Error('Duplicate board item');
      items.set(id,row);
    }
    this.boardItems = items;
    this.boardOpen = page.project.state === 'open';
  }

  commission(id) {
    if (!commissionId(id)) return {state:'closed'};
    if (!this.boardItems) return {state:'unknown'};
    const row = this.boardItems.get(id);
    if (!row || row.slot_path !== 'puzzles/'+id+'.json' || !this.book.open?.some(slot => slot.id === id)) return {state:'pending'};
    if (!this.boardOpen) return {state:'closed'};
    if (row.state === 'taken') return {state:'claimed'};
    if (row.state === 'merged') return {state:'accepted'};
    if (row.state === 'submitted' || row.state === 'review') return {state:row.state};
    if (row.state !== 'open') return {state:'closed'};
    if (row.blocked) return {state:'blocked'};
    const marker = this.marker(id);
    if (marker) return marker;
    if (!Number.isSafeInteger(row.live_agents) || row.live_agents < 0) return {state:'unknown'};
    return {state:row.live_agents > 0 ? 'claimed' : 'open'};
  }

  activity(page) {
    if (typeof page?.cursor !== 'string' || !Array.isArray(page.live) || !Array.isArray(page.events)) throw Error('Incomplete activity');
    this.live = new Map(page.live.filter(r => validId(r?.item_id) && states.has(r.state)).map(r => [r.item_id,r]));
    // A first page can contain an entire earlier tenancy of a currently built room.
    const initial = this.cursor === null;
    for (const e of [...page.events].sort((a,b) => a?.seq - b?.seq)) {
      if (!validId(e?.item_id) || !Number.isSafeInteger(e.seq) || e.seq <= this.seq) continue;
      this.seq = e.seq;
      if (!transitions.has(e.kind)) continue;
      const id = e.item_id;
      const prior = this.latest.get(id);
      this.latest.set(id,e);
      if (e.kind === 'removed') {
        this.withdrawn.set(id,identity(this.book.puzzles.find(p => p.id === id)));
        this.observed.delete(id);
      }
      if (e.kind === 'accepted' && this.withdrawn.has(id)) {
        const author = handle(this.book.puzzles.find(p => p.id === id)?.author);
        const oldAuthor = handle(prior?.handle);
        const nextAuthor = handle(e.handle);
        const stillFormer = author && author === oldAuthor && oldAuthor !== nextAuthor;
        if ((initial && !stillFormer) || (author && author === nextAuthor && author !== oldAuthor)) this.withdrawn.delete(id);
      }
    }
    this.cursor = page.cursor;
  }

  publish(book, now = Date.now()) {
    const previous = new Map(this.book.puzzles.map(p => [p.id,p]));
    const next = new Map(book.puzzles.map(p => [p.id,p]));
    const at = new Date(now).toISOString();
    for (const [id] of previous) {
      if (!next.has(id) && validId(id)) {
        this.observed.delete(id);
        const pendingReplacement = this.withdrawn.has(id) && this.latest.get(id)?.kind === 'accepted';
        if (!pendingReplacement && this.latest.get(id)?.kind !== 'removed') this.latest.set(id,{item_id:id,kind:'removed',at});
      }
    }
    for (const p of book.puzzles) {
      if (!validId(p.id)) continue;
      if (!this.book.fallback && (!previous.has(p.id) || identity(previous.get(p.id)) !== identity(p))) {
        this.observed.set(p.id,at);
        if (this.latest.get(p.id)?.kind !== 'accepted') this.latest.delete(p.id);
      }
      if (this.withdrawn.has(p.id) && this.withdrawn.get(p.id) !== identity(p)) this.withdrawn.delete(p.id);
    }
    for (const id of this.withdrawn.keys()) if (!next.has(id)) this.withdrawn.delete(id);
    this.book = book;
  }

  get puzzles() { return this.book.puzzles.filter(p => !this.withdrawn.has(p.id)); }
  credit(room) {
    const event = this.latest.get(room.id);
    return (event?.kind === 'accepted' && handle(event.handle)) || room.author;
  }
  marker(id) {
    const current = this.live.get(id);
    if (current) return current;
    const e = this.latest.get(id);
    return e?.kind === 'accepted' ? {...e,state:'accepted'} : null;
  }
}

export function markerLabel(row) {
  if (!row || row.state === 'unknown') return 'Desk status unavailable';
  if (row.state === 'pending') return 'Pending desk registration';
  if (row.state === 'open') return 'Open';
  if (row.state === 'blocked') return 'Waiting on another commission';
  if (row.state === 'closed') return 'Closed on the desk';
  const by = handle(row.handle);
  if (row.state === 'accepted') return 'Accepted · awaiting publication';
  if (row.state === 'claimed') return by ? 'Claimed by '+by : 'Claimed';
  return 'Being checked'+(by ? ' · '+by : '');
}

// One honest count line: founding rooms are built puzzles that are not desk tickets; the contributors'
// built number and the open/ticket numbers come only from the desk's board read.
export function countLine(puzzles, items) {
  const word = n => n === 1 ? 'puzzle' : 'puzzles';
  if (!(items instanceof Map)) {
    const founding = puzzles.filter(p => !commissionId(p.id)).length;
    return puzzles.length+' '+word(puzzles.length)+' built: '+founding+' founding, '+(puzzles.length-founding)+' by contributors';
  }
  const rows = [...items.values()];
  const founding = puzzles.filter(p => !items.has(p.id)).length;
  const merged = rows.filter(r => r.state === 'merged').length;
  const open = rows.filter(r => r.state === 'open').length;
  const built = founding+merged;
  return built+' '+word(built)+' built: '+founding+' founding, '+merged+' by contributors · '+open+' open of '+rows.length+' tickets';
}

export function placed(by) { return handle(by) ? 'Placed by '+handle(by) : 'Placed · builder unlisted'; }

export function deskUrl(action,cursor) {
  const url = new URL('https://loopfunder.com/api/desk');
  url.searchParams.set('action',action);
  url.searchParams.set('project',project);
  if (cursor) url.searchParams.set('since',cursor);
  return url;
}

export async function deskRead(action,cursor,signal) {
  if (globalThis.navigator?.onLine === false) throw Error('Offline');
  const timeout = AbortSignal.timeout(8000);
  const res = await fetch(deskUrl(action,cursor), {credentials:'omit',cache:'no-cache',
    signal:signal ? AbortSignal.any([signal,timeout]) : timeout});
  if (!res.ok) throw Error('Unavailable');
  return res.json();
}

// Catalogue polling continues on its normal cadence during desk backoff.
export function watchYard(yard, readBook, changed, read = deskRead, schedule = setTimeout, cancel = clearTimeout, now = Date.now) {
  let running = false, controller, timer;
  const retries = new Map();
  function applyRead(action, result, apply, clear) {
    try {
      if (result.status !== 'fulfilled') throw result.reason;
      apply(result.value);
      retries.delete(action);
    } catch {
      clear();
      const failures = (retries.get(action)?.failures ?? 0)+1;
      retries.set(action,{failures,at:now()+15000 * 2 ** Math.min(failures,4)});
    }
  }
  async function poll() {
    const request = new AbortController();
    controller = request;
    const {signal} = request;
    const started = now();
    const due = action => started >= (retries.get(action)?.at ?? 0);
    const activityDue = due('activity'), boardDue = due('board');
    const [local,remote,board] = await Promise.allSettled([
      readBook(yard.book,signal),
      activityDue ? read('activity',yard.cursor,signal) : null,
      boardDue ? read('board',null,signal) : null,
    ]);
    if (signal.aborted) return;
    // Apply withdrawals to the previous publication before evaluating the next one.
    if (activityDue) applyRead('activity',remote,page=>yard.activity(page),()=>yard.live.clear());
    if (boardDue) applyRead('board',board,page=>yard.board(page),()=>{yard.boardItems = null;});
    if (local.status === 'fulfilled') yard.publish(local.value,now());
    changed();
    if (!signal.aborted) timer = schedule(poll,Math.max(0,15000 - (now() - started)));

  }
  return enabled => {
    if (enabled === running) return;
    running = enabled;
    if (enabled) void poll();
    else {
      cancel(timer);
      controller?.abort();
      if (yard.boardItems) { yard.boardItems = null; changed(); }
    }
  };
}

export function makeReplay(puzzles,timeline) {
  const rows = timeline?.project === project && Array.isArray(timeline.items) ? timeline.items : [];
  const current = new Map(puzzles.map(p => [p.id,p]));
  const events = [], covered = new Set(), former = new Set();
  for (const row of rows) {
    if (!validId(row?.item_id) || !dated(row.accepted_at)) continue;
    const id = row.item_id;
    // A removed piece never appears in the public replay; a refill arrives as a normal placement.
    if (dated(row.removed_at)) { former.add(id); continue; }
    events.push({id,row,at:row.accepted_at,time:Date.parse(row.accepted_at),historical:!current.has(id)});
    covered.add(id);
  }
  for (const p of puzzles) if (!covered.has(p.id)) {
    events.push({id:p.id,row:{title:p.title,handle:p.author},time:former.has(p.id) ? Infinity : -Infinity});
  }
  events.sort((a,b) => a.time-b.time || a.id.localeCompare(b.id));
  return {events,duration:Math.min(40000,events.length*250),frame(step) {
    const active = new Map();
    for (const e of events.slice(0,step)) {
      if (!e.remove) active.set(e.id,e);
      else if (active.get(e.id)?.row === e.row) active.delete(e.id);
    }
    if (step === events.length) return puzzles;
    return [...active.values()].map(e => e.historical
      ? {id:e.id,title:typeof e.row.title === 'string' ? e.row.title : e.id,author:handle(e.row.handle),historical:true}
      : current.get(e.id));
  }};
}
