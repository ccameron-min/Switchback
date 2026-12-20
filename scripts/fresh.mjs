/*
 * Builds public/data/fresh.json, the copy of BC's freshwater salmon limits that ships with the app.
 *   node scripts/fresh.mjs                 fetch every region, slowly
 *   node scripts/fresh.mjs folder DATE     read r1.html, r5a.html... saved on DATE (YYYY-MM-DD)
 * Source: Fisheries and Oceans Canada, on the same terms as scripts/salt.mjs.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { freshUrl, readFresh } from '../src/salt.ts';
const [dir, date] = process.argv.slice(2), regions = {};
for (const k of ['1', '2', '3', '4', '5a', '5b', '6', '7', '8']) {
  let html; if (dir) html = readFileSync(`${dir}/r${k}.html`, 'utf8'); else { const r = await fetch(freshUrl(k), { signal: AbortSignal.timeout(60000) }); if (!r.ok) throw new Error(`Region ${k}: ${r.status}`); html = await r.text(); await new Promise((f) => setTimeout(f, 8000)); }
  regions[k] = readFresh(html, date ?? new Date().toLocaleDateString('en-CA'), k); console.log(k, regions[k].rows.length, 'rows,', regions[k].notes.length, 'notes, updated', regions[k].updated);
}
writeFileSync('public/data/fresh.json', JSON.stringify({ regions }));
