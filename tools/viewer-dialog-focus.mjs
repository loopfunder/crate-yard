// Headless tests using local Pages assets and controlled desk responses.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {launchViewer, origin, root, servePages} from './viewer-browser.mjs';

const args = process.argv.slice(2);
const fixture = args.find(arg => arg.startsWith('--board-fixture='))?.slice('--board-fixture='.length);
const book = JSON.parse(await readFile(new URL('puzzles/index.json',root)));
const baseline = fixture ? JSON.parse(await readFile(fixture)) : {
  project:{slug:'crate-yard',state:'open'},
  items:[{item_id:book.open[0].id,state:'open',slot_path:'puzzles/'+book.open[0].id+'.json',live_agents:0}],
};
const publishedId = book.open.find(slot => baseline.items.some(row => row.item_id === slot.id && row.state === 'open' && row.live_agents === 0))?.id;
const importId = book.open.find(slot => slot.id >= 'k064' && !baseline.items.some(row => row.item_id === slot.id))?.id;
assert.ok(publishedId && importId, 'Select a confirmed open ticket and a source-only commission');

const failures = [];
const browser = await launchViewer(args);
try {
  for (const width of [320,375,1440]) {
    for (const [scenario,id] of [['outage',publishedId],['reservation',importId]]) {
      const context = await browser.newContext({viewport:{width,height:900},reducedMotion:'reduce'});
      try {
        const page = await context.newPage();
        const board = structuredClone(baseline);
        if (scenario === 'reservation') board.items.push({item_id:id,state:'open',live_agents:0,slot_path:'puzzles/'+id+'.json'});
        let offline = false;
        await page.clock.install();
        await servePages(page,async(route,url) => {
          if (url.hostname !== 'loopfunder.com' || url.pathname !== '/api/desk') return false;
          const action = url.searchParams.get('action');
          if (action === 'board' && offline) await route.fulfill({status:503});
          else await route.fulfill({json:action === 'board' ? board : action === 'activity' ?
            {cursor:'local',events:[],live:[]} : {project:'crate-yard',items:[]},
            headers:{'access-control-allow-origin':'*'}});
          return true;
        });
        await page.goto(origin);
        const card = page.locator('#slot-list [data-room="'+id+'"][data-state="open"] .slot-button');
        await card.focus();
        await page.keyboard.press('Enter');
        const dialog = page.getByRole('dialog');
        const close = dialog.getByRole('button',{name:'Close room details'});
        const action = dialog.getByRole('link',{name:'Claim this spot'});
        assert.ok(await close.evaluate(button => button === document.activeElement));
        await page.keyboard.press('Tab');
        assert.ok(await action.evaluate(link => link === document.activeElement));
        if (scenario === 'outage') offline = true;
        else Object.assign(board.items.find(row => row.item_id === id),{state:'taken',live_agents:1});
        await page.clock.fastForward(16000);
        await page.waitForFunction(() => !document.querySelector('#claim-link').hasAttribute('href'));
        assert.ok(await dialog.isVisible());
        assert.equal(await dialog.locator('#slot-status').innerText(),scenario === 'outage' ? 'Desk status unavailable' : 'Claimed');
        const recovery = {width,scenario,id};
        recovery.closeFocused = await close.evaluate(button => button === document.activeElement);
        await page.keyboard.press('Tab');
        recovery.tabInside = await dialog.evaluate(el => el.contains(document.activeElement));
        await page.keyboard.press('Shift+Tab');
        recovery.reverseTabInside = await dialog.evaluate(el => el.contains(document.activeElement));
        await page.keyboard.press('Escape');
        await dialog.waitFor({state:'hidden'});
        recovery.returned = await page.locator('#slot-list [data-room="'+id+'"] .slot-button').evaluate(el => el === document.activeElement);
        console.log(JSON.stringify(recovery));
        if (![recovery.closeFocused,recovery.tabInside,recovery.reverseTabInside,recovery.returned].every(Boolean)) failures.push(recovery);
      } finally { await context.close(); }
    }
  }
} finally { await browser.close(); }
assert.deepEqual(failures,[],'A closing claim must leave keyboard focus inside the dialog until Escape');
