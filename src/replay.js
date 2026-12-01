import { deskRead, makeReplay, placed } from './world.js';

export function replayControls(getRooms, draw, modeChanged, reduced) {
  const byId = id => document.getElementById(id);
  const panel = byId('replay-panel'), range = byId('scrub'), play = byId('replay-play');
  let active = false, revision = 0, historyRead, plan, position, elapsed, tickId, last, playing;
  function pause() {
    cancelAnimationFrame(tickId);
    playing = false;
    byId('replay-caption').setAttribute('aria-live','polite');
    play.textContent = plan && position === plan.events.length ? 'Play again' : 'Play';
  }
  function show(step) {
    position = step;
    range.value = step;
    const rooms = plan.frame(step);
    draw(rooms,step === plan.events.length,plan.events[step-1]);
    const e = plan.events[step-1];
    const date = e?.at ? new Date(e.at).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short',timeZone:'UTC'})+' UTC' : 'Date unrecorded';
    const line = e ? [e.id,e.remove ? 'Removed' : placed(e.row.handle),date].join(' · ') : 'Before the first room';
    byId('replay-caption').textContent = line;
    const count = rooms.length+' '+(rooms.length === 1 ? 'room' : 'rooms');
    byId('replay-count').textContent = count;
    range.setAttribute('aria-valuetext',line+' · '+count);
  }
  function tick(time) {
    if (!playing) return;
    if (last !== undefined) elapsed += (time-last)*Number(byId('speed').value);
    last = time;
    const next = Math.min(plan.events.length,Math.floor(elapsed/plan.duration*plan.events.length));
    if (position !== next) show(next);
    if (next === plan.events.length) pause();
    else tickId = requestAnimationFrame(tick);
  }
  function start() {
    if (!plan?.events.length) return;
    if (position === plan.events.length) show(0);
    elapsed = position*plan.duration/plan.events.length;
    last = undefined;
    playing = true;
    byId('replay-caption').setAttribute('aria-live','off');
    play.textContent = 'Pause';
    tickId = requestAnimationFrame(tick);
  }
  async function set(value,focus = false) {
    if (active === value) return;
    active = value;
    const turn = ++revision;
    pause();
    plan = null;
    panel.hidden = !value;
    delete panel.dataset.ready;
    byId('happening').hidden = value;
    byId('replay-link').hidden = value;
    modeChanged(value);
    if (focus) byId(value ? 'back-live' : 'replay-link').focus();
    if (!value) { draw(null,false); return; }
    play.disabled = range.disabled = true;
    byId('replay-caption').textContent = 'Opening room history…';
    byId('replay-count').textContent = '';
    byId('history-note').textContent = '';
    draw([],false);
    historyRead ??= deskRead('timeline').catch(() => null);
    const history = await historyRead;
    if (turn !== revision) return;
    plan = makeReplay(getRooms(),history);
    byId('history-note').textContent = history?.project !== 'crate-yard' || !Array.isArray(history?.items)
      ? 'Showing published order. Dates are unavailable.' : history.truncated ? 'Showing the available history.' : '';
    range.max = plan.events.length;
    range.disabled = play.disabled = !plan.events.length;
    show(0);
    pause();
    panel.dataset.ready = 'true';
    if (!reduced.matches && !document.hidden) start();
  }
  function navigate(value) {
    const url = new URL(location.href);
    if (value) url.searchParams.set('replay','1'); else url.searchParams.delete('replay');
    url.hash = 'collection';
    history.pushState(null,'',url);
    void set(value,true);
  }
  byId('replay-link').onclick = e => {
    if (e.metaKey || e.altKey || e.shiftKey || e.ctrlKey) return;
    e.preventDefault(); navigate(true);
  };
  byId('back-live').onclick = () => navigate(false);
  play.onclick = () => playing ? pause() : start();
  range.oninput = () => { if (plan) { show(range.valueAsNumber); pause(); } };
  const sync = () => set(new URLSearchParams(location.search).get('replay') === '1');
  window.addEventListener('popstate',sync);
  document.addEventListener('visibilitychange',() => { if (document.hidden) pause(); });
  reduced.addEventListener('change',() => { if (reduced.matches) pause(); });
  return {sync,get active() { return active; }};
}
