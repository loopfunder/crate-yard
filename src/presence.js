import { validId, handle, project } from './world.js';

// Fixed room coordinates stay the same when the responsive collection reflows.
export function roomPoint(id) {
  if (!validId(id)) return null;
  const n = Number(id.slice(1))-1;
  return {x:n%10,y:Math.floor(n/10),slot:id};
}

export function presencePeers(state) {
  const peers = [];
  if (state?.enabled !== true || !Array.isArray(state.visitors)) return {peers,count:null};
  for (const raw of state.visitors.slice(0,100)) {
    if (!raw || raw.key === state.selfKey || !Number.isFinite(raw.x) || !Number.isFinite(raw.y)) continue;
    const x = Math.min(9,Math.max(0,Math.round(raw.x)));
    const y = Math.min(11,Math.max(0,Math.round(raw.y)));
    const slot = validId(raw.slot) ? raw.slot : 'k'+String(y*10+x+1).padStart(3,'0');
    peers.push({slot,label:handle(raw.handle) || 'a visitor'});
    if (peers.length === 50) break;
  }
  return {peers,count:Number.isSafeInteger(state.count) && state.count >= 0 ? state.count : null};
}

export function connectPresence(update, load = () => import('https://loopfunder.com/js/world-presence.js')) {
  let wanted = false, generation = 0, channel, queue = Promise.resolve(), point = null, timer, last = -Infinity;
  function send() {
    clearTimeout(timer);
    if (!channel || !point) return;
    const wait = 200 - (performance.now() - last);
    if (wait > 0) { timer = setTimeout(send,Math.ceil(wait)); return; }
    last = performance.now();
    try { channel.move(point); } catch { /* Optional service. */ }
  }
  return {
    focus(id) {
      if (!validId(id) || point?.slot === id) return;
      point = roomPoint(id);
      send();
    },
    enable(value) {
      if (value === wanted) return queue;
      wanted = value;
      const turn = ++generation;
      clearTimeout(timer);
      if (channel) { try { channel.leave?.(); } catch {} channel = null; }
      update(presencePeers(null));
      queue = queue.then(async () => {
        if (!wanted || turn !== generation) return;
        const api = await load();
        if (turn !== generation) return;
        channel = api;
        let session;
        try { session = await api.join(project,{initialPoint:point,onChange:state => {
          if (turn === generation) update(presencePeers(state));
        }}); } catch {
          if (turn === generation) { channel.leave?.(); channel = null; }
          return;
        }
        const joined = session?.move ? session : api;
        if (turn !== generation) { if (joined !== api) joined.leave(); return; }
        if (session === false || session?.active === false) { channel = null; return; }
        channel = joined;
        send();
      }).catch(() => {});
      return queue;
    },
  };
}
