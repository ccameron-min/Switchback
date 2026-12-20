// Prepares a folder to upload to Netlify: node scripts/stage.mjs FOLDER https://the-live-site
// Netlify often answers big uploads with a 500 error (just run the upload again), so map data (land/ and net/) that is already live, byte for byte, is left out. The
// publish step copies it from the live site and checks it. If a file doesn't match, it fails and the live site stays as it was.
// When more than 30 MB of map data is new, the first upload is the app as it is now plus part of that data. Publish it, then run this again.
import { createHash } from 'node:crypto';
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
const [out, site] = process.argv.slice(2).map((s) => s.replace(/\/$/, '')), sha = (b) => createHash('sha256').update(b).digest('hex'), MAX = 30e6;
if (!site) throw new Error('Usage: node scripts/stage.mjs FOLDER https://the-live-site');
if (existsSync(out)) throw new Error('That folder already exists.');
const get = async (f) => { for (let k = 0; ; k++) { try { const r = await fetch(`${site}/${f}`, { cache: 'no-store' }); if (r.status === 404) return null; if (!r.ok) throw new Error(`${f}: ${r.status}`); return Buffer.from(await r.arrayBuffer()); } catch (e) { if (k > 3) throw e; } } };
const pool = (list, fn) => { const q = [...list]; return Promise.all(Array.from({ length: 8 }, async () => { for (let f; (f = q.pop());) await fn(f); })); };
const put = (f, from) => { mkdirSync(dirname(`${out}/${f}`), { recursive: true }); typeof from === 'string' ? copyFileSync(from, `${out}/${f}`) : writeFileSync(`${out}/${f}`, from); };
const bins = ['land', 'net'].flatMap((d) => readdirSync(`dist/${d}`).filter((f) => f.endsWith('.bin')).map((f) => `${d}/${f}`)), live = {}, fresh = [];
await pool(bins, async (f) => { const b = await get(f), h = b && sha(b); if (h && h === sha(readFileSync(`dist/${f}`))) live[f] = h; else fresh.push(f); });
const size = (f) => statSync(`dist/${f}`).size, total = fresh.reduce((a, f) => a + size(f), 0), partial = total > MAX;
mkdirSync(out, { recursive: true });
if (partial) {
  // the app exactly as it is live now: its service worker lists every file with a fingerprint
  const sw = await get('sw.js'), files = JSON.parse(sw.toString().match(/FILES = (\{.*?\})/)[1]);
  await pool(Object.keys(files), async (f) => {
    let b = await get(f); if (f === 'index.html') b = Buffer.from(b.toString().replace(/\s*<script async src="\/\.netlify\/scripts\/hud[^>]*><\/script>\s*$/, '\n').replace(/<!--[\s\S]*?-->\n/g, '')); // Netlify adds these on the way out
    if (!b || !sha(b).startsWith(files[f])) throw new Error(`The live copy of ${f} doesn't match its fingerprint.`); put(decodeURIComponent(f), b);
  });
  put('sw.js', sw); for (const f of ['_headers', '_redirects']) put(f, `dist/${f}`);
  // a new version of a file that is live stays back until the app that goes with it is published
  let used = 0; for (const f of fresh.sort()) { if (used + size(f) > MAX || (await get(f))) continue; used += size(f); put(f, `dist/${f}`); }
  if (!used) throw new Error('The map data that changed is too big to publish in one go.');
  console.log(`PART ONE: ${(used / 1e6).toFixed(0)} of ${(total / 1e6).toFixed(0)} MB of new map data. Publish this, then run the command again.`);
} else cpSync('dist', out, { recursive: true, filter: (f) => !/\.map$/.test(f) && !live[f.replaceAll('\\', '/').replace(/^dist\//, '')] });
writeFileSync(`${out}/fill.mjs`, `import { createHash } from 'node:crypto'; import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
const todo = Object.entries(${JSON.stringify(live)}); mkdirSync('land', { recursive: true }); mkdirSync('net', { recursive: true }); const n = todo.length;
await Promise.all(Array.from({ length: 8 }, async () => { for (let t; (t = todo.pop());) { const [f, h] = t; let ok = false; for (let k = 0; k < 4 && !ok; k++) { try { const b = Buffer.from(await (await fetch('${site}/' + f)).arrayBuffer()); if (createHash('sha256').update(b).digest('hex') === h) { writeFileSync(f, b); ok = true; } } catch {} } if (!ok) throw new Error('Could not copy ' + f); } }));
rmSync('fill.mjs'); console.log('copied', n);
`);
writeFileSync(`${out}/netlify.toml`, '[build]\npublish = "."\ncommand = "node fill.mjs"\n[build.environment]\nNODE_VERSION = "22"\n');
console.log(`${Object.keys(live).length} map files are already live and left out`);
