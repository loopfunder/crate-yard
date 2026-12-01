// Capture the actual Pages viewer, stepping its scrubber without depending on wall-clock frame rate.
import { mkdtemp, readFile, rename, rm, writeFile, mkdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { root, origin, launchViewer, servePages } from './viewer-browser.mjs';

const args = process.argv.slice(2);
if (args.includes('--help')) {
  console.log('node tools/make-replay.mjs [Playwright module path] [Chromium executable] [--single-process] [--recorded-history]');
  process.exit(0);
}
const timeline = args.includes('--recorded-history')
  ? JSON.parse(await readFile(new URL('test/fixtures/yard-timeline.json',root)))
  : await fetch('https://loopfunder.com/api/desk?action=timeline&project=crate-yard',
      {credentials:'omit',signal:AbortSignal.timeout(8000)}).then(r => {
        if (!r.ok) throw Error('History unavailable. Use --recorded-history for an offline capture.');
        return r.json();
      });
if (timeline?.project !== 'crate-yard' || !Array.isArray(timeline.items)) throw Error('Invalid room history');
const browser = await launchViewer(args);
let stage;
try {
  const page = await browser.newPage({viewport:{width:1440,height:1200},reducedMotion:'reduce'});
  await servePages(page,async (route,url) => {
    if (url.href !== 'https://loopfunder.com/api/desk?action=timeline&project=crate-yard') return false;
    await route.fulfill({json:timeline,headers:{'access-control-allow-origin':'*'}});
    return true;
  });
  await page.goto(origin+'?replay=1');
  await page.locator('#replay-panel[data-ready=true]').waitFor();
  const max = Number(await page.locator('#scrub').getAttribute('max'));
  if (!max || !(await page.locator('#book-message').isHidden())) throw Error('A published collection is required');
  const scrub = page.locator('#scrub');
  const seek = n => scrub.evaluate((range,step) => {
    range.value = String(step);
    range.dispatchEvent(new Event('input',{bubbles:true}));
  },n);
  await seek(max);
  const height = await page.locator('#collection').evaluate(el=>Math.ceil(el.getBoundingClientRect().bottom+24));
  await page.setViewportSize({width:1440,height:Math.min(2160,Math.ceil(height/2)*2)});
  const out = new URL('shots/',root).pathname;
  await mkdir(out,{recursive:true});
  stage = await mkdtemp(join(out,'.replay-'));
  const duration = Math.min(40,max*.25);
  const intervals = Math.min(max,Math.ceil(duration*24));
  const manifest = [];
  for (let i=0;i<=intervals;i++) {
    const step = Math.round(i*max/intervals);
    await seek(step);
    await page.locator('#puzzle-list img').evaluateAll(imgs => Promise.all(imgs.map(img => {
      img.loading='eager';
      return img.decode();
    })));
    const final = i===intervals;
    const name = final ? 'poster.jpg' : 'frame-'+String(i).padStart(4,'0')+'.jpg';
    await page.screenshot({path:join(stage,name),type:'jpeg',quality:88});
    manifest.push("file '"+name+"'",'duration '+(final ? 1.5 : duration/intervals));
    if (final) manifest.push("file 'poster.jpg'");
  }
  await writeFile(join(stage,'frames.txt'),manifest.join('\n')+'\n');
  execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-f','concat','-i','frames.txt','-fps_mode','vfr',
    '-c:v','libvpx-vp9','-threads','2','-cpu-used','5','-b:v','0','-crf','34','-pix_fmt','yuv420p','replay.webm'],{cwd:stage,stdio:'inherit'});
  await rename(join(stage,'replay.webm'),join(out,'yard-history.webm'));
  await rename(join(stage,'poster.jpg'),join(out,'yard-history.jpg'));
  console.log('Captured '+max+' steps to shots/yard-history.webm and shots/yard-history.jpg');
} finally {
  await browser.close();
  if (stage) await rm(stage,{recursive:true,force:true});
}
