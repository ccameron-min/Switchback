// Saves camps, outhouses, water, cabins and other stops across BC and Alberta into public/data/places.json,
// so they show everywhere without downloading an area first. Run with: npm run places
import { writeFileSync } from 'node:fs';
import { compactPlaces } from '../src/places.ts';

const HOSTS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
const SETS = [
  'nwr[tourism~"^(camp_site|caravan_site|alpine_hut|wilderness_hut)$"]', 'nwr[tourism=camp_pitch]', 'nwr[amenity=toilets]',
  'nwr[amenity=shelter]', 'nwr[amenity~"^(drinking_water|water_point|bear_box|ranger_station|sanitary_dump_station)$"]', 'nwr[amenity=fuel]',
  'nwr[man_made~"^(water_tap|water_well)$"]', 'nwr[building=cabin][name]', 'nwr[tourism=viewpoint]', 'node[natural~"^(spring|hot_spring)$"]', 'node[natural=peak][name]',
  'node[highway=trailhead]', 'node[information=trailhead]',
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function ask(sel, area) {
  for (let a = 0; ; a++) {
    try {
      const r = await fetch(HOSTS[a % HOSTS.length], { method: 'POST', headers: { 'User-Agent': 'switchback-maps-build/1.0' }, signal: AbortSignal.timeout(240e3),
        body: new URLSearchParams({ data: `[out:json][timeout:200];area["ISO3166-2"="CA-${area}"]->.a;${sel}(area.a);out tags center qt;` }) });
      const j = JSON.parse(await r.text()); if (j.remark) throw new Error(j.remark);
      return j.elements;
    } catch (e) { if (a > 9) throw e; await sleep(5000 + a * 5000); }
  }
}
const all = [];
for (const area of ['BC', 'AB']) for (const s of SETS) { const e = await ask(s, area); all.push(...e); console.log(area, s.slice(0, 60), e.length); }
const out = compactPlaces(all), text = JSON.stringify({ date: new Date().toLocaleDateString('en-CA'), ...out });
if (out.p.length < 12000) throw new Error(`Only ${out.p.length} places came back`);
writeFileSync('public/data/places.json', text);
console.log(out.p.length, 'places', (text.length / 1e6).toFixed(2) + ' MB', JSON.stringify(out.count));
