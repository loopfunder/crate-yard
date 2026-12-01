// The desk describes work. Only the local catalogue contains playable rooms.
export const project = 'crate-yard';
export const validId = id => typeof id === 'string' && /^k\d{3}$/.test(id) && +id.slice(1) >= 1 && +id.slice(1) <= 120;
export const handle = value => typeof value === 'string' && /^~?[a-z\d][a-z\d-]{0,38}$/i.test(value) && value !== 'unknown' ? value : '';
const states = new Set(['claimed','submitted','checked','agreeing']);
const transitions = new Set(['accepted','removed','rejected','released']);
const identity = p => p && JSON.stringify([p.rows,p.title,p.author,p.author_note]);
const dated = value => typeof value === 'string' && Number.isFinite(Date.parse(value));

export class Yard {
  constructor(book) {
    this.book = book;
    this.live = new Map();
    this.latest = new Map();
    this.withdrawn = new Map();
    this.observed = new Map();
    this.seq = -1;
    this.cursor = null;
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
  if (!row) return 'Open';
  const by = handle(row.handle);
  if (row.state === 'accepted') return 'Accepted · awaiting publication';
  if (row.state === 'claimed') return by ? 'Claimed by '+by : 'Claimed';
  return 'Being checked'+(by ? ' · '+by : '');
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
  const timeout = AbortSignal.timeout(8000);
  const res = await fetch(deskUrl(action,cursor), {credentials:'omit',cache:'no-cache',
    signal:signal ? AbortSignal.any([signal,timeout]) : timeout});
  if (!res.ok) throw Error('Unavailable');
  return res.json();
}

// Catalogue polling continues on its normal cadence during desk backoff.
export function watchYard(yard, readBook, changed, read = deskRead, schedule = setTimeout, cancel = clearTimeout, now = Date.now) {
  let running = false, controller, timer, retryAt = 0, failures = 0;
  async function poll() {
    const request = new AbortController();
    controller = request;
    const {signal} = request;
    const started = now();
    const readDesk = started >= retryAt;
    const [local,remote] = await Promise.allSettled([
      readBook(yard.book,signal), readDesk ? read('activity',yard.cursor,signal) : null,
    ]);
    if (signal.aborted) return;
    // Apply withdrawals to the previous publication before evaluating the next one.
    if (readDesk) {
      try {
        if (remote.status !== 'fulfilled') throw remote.reason;
        yard.activity(remote.value);
        failures = retryAt = 0;
      } catch {
        yard.live.clear();
        retryAt = now() + Math.min(240000,15000 * 2 ** Math.min(++failures,4));
      }
    }
    if (local.status === 'fulfilled') yard.publish(local.value,now());
    changed();
    if (!signal.aborted) timer = schedule(poll,Math.max(0,15000 - (now() - started)));

  }
  return enabled => {
    if (enabled === running) return;
    running = enabled;
    if (enabled) void poll();
    else { cancel(timer); controller?.abort(); }
  };
}

export function makeReplay(puzzles,timeline) {
  const rows = timeline?.project === project && Array.isArray(timeline.items) ? timeline.items : [];
  const current = new Map(puzzles.map(p => [p.id,p]));
  const events = [], covered = new Set(), former = new Set();
  for (const row of rows) {
    if (!validId(row?.item_id) || !dated(row.accepted_at)) continue;
    const id = row.item_id;
    const retired = dated(row.removed_at);
    events.push({id,row,at:row.accepted_at,time:Date.parse(row.accepted_at),historical:retired || !current.has(id)});
    if (retired) {
      former.add(id);
      events.push({id,row,at:row.removed_at,time:Date.parse(row.removed_at),remove:true});
    } else covered.add(id);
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
