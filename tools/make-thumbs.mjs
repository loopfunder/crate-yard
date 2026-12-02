// Small, self-contained room plates. Solid timber marks real boards, dashed
// outlines mark proposed loading positions in the commissioning sketches.
import { mkdirSync, readdirSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { yardStudy } from './desk-check/yard-studies.mjs';
import commissions from './commissions.json' with { type: 'json' };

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

// Side elevations of yard equipment. All motif artwork is drawn here in the
// same coordinate system. The separate circular badge names the use of space.
const elevations = {
  chute: '<path d="M8 19h22l18 24h22v11H42L19 29H8z" fill="#edc78a"/><path d="M19 30v34m37-10v10M8 65h61"/><path d="M37 25l7 9m-3-9 7 9"/>',
  scale: '<path d="M8 50h66v8H8z" fill="#b9cebc"/><path d="M17 59v6m48-6v6M43 49V31"/><circle cx="43" cy="24" r="11" fill="#edc78a"/><path d="m43 24 5-5"/>',
  switch: '<path d="M10 64h67M22 60l7-13h13l7 13z" fill="#edc78a"/><path d="M35 49l20-32"/><circle cx="55" cy="17" r="5" fill="#db995f"/>',
  shed: '<path d="M7 38l34-19 35 19M13 38h57v25H13z" fill="#b9cebc"/><path d="M23 63V43h34v20M24 49h31m-31 6h31"/>',
  corner: '<path d="M10 36l32-17 29 15v30l-29 7-32-12z" fill="#c3d5c6"/><path d="M10 36l32 13 29-15M42 49v22M21 59V45l12 5v14"/>',
  steps: '<path d="M8 65h67V27H58v9H42v10H25v9H8z" fill="#edc78a"/><path d="M10 45l51-29m0 0v10M27 36v8M44 25v9"/>',
  slip: '<path d="M7 58h66M12 44h53l-9 10H24z" fill="#edc78a"/><path d="M22 44V25m27 19V22M12 63q8-5 16 0t16 0t16 0"/>',
  gate: '<path d="M14 62V21h7v41m39 0V21h7v41" fill="#edc78a"/><path d="M13 25h55M22 30l13 12m24-12L46 42M8 64h66"/>',
  quay: '<path d="M8 53h65v6H8z" fill="#edc78a"/><path d="M18 60v8m41-8v8M25 52V21l33 13H25m29 0v9q0 6-5 3M25 21l11 30"/>',
  aisle: '<path d="M9 62l25-20m12-10 23-18M11 16l58 47" stroke-width="7"/><path d="M9 62l25-20m12-10 23-18M11 16l58 47" stroke="#f1d19b" stroke-width="2"/>',
  loop: '<ellipse cx="41" cy="43" rx="33" ry="17" fill="#b9cebc"/><ellipse cx="41" cy="43" rx="21" ry="8" fill="#f7f1df"/><path d="M9 48v7m63-7v7"/>',
  relay: '<path d="M9 51h61v7H9z" fill="#edc78a"/><path d="M15 59v9m49-9v9M16 50V33l13-9 13 9v17m3-2V34l11-6 12 7v15"/>',
};
const badges = {
  exchange: ['Passing space', 'M-12 -5h23l-4-4M12 5h-23l4 4'],
  turn: ['Turning space', 'M-10 8v-6q0-10 10-10h9l-4-4m4 4-4 4'],
  wait: ['Holding space', 'M-8 -9v18m7-18v18m8-18v18'],
};

function commissionPlate(item) {
  const entry = commissions.find(record => record.id === item.item_id);
  if (!entry) throw new Error('Missing illustration for ' + item.item_id);
  const [caption, symbol] = badges[entry.handling];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 120"><title>${escape(entry.title)}</title>
<desc>${caption} at the ${entry.motif}. Commission illustration.</desc>
<rect width="160" height="120" rx="5" fill="#f7f1df"/>
<g transform="translate(6 9)" stroke="#36564d" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" fill="none">${elevations[entry.motif]}</g>
<g transform="translate(116 54)"><circle r="24" fill="#36564d"/><path d="${symbol}" fill="none" stroke="#f6d59c" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></g>
<path d="M12 87h136" stroke="#a6afa0"/>
<text x="12" y="106" font-family="sans-serif" font-size="12" fill="#29473e">${caption}</text>
<text x="148" y="106" text-anchor="end" font-family="monospace" font-size="10" fill="#36564d">${entry.id.toUpperCase()}</text></svg>\n`;
}

export function thumbnailSet(items, puzzles) {
  const files = new Map();
  for (const p of puzzles) files.set(p.id + '.svg', plate(p.rows,p.title,p.id.toUpperCase(),false));
  for (const item of items) {
    const id = item.item_id;
    let svg = files.get(id + '.svg');
    if (!svg && Number(id.slice(1)) > 63) svg = commissionPlate(item);
    if (!svg) {
      const study = yardStudy(Number(id.slice(1)), item.spec);
      svg = plate(study.rows, item.title, id.toUpperCase() + ' / ' + item.detail.tier, true);
    }
    files.set('slot-' + id + '.svg', svg);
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
