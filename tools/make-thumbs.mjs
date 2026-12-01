// Small, self-contained room plates. Solid timber marks real boards, dashed
// outlines mark proposed loading positions in the commissioning sketches.
import { mkdirSync, readdirSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { yardStudy } from './desk-check/yard-studies.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const escape = text => text.replace(/[<>&]/g, ch => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[ch]);

function plate(rows, title, label, ghost) {
  const w = rows[0].length, h = rows.length;
  const step = Math.min(145 / w, 96 / h);
  const svg = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 120"><title>${escape(title)}</title>
<rect width="160" height="120" rx="5" fill="${ghost ? '#dee9e6' : '#f0e6cf'}"/>
<g transform="translate(${(160-w*step)/2} ${(100-h*step)/2}) scale(${step/10})">
<rect width="${w*10}" height="${h*10}" fill="${ghost ? '#547371' : '#405145'}"/> `];
  rows.forEach((row, r) => [...row].forEach((cell,c) => {
    if (cell === '#') return;
    const x = c*10, y = r*10;
    svg.push(`<rect x="${x}" y="${y}" width="10" height="10" fill="${ghost ? '#e4eeeb' : '#faf1dc'}" stroke="#bac1af" stroke-width=".3"/>`);
    if ('$*'.includes(cell)) svg.push(`<rect x="${x+1}" y="${y+1}" width="8" height="8" rx="1" fill="${ghost ? '#c1d2ce' : '#dfa244'}" stroke="#674b2e" ${ghost ? 'stroke-dasharray="2 1"' : ''}/><path d="M${x+2} ${y+2}l6 6m0 -6l-6 6" stroke="#735738" fill="none"/>`);
    if ('.+*'.includes(cell)) svg.push(`<circle cx="${x+5}" cy="${y+5}" r="3.35" fill="none" stroke="#844823" stroke-width="1.35"/>`);
    if ('@+'.includes(cell)) svg.push(`<circle cx="${x+5}" cy="${y+5}" r="2.55" fill="#2f6643" stroke="#183b26" stroke-width=".75"/>`);
  }));
  svg.push(`</g><text x="80" y="114" text-anchor="middle" font-family="monospace" font-size="10" fill="#233d34">${escape(label)}</text></svg>\n`);
  const out = svg.join('');
  if (Buffer.byteLength(out) >= 20000) throw new Error('oversize thumbnail for ' + title);
  return out;
}

export function thumbnailSet(items, puzzles) {
  const files = new Map();
  for (const p of puzzles) files.set(p.id + '.svg', plate(p.rows,p.title,p.id.toUpperCase(),false));
  for (const item of items) {
    const id = item.item_id;
    const study = yardStudy(Number(id.slice(1)),item.spec);
    files.set('slot-' + id + '.svg', files.get(id + '.svg') ??
      plate(study.rows,item.title,id.toUpperCase() + ' / ' + item.detail.tier,true));
  }
  return files;
}

export function readRecords(folder) {
  return readdirSync(folder).filter(name => /^k\d{3}\.json$/.test(name)).sort()
    .map(name => JSON.parse(readFileSync(join(folder, name), 'utf8')));
}

export function writeThumbs(items, puzzles, check = false) {
  const dir = join(root,'thumbs');
  const expected = thumbnailSet(items,puzzles);
  if (!check) mkdirSync(dir,{ recursive:true });
  const present = new Set(readdirSync(dir));
  for (const [name,svg] of expected) {
    if (present.delete(name) && readFileSync(join(dir,name),'utf8') === svg) continue;
    if (check) throw new Error('outdated thumbnail ' + name);
    writeFileSync(join(dir,name),svg);
  }
  for (const name of present) {
    if (!/^(?:slot-)?k\d{3}\.svg$/.test(name)) continue;
    if (check) throw new Error('obsolete thumbnail ' + name);
    unlinkSync(join(dir,name));
  }
}

if (import.meta.main) writeThumbs(readRecords(join(root,'desk/items')),readRecords(join(root,'puzzles')),process.argv.includes('--check'));
