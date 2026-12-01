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
const slot = source.open[0];
const publicHeaders = {'access-control-allow-origin':'*'};
const presenceModule = `
  export function join(project,{onChange}) {
    window.testVisits = {project,moves:[],left:0};
    onChange({enabled:true,count:3,selfKey:'self',visitors:[
      {key:'self',x:0,y:0,slot:'k001'}, {key:'peer',x:0,y:1,slot:'${slot.id}',handle:'ada'}]});
    return {active:true,move:p=>window.testVisits.moves.push(p),leave:()=>window.testVisits.left++};
  }`;
for (const width of [375,1440]) {
  const browser = await launchViewer(process.argv.slice(2));
  try {
    const page = await browser.newPage({viewport:{width,height:900},reducedMotion:'reduce'});
    page.setDefaultTimeout(6000);
    const errors=[], requests=[], external=[];
    page.on('pageerror',e=>errors.push(e.message));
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
    let timelineReads = 0, modules = 0, indexReads = 0, unavailable = false;
    await servePages(page,async (route,url) => {
      if (url.href.startsWith(origin) && url.pathname.endsWith('/puzzles/index.json')) {
        indexReads++; await route.fulfill({json:published}); return true;
      }
      if (url.origin==='https://loopfunder.com' && url.pathname==='/api/desk') {
        const action=url.searchParams.get('action');
        assert.equal(url.searchParams.get('project'),'crate-yard');
        if (action==='timeline') { timelineReads++; if (unavailable) await route.abort(); else await route.fulfill({json:timeline,headers:publicHeaders}); }
        else if (action==='activity') {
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
    await page.locator('#slot-list li').first().waitFor();
    assert.equal(await page.locator('#slot-list > li').count(),source.open.length);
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
      'https://loopfunder.com/help-build/crate-yard?claim='+s.id,'./'+s.detail.preview]));
    for (const tier of ['starter','standard','showcase']) {
      await page.locator('#tier-filter').selectOption(tier);
      assert.equal(await page.locator('#slot-list > li').count(),source.open.filter(s=>s.detail.tier===tier).length);
    }
    await page.locator('#tier-filter').selectOption('all');
    await page.getByRole('button',{name:'Show visitors'}).click();
    await page.locator('#people-count').filter({hasText:'3 people here'}).waitFor();
    assert.equal(await card.locator('.visitors').getAttribute('title'),'ada');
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
    published=source;
    await advancePoll();
    await accepted.getByText('Placed by ~yard-hand').waitFor();
    assert.ok(await accepted.evaluate(e=>e.classList.contains('arriving')));
    // An in-progress game must survive a publication heartbeat.
    await accepted.locator('.puzzle-link').click();
    await page.locator('#puzzle-title').getByText(arriving.title).waitFor();
    await page.getByRole('button',{name:'Restart'}).click();
    await advancePoll();
    assert.match(await page.locator('#move-status').innerText(),/^Puzzle restarted/);
    await page.locator('#back').click();
    await transition(null,'removed',arriving.id);
    assert.equal(await accepted.count(),0);
    // An offline desk still lets the local index introduce a room.
    activity=null;
    published={...source,puzzles:source.puzzles.filter(p=>p.id!==arriving.id)};
    await advancePoll();
    published=source;
    await advancePoll();
    await accepted.waitFor();
    assert.ok(requests.includes('initial'));
    const roomIds=() => page.locator('#puzzle-list > li').evaluateAll(els=>els.map(e=>e.dataset.room));
    const liveIds=await roomIds();
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.getByRole('link',{name:'Replay',exact:true}).click();
    await page.locator('#replay-panel[data-ready=true]').waitFor();
    assert.equal(await page.locator('#puzzle-list li').count(),0);
    const scrub=page.locator('#scrub');
    await scrub.focus(); await page.keyboard.press('ArrowRight');
    assert.equal(await page.locator('#puzzle-list li').count(),1);
    await page.locator('#speed').selectOption('4');
    await page.locator('#replay-play').click();
    await page.clock.runFor(80);
    await page.locator('#replay-play').click();
    assert.equal(await page.locator('#replay-play').innerText(),'Play');
    await page.locator('#speed').selectOption('16');
    await scrub.focus(); await page.keyboard.press('End');
    assert.deepEqual(await roomIds(),liveIds);
    assert.equal(await page.locator('#slot-list > li').count(),source.open.length);
    await page.locator('#back-live').click();
    assert.ok(!new URL(page.url()).searchParams.has('replay'));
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
    await page.locator('#replay-link').click();
    await page.locator('#replay-panel[data-ready=true]').waitFor();
    assert.match(await page.locator('#history-note').innerText(),/Dates are unavailable/);
    await page.clock.runFor(4000);
    assert.deepEqual(await roomIds(),source.puzzles.map(p=>p.id));
    assert.equal(await page.locator('#replay-play').innerText(),'Play again');
    await page.locator('#back-live').click();
    assert.deepEqual(errors,[]); assert.deepEqual(external,[]);
    console.log(width+' px passed · '+liveIds.length+' published rooms · '+source.open.length+' slots · '+indexReads+' local reads');
  } finally { await browser.close(); }
}
