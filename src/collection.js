import { Yard, watchYard, markerLabel, placed, handle, validId, countLine } from './world.js';
import { mountScoreboard } from './scoreboard.js';
import { connectPresence } from './presence.js';
import { replayControls } from './replay.js';

const get = id => document.getElementById(id);
function node(tag, label, cls) {
  const el = document.createElement(tag);
  if (label != null) el.textContent = label;
  if (cls) el.className = cls;
  return el;
}
function setText(el,label) { if (el.textContent !== label) el.textContent = label; }
function estimate(slot) {
  const {tier,effort} = slot.detail;
  return [slot.id,tier,effort.minutes+' min',effort.model].join(' · ');
}

const versions = new WeakMap();

// Keep unchanged cards in place across reads so focus and scroll survive a heartbeat.
function syncCards(list, entries, create, update) {
  const old = new Map([...list.children].map(el => [el.dataset.room,el]));
  entries.forEach((entry,i) => {
    const key = JSON.stringify(entry,(k,v) => k === 'position' ? undefined : v);
    let el = old.get(entry.id);
    if (!el || versions.get(el) !== key) {
      const replacement = create(entry);
      versions.set(replacement,key);
      replacement.dataset.room = entry.id;
      const hadFocus = el?.contains(document.activeElement);
      el?.replaceWith(replacement);
      el = replacement;
      if (hadFocus) el.querySelector('a,button')?.focus({preventScroll:true});
    }
    update(el,entry);
    if (list.children[i] !== el) list.insertBefore(el,list.children[i] ?? null);
    old.delete(entry.id);
  });
  for (const el of old.values()) el.remove();
}

function slotCard(slot) {
  const li = node('li',null,'puzzle-card slot-card');
  const button = node('button',null,'slot-button');
  button.type = 'button';
  button.setAttribute('aria-label',slot.title);
  button.setAttribute('aria-haspopup','dialog');
  const image = node('img',null,'study-plate');
  image.src = './'+slot.detail.preview;
  image.alt = '';
  image.loading = 'lazy';
  const body = node('span',null,'slot-body');
  const status = node('span',null,'room-state');
  status.id = 'state-'+slot.id;
  body.append(node('span',estimate(slot),'mono'),node('strong',slot.title,'card-title'),status);
  button.setAttribute('aria-describedby',status.id);
  button.append(image,body);
  li.append(button);
  return li;
}

function relative(at) {
  const age = Math.max(0,(Date.now()-Date.parse(at))/1000);
  if (!Number.isFinite(age)) return '';
  if (age < 60) return 'just now';
  if (age < 3600) return Math.floor(age/60)+'m ago';
  if (age < 86400) return Math.floor(age/3600)+'h ago';
  return Math.floor(age/86400)+'d ago';
}

function happenings(yard) {
  const built = new Map(yard.puzzles.map(p => [p.id,p]));
  const open = new Map((yard.book.open ?? []).map(s => [s.id,s]));
  const live = [], recent = [];
  for (const [id,r] of yard.live) {
    if (!built.has(id)) live.push({id,title:open.get(id)?.title || r.title || id,label:markerLabel(r),at:r.since});
  }
  for (const [id,e] of yard.latest) {
    if (!built.has(id) && yard.live.has(id)) continue;
    if (e.kind === 'removed') continue; // removals stay out of the public feed
    let label;
    if (e.kind === 'accepted') label = built.has(id) ? placed(handle(e.handle) || built.get(id).author) : markerLabel({state:'accepted'});
    else label = {rejected:'Submission declined',released:'Claim released'}[e.kind];
    recent.push({id,title:built.get(id)?.title || open.get(id)?.title || e.title || id,label,at:e.at});
  }
  for (const p of built.values()) if (!yard.latest.has(p.id) && validId(p.id)) {
    recent.push({id:p.id,title:p.title,label:placed(p.author),at:yard.observed.get(p.id)});
  }
  recent.sort((a,b) => (Date.parse(b.at)||0)-(Date.parse(a.at)||0));
  return [...live,...recent.slice(0,5)];
}

export function mountCollection({book,loadBook,bookCard,renderAuthor,progress,onWorldChange,drawLead}) {
  const yard = new Yard(book);
  const drawScoreboard = mountScoreboard(get('scoreboard'));
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const dialog = get('slot-dialog'), filter = get('tier-filter');
  const closeButton = dialog.querySelector('form[method="dialog"] button');
  closeButton.addEventListener('keydown',event => {
    // Close is the only remaining control while the claim link is hidden.
    if (event.key === 'Tab' && get('claim-action').hidden && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
    }
  });
  let selected, frame = null, atEnd = false, stepEvent, replaying = false, pageActive = true;
  let wanted = !reduced.matches, preference = null, visitors = {peers:[],count:null};
  let previousIds = new Set(yard.puzzles.map(p => p.id));
  let lastStrip = '', lastRows = new Map();
  let detailRoom;

  function paintVisitors() {
    for (const old of document.querySelectorAll('.visitors')) old.remove();
    setText(get('people-count'),visitors.count === null ? '' : visitors.count+(visitors.count === 1 ? ' person here' : ' people here'));
    const groups = new Map();
    for (const p of visitors.peers) {
      if (!groups.has(p.slot)) groups.set(p.slot,[]);
      groups.get(p.slot).push(p.label);
    }
    for (const [id,labels] of groups) {
      const el = document.querySelector('[data-room="'+id+'"]');
      if (!el) continue;
      const badge = node('span','● '+labels.length,'visitors');
      badge.title = labels.join(', ');
      badge.setAttribute('aria-label',labels.length+' looking here: '+badge.title);
      el.append(badge);
      if (detailRoom === id) get('board').parentElement.append(badge.cloneNode(true));
    }
  }
  const presence = connectPresence(update => { visitors = update; paintVisitors(); });
  function syncPresence() {
    get('visitors-tools').hidden = replaying;
    get('people').setAttribute('aria-pressed',String(wanted));
    setText(get('people'),wanted ? 'Hide visitors' : 'Show visitors');
    void presence.enable(pageActive && !document.hidden && !replaying && wanted);
  }
  get('people').onclick = () => { preference = !wanted; wanted = preference; syncPresence(); };
  reduced.addEventListener('change',() => {
    wanted = preference ?? !reduced.matches;
    syncPresence();
  });
  function point(e) {
    const id = e.target.closest?.('[data-room]')?.dataset.room;
    if (id) presence.focus(id);
  }
  for (const name of ['pointerover','focusin']) get('book').addEventListener(name,point);

  function showDialog(id) {
    const slot = yard.book.open?.find(s => s.id === id);
    if (!slot) return;
    selected = id;
    presence.focus(id);
    get('slot-title').textContent = slot.title;
    const img = get('slot-picture');
    img.src = './'+slot.detail.preview;
    img.alt = 'Commission illustration for '+slot.title;
    get('slot-meta').textContent = estimate(slot);
    get('slot-summary').textContent = slot.detail.summary;
    get('slot-effort').textContent = slot.detail.effort.why;
    get('slot-needs').replaceChildren(...slot.detail.needs.map(s => node('li',s)));
    const row = yard.commission(id);
    setText(get('slot-status'),markerLabel(row));
    const claimable = row.state === 'open' && !replaying;
    const link = get('claim-link');
    if (!claimable && document.activeElement === link) closeButton.focus();
    get('claim-action').hidden = !claimable;
    if (!claimable) link.removeAttribute('href');
    else link.href = 'https://loopfunder.com/help-build/crate-yard?claim='+encodeURIComponent(id);
    if (!dialog.open) dialog.showModal();
  }
  dialog.addEventListener('close',() => {
    if (dialog.open) return;
    const id = selected;
    selected = null;
    if (location.hash === '#'+id && !yard.puzzles.some(p => p.id === id)) history.replaceState(null,'',location.pathname+location.search+'#commissions');
    const target = document.querySelector('[data-room="'+id+'"] :is(button,.puzzle-link)');
    if (get('play').hidden) (target ?? get('collection')).focus({preventScroll:true});
  });
  get('slot-list').addEventListener('click',e => {
    const el = e.target.closest('.slot-button');
    if (el) showDialog(el.closest('li').dataset.room);
  });

  function paintStrip() {
    const rows = happenings(yard);
    const signature = JSON.stringify(rows.map(r => [r.id,r.title,r.label,relative(r.at)]));
    if (lastStrip === signature) return;
    lastStrip = signature;
    const lines = rows.map(r => [r.title,r.label,relative(r.at)].filter(Boolean).join(' · '));
    get('activity-list').replaceChildren(...(lines.length ? lines : ['Waiting for room activity.']).map(s => node('li',s)));
    const changes = rows.filter(r => lastRows.get(r.id) !== r.label).map(r => r.title+' · '+r.label);
    if (changes.length) setText(get('activity-change'),changes.join('. '));
    lastRows = new Map(rows.map(r => [r.id,r.label]));
  }

  function draw() {
    const puzzles = yard.puzzles;
    drawScoreboard(yard, replaying);
    const shown = frame ?? puzzles;
    const open = yard.book.open ?? [];
    const showSlots = !replaying || atEnd;
    const slots = showSlots ? open.filter(s => filter.value === 'all' || filter.value === s.detail.tier) : [];
    get('commissions').hidden = !showSlots || !open.length;
    get('empty').hidden = replaying || puzzles.length > 0;
    get('book-message').hidden = !yard.book.fallback;
    get('loading').hidden = true;
    setText(get('book-count'),frame ? shown.length+' '+(shown.length === 1 ? 'puzzle' : 'puzzles') : countLine(puzzles,yard.boardItems));
    if (!replaying) drawLead?.(puzzles);
    const first = puzzles.find(p => p.tier === 'showcase') ?? puzzles[0];
    get('start-puzzle').hidden = !first;
    if (first) {
      get('start-puzzle').href = '#'+first.id;
      setText(get('start-label'),'Play '+first.title);
    }
    setText(get('start-info'),first ? first.min_pushes+' minimum '+(first.min_pushes === 1 ? 'push' : 'pushes') : 'Awaiting the first puzzle');
    const statuses = new Map(slots.map(slot => [slot.id,yard.commission(slot.id)]));
    if (!yard.boardItems) {
      setText(get('slot-count'),'Desk status unavailable');
    } else {
      const tally = new Map();
      for (const {state} of statuses.values()) {
        const label = {open:'open',pending:'pending registration',unknown:'unconfirmed',closed:'closed',blocked:'blocked'}[state] ?? 'in progress';
        tally.set(label,(tally.get(label) ?? 0)+1);
      }
      const counts = ['open','in progress','pending registration','blocked','closed','unconfirmed']
        .filter(label=>tally.has(label)).map(label=>tally.get(label)+' '+label);
      setText(get('slot-count'),counts.join(' · ') || '0 commissions');
    }
    syncCards(get('slot-list'),slots,slotCard,(el,s) => {
      const r = statuses.get(s.id);
      el.dataset.state = r.state;
      const status = el.querySelector('.room-state');
      setText(status,markerLabel(r));
      el.querySelector('button').title = status.textContent;
    });
    syncCards(get('puzzle-list'),shown,p => {
      if (!p.historical) return bookCard(p,progress.get(p.id));
      const el = node('li',null,'puzzle-card historical');
      el.append(node('span','Historical room · '+p.id,'mono'),node('h3',p.title,'card-title'));
      return el;
    },(el,p) => {
      const credit = !replaying || atEnd ? yard.credit(p) : p.author;
      const author = el.querySelector('.card-author');
      if (author && author.dataset.credit !== (credit || '')) {
        renderAuthor(author,credit,validId(p.id) ? 'Placed by ' : 'By ');
        author.dataset.credit = credit || '';
      }
      if (p.historical && !el.querySelector('.placed')) el.append(node('p',placed(credit),'placed'));
      if ((!previousIds.has(p.id) || (stepEvent?.id === p.id && !stepEvent.remove)) && validId(p.id)) {
        el.classList.remove('arriving');
        el.classList.add('arriving');
      }
      const score = progress.get(p.id);
      if (score !== undefined) {
        let solved = el.querySelector('.card-solved');
        if (!solved) { solved = node('p',null,'card-solved'); el.append(solved); }
        setText(solved,'✓ Solved · Your best '+score+(score === 1 ? ' push' : ' pushes'));
      }
    });
    previousIds = new Set(shown.map(p => p.id));
    if (selected && dialog.open) {
      if (open.some(s => s.id === selected) && showSlots) showDialog(selected); else dialog.close();
    }
    if (!replaying) paintStrip();
    paintVisitors();
  }
  filter.addEventListener('change',draw);
  const watch = watchYard(yard,(previous,signal) => loadBook((url,opts) =>
    fetch(url,{...opts,signal:AbortSignal.any([opts.signal,signal])}),previous),() => { draw(); onWorldChange(); });
  function sync() { watch(pageActive && !document.hidden && !replaying); syncPresence(); }
  const player = replayControls(() => yard.book.fallback ? [] : yard.puzzles,(rooms,end,event) => {
    frame = rooms; atEnd = end; stepEvent = event; draw();
  },value => {
    replaying = value;
    get('book').classList.toggle('replaying',value);
    get('book-count').setAttribute('aria-live',value ? 'off' : 'polite');
    sync();
  },reduced);
  document.addEventListener('visibilitychange',sync);
  // Invalidate availability on a network change while keeping local catalogue polling alive.
  function networkChanged() { watch(false); sync(); }
  window.addEventListener('offline',networkChanged);
  window.addEventListener('online',networkChanged);
  window.addEventListener('pagehide',() => { pageActive = false; sync(); });
  window.addEventListener('pageshow',() => { pageActive = true; sync(); });
  return {get puzzles() { return yard.puzzles; }, draw,
    detail(id) {
      detailRoom = id;
      if (id && player.active) {
        const url = new URL(location.href);
        url.searchParams.delete('replay');
        history.replaceState(null,'',url);
        void player.sync();
      }
      get(id ? 'room-tools' : 'book-tools').append(get('visitors-tools'));
      if (id) presence.focus(id);
      paintVisitors();
    },
    openSlot(id) {
      if (replaying || !yard.book.open?.some(s => s.id === id)) return false;
      showDialog(id); return true;
    },
    start() { draw(); void player.sync(); sync(); }};
}
