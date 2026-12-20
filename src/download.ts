import { db, uid, type Conditions, type Region } from './db';
import { countTiles, listTiles, splitBBox, tileRange, type BBox, type Tile } from './geo';
import { fetchLand, isLand, LAND_BOUNDS, LAND_Z0, LAND_Z1 } from './land';
import { call } from './rpc';
import { DOWNLOADABLE, fetchOverlay, overlayById } from './sources';
import { MAIN, NET_Z, netIndex, squaresIn } from './netfiles';
import { tileKey, tileUrl, type TileSource } from './tiles';

// OpenFreeMap's terms for offline use: per user-started download, at most 3,000 tiles, 50 MB and 4 parallel requests.
export const BASE_MAX_TILES = 3000;
const BASE_MAX_BYTES = 50e6, BASE_PARALLEL = 4, BASE_Z = 14, DEM_Z = 12, TOPO_Z = 13, OVERPASS_STEP = .25;
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];

export interface Progress { label: string; done: number; total: number }
type Report = (p: Progress) => void;

export function estimate(b: BBox, topo: boolean, zoom?: Region['zoom']) {
  const base = countTiles(b, 0, zoom?.base ?? BASE_Z), dem = countTiles(b, 0, zoom?.dem ?? DEM_Z), t = topo ? countTiles(b, 6, TOPO_Z) : 0;
  return { tiles: base, tooBig: base > BASE_MAX_TILES, bytes: Math.min(base * 22e3, BASE_MAX_BYTES) + dem * 95e3 + t * 180e3 + base * 6e3 };
}

const sleep = (ms: number, signal: AbortSignal) => new Promise<void>((ok, no) => {
  const stop = () => { clearTimeout(t); no(signal.reason); }, t = setTimeout(() => { signal.removeEventListener('abort', stop); ok(); }, ms);
  signal.addEventListener('abort', stop, { once: true });
});

async function getTiles(s: TileSource, b: BBox, z0: number, z1: number, parallel: number, label: string, report: Report, signal: AbortSignal, maxBytes = Infinity, only?: Tile[]) {
  const d = await db(), list = only ?? listTiles(b, z0, z1);
  let i = 0, done = 0, bytes = 0, failed = 0, capped = false;
  const worker = async () => {
    while (i < list.length && !capped) {
      const { z, x, y } = list[i++], k = tileKey(s, z, x, y);
      signal.throwIfAborted();
      if (isLand(s) || s === 'net' || !(await d.getKey('tiles', k))) { // ownership and trails change, so a refresh always reads them again
        for (let a = 0; ; a++) {
          try {
            if (isLand(s)) { const buf = await fetchLand(z, x, y); await d.put('tiles', buf, k); bytes += buf.byteLength; break; }
            const r = await fetch(await tileUrl(s, z, x, y), { signal: AbortSignal.any([signal, AbortSignal.timeout(90e3)]) }); // a stalled connection must not hang the download
            if (r.status === 404 || r.status === 204) break; // nothing there, such as open ocean
            if (!r.ok) throw new Error(String(r.status));
            const buf = await r.arrayBuffer(); await d.put('tiles', buf, k);
            bytes += +(r.headers.get('content-length') ?? 0) || buf.byteLength;
            break;
          } catch (e) {
            signal.throwIfAborted();
            if ((e as Error).name === 'QuotaExceededError') throw new Error('This device is out of storage for offline maps.');
            if (a >= 2) { failed++; break; }
            await sleep(800 * 2 ** a, signal);
          }
        }
      }
      if (bytes >= maxBytes) capped = true;
      report({ label, done: ++done, total: list.length });
    }
  };
  await Promise.all(Array.from({ length: parallel }, worker));
  return { bytes, failed, capped: capped && i < list.length };
}

const query = ([w, s, e, n]: BBox) => `[out:json][timeout:60][bbox:${s},${w},${n},${e}];
(way[highway][highway!~"^(proposed|construction|abandoned|razed|platform|raceway|elevator|corridor|bus_stop|rest_area|services|no)$"];way[route=ferry];way["piste:type"~"nordic|skitour"];);out body geom qt;
(node[barrier~"^(gate|lift_gate|swing_gate|sliding_gate|bollard|block|jersey_barrier|chain|log|debris|cycle_barrier|motorcycle_barrier|stile)$"];node[ford];node[highway=ford];);out body qt;
(nwr[tourism~"^(camp_site|caravan_site|alpine_hut|wilderness_hut|viewpoint|camp_pitch)$"];nwr[amenity~"^(shelter|drinking_water|water_point|fuel|toilets|sanitary_dump_station|bear_box|ranger_station)$"];nwr[man_made~"^(water_tap|water_well)$"];nwr[building=cabin][name];node[natural~"^(spring|hot_spring|peak)$"];node[highway=trailhead];node[information=trailhead];);out tags center qt;`;

/** Only for places outside BC and Alberta. Overpass is a shared volunteer service that is often full, so this gives up quickly. */
let bestServer = 0; // the one that last worked, so later requests start there
async function overpass(b: BBox, report: (note: string) => void, signal: AbortSignal): Promise<string> {
  const first = bestServer;
  for (let a = 0; ; a++) {
    let why = ''; const server = (first + a) % OVERPASS.length;
    try {
      const r = await fetch(OVERPASS[server], { method: 'POST', body: new URLSearchParams({ data: query(b) }), signal: AbortSignal.any([signal, AbortSignal.timeout(70e3)]) });
      const t = await r.text();
      if (r.ok && t.trimStart().startsWith('{')) {
        // a timed-out query still returns 200, with partial data and a remark
        const tail = t.slice(-600); if (!/"remark"\s*:\s*"runtime error/.test(tail)) { bestServer = server; return t; }
      }
      why = 'busy';
    } catch { signal.throwIfAborted(); why = 'not answering'; }
    if (a >= 3) throw new Error('OpenStreetMap servers are overloaded.');
    const wait = a < OVERPASS.length - 1 ? 1 : 8;
    report(`server ${why}, trying another in ${wait}s`);
    await sleep(wait * 1000, signal);
  }
}

export async function fetchConditions(b: BBox, signal?: AbortSignal): Promise<Conditions> {
  const lon = ((b[0] + b[2]) / 2).toFixed(2), lat = ((b[1] + b[3]) / 2).toFixed(2);
  const get = async (u: string) => { try { const r = await fetch(u, { signal }); return r.ok ? await r.json() : undefined; } catch { return undefined; } };
  const [weather, av] = await Promise.all([
    get(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,snowfall_sum,wind_speed_10m_max&timezone=auto&forecast_days=7`),
    get(`https://api.avalanche.ca/forecasts/en/products/point?lat=${lat}&long=${lon}`),
  ]);
  const rep = av?.report;
  const avalanche = rep?.dangerRatings?.length ? { title: rep.title, validUntil: rep.validUntil, url: av.url, highlights: rep.highlights,
    days: rep.dangerRatings.map((d: any) => ({ day: d.date.display, alp: d.ratings.alp?.rating.display, tln: d.ratings.tln?.rating.display, btl: d.ratings.btl?.rating.display })) } : undefined;
  if (!weather && !avalanche) throw new Error('Could not reach the weather or avalanche services.');
  return { fetched: Date.now(), weather: weather?.daily, avalanche };
}

/** Refreshes only what changes day to day: closures, fires, notices, weather and avalanche danger. */
export async function refreshConditions(r: Region): Promise<Region> {
  const d = await db();
  const live = r.layers.map(overlayById).filter((o) => o?.live);
  const [cond, ...res] = await Promise.allSettled([fetchConditions(r.bbox), ...live.map(async (o) => d.put('overlays', await fetchOverlay(o!, r.bbox), `${r.id}/${o!.id}`))]);
  if (cond.status === 'rejected' && (!res.length || res.every((x) => x.status === 'rejected'))) throw new Error('Could not update. Check your connection.');
  const failed = live.filter((_, i) => res[i].status === 'rejected').map((o) => o!.name);
  const next: Region = { ...r, conditions: cond.status === 'fulfilled' ? cond.value : r.conditions, warnings: [...r.warnings.filter((w) => !w.startsWith('Not updated')), ...(failed.length ? [`Not updated: ${failed.join(', ')}.`] : [])] };
  await d.put('regions', next); return next;
}

export async function downloadRegion(spec: { id?: string; name: string; bbox: BBox; layers: string[]; topo: boolean; major?: string; zoom?: Region['zoom'] }, report: Report, signal: AbortSignal): Promise<Region> {
  const baseZ = spec.zoom?.base ?? BASE_Z, demZ = spec.zoom?.dem ?? DEM_Z;
  if (estimate(spec.bbox, spec.topo, spec.zoom).tooBig) throw new Error('That area is too large for one download. Zoom in, or save it as several areas.');
  const d = await db(), old = spec.id ? await d.get('regions', spec.id) : undefined, id = old?.id ?? uid(), b = spec.bbox, warnings: string[] = [];
  let bytes = old?.bytes ?? 0;
  try {
    const base = await getTiles('base', b, 0, baseZ, BASE_PARALLEL, 'Base map', report, signal, BASE_MAX_BYTES); bytes += base.bytes;
    if (base.capped) warnings.push('Closest zoom level is incomplete: this area hit the 50 MB base map limit. Refresh it to continue, or save smaller areas.');
    const dem = await getTiles('dem', b, 0, demZ, 6, 'Terrain', report, signal); bytes += dem.bytes;
    let failed = base.failed + dem.failed;
    if (spec.topo) { const t = await getTiles('topo', b, 6, TOPO_Z, 3, 'Government topo map', report, signal); bytes += t.bytes; failed += t.failed; }
    if (failed) warnings.push(`${failed} map tiles didn't download. Refresh to fill them in.`);

    const boxes = splitBBox(b, OVERPASS_STEP), texts: string[] = []; let ways = old?.ways ?? 0;
    try {
      const index = await netIndex(), squares = squaresIn(index, b);
      if (squares.length) {
        const t = await getTiles('net', b, NET_Z, NET_Z, 4, 'Roads and trails', report, signal, Infinity, [{ z: MAIN[0], x: MAIN[1], y: MAIN[2] }, ...squares.map((q) => ({ z: NET_Z, ...q }))]);
        if (t.failed) throw new Error('Some trail data did not download.');
        if (!old) bytes += t.bytes; await call('reset');
        ways = squares.length > 6 ? squares.reduce((a, q) => a + index.files[`${q.x}-${q.y}`][2], 0) : await call('count', { bbox: b });
        // older areas carried their own copy
        await d.delete('networks', id); await d.delete('overlays', `${id}/poi`);
      } else {
      for (let i = 0; i < boxes.length; i++) {
        report({ label: 'Roads, trails and places', done: i, total: boxes.length });
        const t = await overpass(boxes[i], (n) => report({ label: `Roads, trails and places (${n})`, done: i, total: boxes.length }), signal);
        texts.push(t); bytes += old ? 0 : t.length / 3;
      }
      report({ label: 'Building the routing network', done: 0, total: 0 });
      ways = (await call('build', { region: id, texts })).ways;
      }
    } catch (e) {
      signal.throwIfAborted();
      warnings.push(old?.ways ? `Roads and trails were not updated: ${(e as Error).message}` : `Routing isn't available here yet. ${(e as Error).message} Refresh to try again.`);
    }

    const layers = spec.layers.map(overlayById).filter((o) => !!o); let n = 0;
    report({ label: 'Public data layers', done: 0, total: layers.length });
    for (const o of layers) {
      if (o.tiles) {
        const l = LAND_BOUNDS[o.tiles], inside = l[0] < b[2] && l[2] > b[0] && l[1] < b[3] && l[3] > b[1];
        if (inside) { const t = await getTiles(o.tiles, b, LAND_Z0, LAND_Z1, 4, o.name, report, signal); if (!old) bytes += t.bytes; if (t.failed) warnings.push(`${o.name} is incomplete. Refresh to fill it in.`); }
        n++; continue;
      }
      try { const fc = await fetchOverlay(o, b, signal); await d.put('overlays', fc, `${id}/${o.id}`); if (!old) bytes += JSON.stringify(fc).length; }
      catch { signal.throwIfAborted(); warnings.push(`${o.name} didn't download.`); }
      report({ label: 'Public data layers', done: ++n, total: layers.length });
    }
    const conditions = spec.major ? undefined : await fetchConditions(b, signal).catch(() => old?.conditions);
    signal.throwIfAborted();
    const region: Region = { id, name: spec.name, bbox: b, created: old?.created ?? Date.now(), updated: Date.now(), bytes, layers: spec.layers, ways, topo: spec.topo, warnings, conditions, ...(spec.major && { major: spec.major, zoom: spec.zoom }) };
    await d.put('regions', region);
    return region;
  } catch (e) {
    if (!old) await purge(id, b, spec);
    throw e;
  }
}

/** Drops an area's data, keeping tiles that another saved area still covers. */
async function purge(id: string, bbox: BBox, spec?: { zoom?: Region['zoom'] }) {
  const d = await db(), others = (await d.getAll('regions')).filter((r) => r.id !== id);
  const top = (s: TileSource, r?: Region) => (s === 'base' ? r?.zoom?.base ?? BASE_Z : s === 'dem' ? r?.zoom?.dem ?? DEM_Z : s === 'topo' ? (r && !r.topo ? -1 : TOPO_Z) : s === 'net' ? NET_Z : r && !r.layers.includes('bc_land') ? -1 : LAND_Z1);
  const covered = (s: TileSource, z: number, x: number, y: number) => others.some((o) => { if (z > top(s, o)) return false; const r = tileRange(o.bbox, z); return x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1; });
  const me = await d.get('regions', id), tx = d.transaction(['tiles', 'regions', 'networks', 'overlays'], 'readwrite'), zoom = me ?? ({ zoom: spec?.zoom, topo: true, layers: ['bc_land'] } as Region);
  for (const [s, z0] of [['base', 0], ['dem', 0], ['topo', 6], ['net', NET_Z], ['landbc', LAND_Z0]] as const)
    for (const t of listTiles(bbox, z0, top(s, zoom))) if (!covered(s, t.z, t.x, t.y)) tx.objectStore('tiles').delete(tileKey(s, t.z, t.x, t.y));
  if (!others.length) tx.objectStore('tiles').delete(tileKey('net', ...MAIN));
  tx.objectStore('regions').delete(id); tx.objectStore('networks').delete(id);
  for (const l of ['poi', ...DOWNLOADABLE.map((o) => o.id)]) tx.objectStore('overlays').delete(`${id}/${l}`);
  await tx.done; await call('reset');
}
export const deleteRegion = (r: Region) => purge(r.id, r.bbox);
