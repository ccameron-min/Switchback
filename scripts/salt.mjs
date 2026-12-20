/*
 * Builds public/data/salt.json, the copy of BC's saltwater limits that ships with the app.
 *   node scripts/salt.mjs                 fetch every area, slowly: the site stops answering if pages are asked for quickly
 *   node scripts/salt.mjs folder DATE     read dfo1.html, dfo2.html... saved on DATE (YYYY-MM-DD)
 * Source: Fisheries and Oceans Canada. Its terms allow free non-commercial copies that name the source and link to the original.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { readSalt } from '../src/salt.ts';
const AREAS = [...Array(21).keys()].map((i) => i + 1).concat([23, 24, 25, 26, 27, 28, 29]), [dir, date] = process.argv.slice(2), areas = {}, missing = [];
for (const n of AREAS) {
  let html = '';
  if (dir) { const f = `${dir}/dfo${n}.html`; if (existsSync(f)) html = readFileSync(f, 'utf8'); }
  else { html = await fetch(`https://www.pac.dfo-mpo.gc.ca/fm-gp/rec/tidal-maree/a-s${n}-eng.html`, { signal: AbortSignal.timeout(60000) }).then((r) => (r.ok ? r.text() : ''), () => ''); await new Promise((r) => setTimeout(r, 15000)); }
  if (html) areas[n] = readSalt(html, date ?? new Date().toLocaleDateString('en-CA'), n); else missing.push(n);
}
if (!Object.keys(areas).length) throw new Error('No area could be read');
writeFileSync('public/data/salt.json', JSON.stringify({ areas }));
console.log(Object.keys(areas).length, 'areas,', Math.round(JSON.stringify({ areas }).length / 1024), 'KB', missing.length ? `MISSING ${missing}` : '');
