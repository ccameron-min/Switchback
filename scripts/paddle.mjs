// Saves rapids, waterfalls, dams, weirs and boat launches across BC and Alberta into public/data/paddle.json,
// so they show everywhere with no signal. Run with: npm run paddle
import { writeFileSync } from 'node:fs';
import { compactPaddle } from '../src/paddle.ts';

const HOSTS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
const PICK = ['[waterway~"^(rapids|waterfall|dam|weir)$"]', '[natural=waterfall]', '[leisure=slipway]', '[whitewater~"^(put_in|egress|put_in;egress)$"]', '[canoe=put_in]'];
const data = `[out:json][timeout:200];(area["ISO3166-2"="CA-BC"];area["ISO3166-2"="CA-AB"];)->.a;(${PICK.map((p) => `nwr${p}(area.a);`).join('')});out tags geom qt;`;
async function ask() {
  for (let a = 0; ; a++) {
    try {
      const r = await fetch(HOSTS[a % HOSTS.length], { method: 'POST', headers: { 'User-Agent': 'switchback-maps-build/1.0' }, signal: AbortSignal.timeout(240e3), body: new URLSearchParams({ data }) });
      const j = JSON.parse(await r.text()); if (j.remark) throw new Error(j.remark); return j;
    } catch (e) { if (a > 5) throw e; console.log('Trying again:', String(e).slice(0, 80)); await new Promise((r) => setTimeout(r, 5000 + a * 5000)); }
  }
}
const j = await ask(), { features, count } = compactPaddle(j.elements), date = j.osm3s.timestamp_osm_base.slice(0, 10), text = JSON.stringify({ date, features });
if (features.length < 12000) throw new Error(`Only ${features.length} came back`);
writeFileSync('public/data/paddle.json', text);
console.log(j.elements.length, 'fetched,', features.length, 'kept', (text.length / 1e6).toFixed(2) + ' MB', JSON.stringify(count));
