// Optional headless interaction checks. No live desk calls or presence writes.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { launchViewer, servePages, origin, root } from './viewer-browser.mjs';

const read = async path => JSON.parse(await readFile(new URL(path,root)));
const source = await read('puzzles/index.json');
const timeline = await read('test/fixtures/yard-timeline.json');
const recorded = await read('test/fixtures/yard-activity.json');
const byId = id => source.puzzles.find(p => p.id === id);
const arriving = byId('k012');
const boardFile = process.argv.find(arg=>arg.startsWith('--board-fixture='))?.slice('--board-fixture='.length);
const firstId = source.open[0].id;
const board = boardFile ? JSON.parse(await readFile(boardFile,'utf8')) : {
  project:{slug:'crate-yard',state:'open'},items:[{item_id:firstId,slot_path:'puzzles/'+firstId+'.json',state:'open',live_agents:0}],
};
const boardOpen = new Set(board.items.filter(row=>row.state==='open' && row.live_agents===0 && !row.blocked &&
  row.slot_path==='puzzles/'+row.item_id+'.json').map(row=>row.item_id));
const slot = source.open.find(s=>boardOpen.has(s.id));
assert.ok(board.project.state === 'open' && slot,'Interaction checks require a board fixture with a claimable source commission');
const publicHeaders = {'access-control-allow-origin':'*'};
const presenceModule = `
  export function join(project,{onChange}) {
    window.testVisits = {project,moves:[],left:0};
    onChange({enabled:true,count:3,selfKey:'self',visitors:[
      {key:'self',x:0,y:0,slot:'k001'}, {key:'peer',x:0,y:1,slot:'${slot.id}',handle:'ada'},
      {key:'room-peer',x:0,y:1,slot:'k003',handle:'lee'}]});
    return {active:true,move:p=>window.testVisits.moves.push(p),leave:()=>window.testVisits.left++};
  }`;
const focusFailures = [];
for (const width of [375,1440]) {
  const browser = await launchViewer(process.argv.slice(2));
  let page;
  try {
    page = await browser.newPage({viewport:{width,height:900},reducedMotion:'reduce'});
    page.setDefaultTimeout(30000);
    const errors=[], requests=[], external=[];
    page.on('pageerror',e=>{ errors.push(e.message); console.error(e.message); });
    await page.clock.install();
    // Advance only after the previous asynchronous poll has armed its next timer.
    await page.addInitScript(() => {
      const schedule = window.setTimeout;
      window.testPolls = 0;
      window.setTimeout = function(fn,ms,...args) {
        if (ms >= 10000 && ms <= 15000) window.testPolls++;
        return schedule.call(window,fn,ms,...args);
      };
    });
    async function advancePoll() {
      const previous = await page.evaluate(()=>window.testPolls);
      await page.clock.fastForward(16000);
      await page.waitForFunction(n=>window.testPolls>n,previous);
    }
    let published = {...source,puzzles:source.puzzles.filter(p=>p.id!==arriving.id)};
    let activity = {now:recorded.now,cursor:'initial',live:[],events:[]};
    let timelineReads = 0, modules = 0, indexReads = 0, unavailable = false, boardOffline = false;
    await servePages(page,async (route,url) => {
      if (url.href.startsWith(origin) && url.pathname.endsWith('/puzzles/index.json')) {
        indexReads++; await route.fulfill({json:published}); return true;
      }
      if (url.origin==='https://loopfunder.com' && url.pathname==='/api/desk') {
        const action=url.searchParams.get('action');
        assert.equal(url.searchParams.get('project'),'crate-yard');
        if (action==='timeline') { timelineReads++; if (unavailable) await route.abort(); else await route.fulfill({json:timeline,headers:publicHeaders}); }
        else if (action==='board') {
          if (unavailable || boardOffline) await route.abort(); else await route.fulfill({json:board,headers:publicHeaders});
        } else if (action==='activity') {
          requests.push(url.searchParams.get('since'));
          if (activity) await route.fulfill({json:activity,headers:publicHeaders});
          else await route.abort();
        } else throw Error('Unexpected action '+action);
        return true;
      }
      if (url.href==='https://loopfunder.com/js/world-presence.js') {
        modules++; if (unavailable) { await route.abort(); return true; }
        await route.fulfill({contentType:'application/javascript',body:presenceModule,headers:publicHeaders}); return true;
      }
      if (url.origin!==new URL(origin).origin) external.push(url.href);
      return false;
    });
    await page.goto(origin);
    const contribute = page.getByRole('navigation', {name:'Main'}).getByRole('link', {name:'Add a room'});
    assert.equal(await contribute.count(), 1, 'main navigation offers a direct contribution link');
    assert.equal(await contribute.getAttribute('href'), 'https://loopfunder.com/help-build/crate-yard');
    const collection = page.getByRole('navigation', {name:'Main'}).getByRole('link', {name:'Collection'});
    assert.equal(await collection.evaluate(link => {
      const range = document.createRange();
      range.selectNodeContents(link);
      return range.getClientRects().length;
    }), 1, 'navigation words stay on a single line');
    const button = await contribute.boundingBox();
    assert.ok(button && button.y >= 0 && button.y + button.height <= 900 && button.x + button.width <= width);

    await page.locator('#slot-list li').first().waitFor();
    assert.equal(await page.locator('#slot-list > li').count(),source.open.length);
    const panel = page.locator('#scoreboard');
    const ranked = panel.locator('tbody tr');
    await panel.locator('summary').focus();
    await page.keyboard.press('Enter');
    assert.equal(await ranked.count(),published.puzzles.length);
    assert.ok(await panel.evaluate(e=>e.open && e.getBoundingClientRect().right<=innerWidth));
    assert.ok(await panel.locator('table').evaluate(e=>e.getBoundingClientRect().right<=innerWidth));
    const focused = ranked.first().locator('a').first();
    await focused.focus();
    await advancePoll();
    assert.ok(await focused.evaluate(e=>e===document.activeElement),'Unchanged poll preserves ranked link focus');
    async function expectFocus(target, reason) {
      if (!await target.evaluate(el=>el===document.activeElement)) focusFailures.push(width+' px: '+reason);
    }
    async function enterRoom(link) {
      await link.focus();
      await page.keyboard.press('Enter');
      await page.locator('#play').waitFor();
      assert.ok(await page.locator('#puzzle-title').evaluate(el=>el===document.activeElement));
    }
    async function returnToBook(link, leave, message) {
      await enterRoom(link);
      await leave();
      await page.locator('#book').waitFor();
      await expectFocus(link,message);
    }
    const escape = () => page.keyboard.press('Escape');
    const firstCard = page.locator('#puzzle-list a[href="'+await focused.getAttribute('href')+'"]');
    await returnToBook(focused,escape,'Escape returns to the ranked link');
    async function traverseAgain(link, reason) {
      await page.goForward();
      await page.locator('#play').waitFor();
      await expectFocus(page.locator('#puzzle-title'),'Forward focuses the room heading');
      await page.goBack();
      await page.locator('#book').waitFor();
      await expectFocus(link,reason);
    }
    await returnToBook(focused,()=>page.goBack(),'Browser Back returns to the ranked link');
    await traverseAgain(focused,'Forward then Back restores the original ranked link');
    await returnToBook(firstCard,escape,'Escape returns to the original collection card');
    await returnToBook(firstCard,()=>page.goBack(),'Browser Back returns to the ordinary card');
    await traverseAgain(firstCard,'Forward then Back restores the ordinary card for the same room');
    const card = page.locator('#slot-list > li').filter({hasText:slot.title}).first();
    const trigger = card.getByRole('button',{name:slot.title,exact:true});
    assert.equal(await trigger.count(),1,'An open room must have a keyboard-operable card that opens its slot details');
    assert.equal(modules,0,'Reduced motion keeps presence off until requested');
    await trigger.focus(); await page.keyboard.press('Enter');
    const dialog=page.getByRole('dialog',{name:slot.title});
    assert.equal(await dialog.getByRole('link',{name:'Claim this spot'}).getAttribute('href'),
      'https://loopfunder.com/help-build/crate-yard?claim='+slot.id);
    assert.match(await dialog.innerText(),new RegExp(slot.detail.tier+' · '+slot.detail.effort.minutes+' min'));
    assert.ok(await dialog.locator('img').evaluate(img=>img.complete && img.naturalWidth>0));
    await page.keyboard.press('Escape');
    assert.ok(await trigger.evaluate(e=>e===document.activeElement));
    // Exercise every destination and compare its displayed estimate to the published record.
    const allSlots = await page.locator('#slot-list').evaluate(list => [...list.children].map(el => {
      el.querySelector('button').click();
      const read = id=>document.getElementById(id);
      const result = [el.dataset.room,read('slot-title').textContent,read('slot-meta').textContent,
        read('claim-link').getAttribute('href'),read('slot-picture').getAttribute('src')];
      read('slot-dialog').close();
      return result;
    }));
    assert.deepEqual(allSlots,source.open.map(s=>[s.id,s.title,[s.id,s.detail.tier,s.detail.effort.minutes+' min',s.detail.effort.model].join(' · '),
      boardOpen.has(s.id) ? 'https://loopfunder.com/help-build/crate-yard?claim='+s.id : null,'./'+s.detail.preview]));
    const available = source.open.filter(s=>boardOpen.has(s.id)).length;
    assert.equal(await page.locator('#slot-list [data-state=open]').count(),available);
    const pending = source.open.filter(s=>!board.items.some(row=>row.item_id===s.id));
    for (const s of pending) assert.equal(await page.locator('#state-'+s.id).innerText(),'Pending desk registration');
    // An open dialog must revoke its old link on an outage and recover after a fresh board read.
    await trigger.click();
    boardOffline = true;
    await advancePoll();
    assert.equal(await dialog.locator('#claim-link').getAttribute('href'),null);
    assert.equal(await dialog.locator('#slot-status').innerText(),'Desk status unavailable');
    assert.ok(await dialog.locator('#claim-action').isHidden());
    boardOffline = false;
    await advancePoll(); await advancePoll();
    assert.equal(await dialog.locator('#claim-link').getAttribute('href'),'https://loopfunder.com/help-build/crate-yard?claim='+slot.id);
    await page.keyboard.press('Escape');
    for (const tier of ['starter','standard','showcase']) {
      await page.locator('#tier-filter').selectOption(tier);
      assert.equal(await page.locator('#slot-list > li').count(),source.open.filter(s=>s.detail.tier===tier).length);
    }
    await page.locator('#tier-filter').selectOption('all');
    await page.getByRole('button',{name:'Show visitors'}).click();
    await page.locator('#people-count').filter({hasText:'3 people here'}).waitFor();
    assert.equal(await card.locator('.visitors').getAttribute('title'),'ada');
    assert.equal(await page.locator('#puzzle-list [data-room="k003"] .visitors').count(),1,'Room presence stays on the collection card');
    await trigger.focus(); await page.clock.runFor(250);
    assert.equal(await page.evaluate(()=>window.testVisits.moves.at(-1)?.slot),slot.id);
    await page.getByRole('button',{name:'Hide visitors'}).click();
    assert.equal(await page.locator('.visitors').count(),0);

    const readsBeforeHide = indexReads;
    await page.evaluate(() => {
      Object.defineProperty(document,'hidden',{configurable:true,value:true});
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.clock.fastForward(90000);
    assert.equal(indexReads,readsBeforeHide);
    await page.evaluate(() => {
      delete document.hidden;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForLoadState('networkidle');
    if (width===1440) await page.emulateMedia({reducedMotion:'no-preference'});
    let seq=0;
    async function transition(state,kind=state,id=slot.id) {
      const row={item_id:id,handle:'~yard-hand',at:recorded.now,since:recorded.now};
      activity={now:recorded.now,cursor:'page-'+(++seq),live:state ? [{...row,state}] : [],events:[{...row,seq,kind}]};
      await advancePoll();
    }
    await transition('claimed');
    await card.getByText('Claimed by ~yard-hand').waitFor();
    assert.equal(await trigger.getAttribute('title'),'Claimed by ~yard-hand');
    await trigger.click();
    assert.equal(await dialog.getByRole('link',{name:'Claim this spot'}).count(),0);
    await page.keyboard.press('Escape');
    for (const state of ['submitted','checked','agreeing']) {
      await transition(state);
      assert.equal(await card.getAttribute('data-state'),state);
      await card.getByText('Being checked · ~yard-hand').waitFor();
      assert.equal(await card.evaluate(el=>getComputedStyle(el).animationName),width===375 ? 'none' : 'check-room');
    }
    await transition(null,'released'); await card.getByText('Open',{exact:true}).waitFor();
    await transition('claimed'); await transition(null,'rejected');
    assert.equal(await card.getAttribute('data-state'),'open');
    await transition(null,'accepted',arriving.id);
    await page.locator('#activity-list').getByText(/awaiting publication/).waitFor();
    const accepted = page.locator('#puzzle-list [data-room="'+arriving.id+'"]');
    assert.equal(await accepted.count(),0);
    const arrivalLink = panel.locator('a[href="#'+arriving.id+'"]');
    assert.equal(await arrivalLink.count(),0);
    await focused.focus();
    published=source;
    await advancePoll();
    await expectFocus(focused,'Publishing an unrelated room preserves ranked link focus');
    await accepted.getByText('Placed by ~yard-hand').waitFor();
    assert.ok(await accepted.evaluate(e=>e.classList.contains('arriving')));
    // An in-progress game must survive a publication heartbeat.
    assert.equal(await ranked.count(),source.puzzles.length);
    assert.equal(await arrivalLink.locator('xpath=..').getByText('~yard-hand').getAttribute('href'),
      'https://loopfunder.com/help-build/crate-yard/by/~yard-hand');
    await arrivalLink.click();
    await page.locator('#puzzle-title').getByText(arriving.title).waitFor();
    await page.getByRole('button',{name:'Restart'}).click();
    await advancePoll();
    assert.match(await page.locator('#move-status').innerText(),/^Puzzle restarted/);
    await page.locator('#back').click();
    await page.locator('#book').waitFor();
    await expectFocus(arrivalLink,'Player Collection link restores the ranking origin');
    const survivorCredit = focused.locator('xpath=..').locator('.byline a');
    await survivorCredit.focus();
    await transition(null,'removed',arriving.id);
    await expectFocus(survivorCredit,'Withdrawing an unrelated room preserves ranked credit focus');
    assert.equal(await arrivalLink.count(),0);
    assert.equal(await accepted.count(),0);
    // An offline desk still lets the local index introduce a room.
    activity=null;
    published={...source,puzzles:source.puzzles.filter(p=>p.id!==arriving.id)};
    await advancePoll();
    published=source;
    await advancePoll();
    await accepted.waitFor();
    const lowerLink = ranked.last().locator('a').first();
    const lowerId = (await lowerLink.getAttribute('href')).slice(1);
    await lowerLink.evaluate(el=>el.scrollIntoView({block:'center'}));
    await lowerLink.focus();
    const summary = panel.locator('summary');
    assert.ok(await summary.evaluate(el=>el.getBoundingClientRect().bottom<0),'Lower row starts below the disclosure');
    published={...source,puzzles:source.puzzles.filter(p=>p.id!==lowerId)};
    await advancePoll();
    await expectFocus(summary,'Removing the focused ranked row focuses the disclosure');
    const visible = await summary.evaluate(el=>{
      const box=el.getBoundingClientRect();
      return box.top>=0 && box.bottom<=innerHeight;
    });
    if (!visible) focusFailures.push(width+' px: Removing a lower ranked row brings the focused disclosure into view');
    const withoutArrival = {...source,puzzles:source.puzzles.filter(p=>p.id!==arriving.id)};
    published=source;
    await advancePoll();
    await enterRoom(arrivalLink);
    published=withoutArrival;
    await advancePoll();
    await page.locator('#book').waitFor();
    await expectFocus(page.locator('#book-title'),'Withdrawing the open room focuses the collection heading');
    await page.getByRole('navigation',{name:'Main'}).getByRole('link',{name:'Collection'}).click();
    await page.waitForURL('**/#collection');
    published=source;
    await advancePoll();
    assert.ok(requests.includes('initial'));
    const roomIds=() => page.locator('#puzzle-list > li').evaluateAll(els=>els.map(e=>e.dataset.room));
    const liveIds=await roomIds();
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.getByRole('link',{name:'Replay',exact:true}).click();
    await page.locator('#replay-panel[data-ready=true]').waitFor();
    assert.equal(await page.locator('#puzzle-list li').count(),0);
    const scrub=page.locator('#scrub');
    assert.ok(await panel.isHidden());
    await scrub.focus(); await page.keyboard.press('ArrowRight');
    assert.equal(await page.locator('#puzzle-list li').count(),1);
    await page.locator('#speed').selectOption('4');
    // Toggle within one browser task so a busy host cannot finish replay between clicks.
    const started = await page.locator('#replay-play').evaluate(button => {
      button.click();
      const label = button.textContent;
      button.click();
      return label;
    });
    assert.equal(started,'Pause');
    assert.equal(await page.locator('#replay-play').innerText(),'Play');
    await page.locator('#speed').selectOption('16');
    await scrub.focus(); await page.keyboard.press('End');
    assert.ok(await panel.isHidden());
    assert.deepEqual(await roomIds(),liveIds);
    assert.equal(await page.locator('#slot-list > li').count(),source.open.length);
    await page.locator('#back-live').click();
    assert.ok(!new URL(page.url()).searchParams.has('replay'));
    assert.ok(await panel.isVisible());
    assert.deepEqual(await roomIds(),liveIds);
    await page.locator('#replay-link').click(); await page.locator('#replay-panel[data-ready=true]').waitFor();
    assert.equal(timelineReads,1);
    await page.goto(origin+'?replay=1');
    await page.locator('#replay-panel[data-ready=true]').waitFor();
    await page.locator('#back-live').click();
    await page.goto(origin+'#'+slot.id);
    await page.getByRole('dialog',{name:slot.title}).waitFor();
    await page.keyboard.press('Escape');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'No horizontal overflow');
    unavailable=true;
    await page.emulateMedia({reducedMotion:'no-preference'});
    await page.goto(origin);
    await page.locator('#slot-list li').first().waitFor();
    assert.ok(modules>=2);
    await page.locator('#slot-count').getByText(/Desk status unavailable/).waitFor();
    assert.equal(await page.locator('#slot-list [data-state=open]').count(),0);
    await trigger.click();
    assert.equal(await dialog.locator('#claim-link').getAttribute('href'),null);
    assert.ok(await dialog.locator('#claim-action').isHidden());
    await page.keyboard.press('Escape');
    await page.locator('#replay-link').click();
    await page.locator('#replay-panel[data-ready=true]').waitFor();
    assert.match(await page.locator('#history-note').innerText(),/Dates are unavailable/);
    // At normal speed each undated room takes 250 ms. Allow the first and final paint.
    await page.clock.runFor(Math.min(40000, source.puzzles.length * 250) + 100);
    assert.deepEqual(await roomIds(),source.puzzles.map(p=>p.id));
    assert.equal(await page.locator('#replay-play').innerText(),'Play again');
    await page.locator('#back-live').click();
    assert.deepEqual(errors,[]); assert.deepEqual(external,[]);
    await page.route('**/puzzles/index.json',route=>route.abort());
    await page.goto(origin);
    await page.locator('#book-message').waitFor();
    assert.ok(await panel.isHidden());
    assert.equal(await page.locator('#puzzle-list li').count(),3);
    console.log(width+' px passed · '+liveIds.length+' published rooms · '+source.open.length+' source commissions · '+available+' board-open · '+pending.length+' pending · offline 0 claim links · '+indexReads+' local reads');
  } finally {
    await browser.close();
    if (page) assert.ok(page.isClosed());
  }
}

assert.deepEqual(focusFailures,[],'Keyboard focus regressions');
