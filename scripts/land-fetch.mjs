// Step 1 of 2 for the land ownership map: reads BC's non-Crown parcels into a cache folder. Takes a while, and can be
// stopped and restarted. Usage: node scripts/land-fetch.mjs <cache folder>
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { encodeLine } from '../src/geo.ts';

const dir = process.argv[2]; if (!dir) throw new Error('Give a cache folder'); mkdirSync(dir, { recursive: true });
const URL_ = 'https://maps.gov.bc.ca/arcgis/rest/services/whse/bcgw_pub_whse_cadastre/MapServer/5/query?';
const WANT = "(OWNER_TYPE NOT IN ('Crown Provincial','Untitled Provincial') OR OWNER_TYPE IS NULL)";
const ask = async (q) => { for (let a = 0; ; a++) try { const j = await (await fetch(URL_ + new URLSearchParams(q), { signal: AbortSignal.timeout(120e3) })).json(); if (j.error) throw new Error(j.error.message); return j; } catch (e) { if (a > 4) throw e; await new Promise((r) => setTimeout(r, 2000 * (a + 1))); } };
const stat = (t) => ({ statisticType: t, onStatisticField: 'OBJECTID', outStatisticFieldName: t });
const s = (await ask({ where: WANT, outStatistics: JSON.stringify([stat('min'), stat('max'), stat('count')]), f: 'json' })).features[0].attributes;
const MIN = s.MIN ?? s.min, MAX = s.MAX ?? s.max, COUNT = s.COUNT ?? s.count, STEP = 2000, jobs = [];
for (let a = MIN; a <= MAX; a += STEP) jobs.push(a);
// 6 decimals here, so neighbours still share exact corners when they are merged in step 2
const ring = (c) => encodeLine(c.map(([x, y]) => [x * 10, y * 10]));
async function read(a, b) {
  const j = await ask({ where: `OBJECTID>=${a} AND OBJECTID<${b} AND ${WANT}`, outFields: 'OWNER_TYPE,FEATURE_AREA_SQM', outSR: '4326', geometryPrecision: '6', resultRecordCount: '1000', f: 'geojson' });
  if (j.exceededTransferLimit || j.features.length >= 1000) { const m = (a + b) >> 1; return [...await read(a, m), ...await read(m, b)]; }
  return j.features.filter((f) => f.geometry).map((f) => [f.properties.OWNER_TYPE ?? '', Math.round(f.properties.FEATURE_AREA_SQM ?? 0), (f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates).map((p) => p.map(ring))]);
}
let next = 0, done = 0, got = 0; const t0 = Date.now();
await Promise.all(Array.from({ length: 6 }, async () => {
  while (next < jobs.length) {
    const a = jobs[next++], file = `${dir}/${a}.json`;
    if (!existsSync(file)) { const r = await read(a, Math.min(a + STEP, MAX + 1)); got += r.length; writeFileSync(file + '.tmp', JSON.stringify(r)); renameSync(file + '.tmp', file); }
    if (++done % 50 === 0) console.log(`${done}/${jobs.length} batches, ${got} parcels, ${Math.round((Date.now() - t0) / 1000)}s`);
  }
}));
writeFileSync(`${dir}/done.txt`, JSON.stringify({ count: COUNT, date: new Date().toLocaleDateString('en-CA') })); console.log('complete', got, 'of', COUNT);
