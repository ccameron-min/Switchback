import * as ml from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';
import mlcontour from 'maplibre-contour';
import { db } from './db';
import { lat2y } from './geo';
import { LAND_BOUNDS, LAND_Z0, LAND_Z1, OWNERS } from './land';
import { OVERLAYS, POI_KINDS, REC_ICONS } from './sources';
import { WINTER } from './official';
import { PADDLE_KINDS } from './paddle';
import { SORTS } from './sightings';
import { WP_TYPES } from './waypoints';
import { decodeDem, loadTile, type TileSource } from './tiles';

ml.setWorkerUrl(workerUrl);
const FONT_RANGES = new Set(['0-255', '256-511', '512-767', '768-1023', '7680-7935', '8192-8447']);
const parse = (url: string) => { const [s, z, x, y] = url.split('://')[1].split('/'); return { s: s as TileSource, z: +z, x: +x, y: +y }; };

ml.addProtocol('off', async (p, a) => { const { s, z, x, y } = parse(p.url); return { data: await loadTile(s, z, x, y, a.signal) }; });
ml.addProtocol('glyph', async (p, a) => {
  const [font, range] = p.url.split('://')[1].split('/');
  if (!FONT_RANGES.has(range)) return { data: new ArrayBuffer(0) }; // scripts we don't bundle just don't draw
  return { data: await (await fetch(new URL(`fonts/${font}/${range}.pbf`, document.baseURI), { signal: a.signal })).arrayBuffer() };
});

// Avalanche-style slope shading: bands start at 27 degrees, where slab avalanches become possible.
const BANDS: [number, number[]][] = [[50, [60, 40, 90, 150]], [45, [120, 50, 160, 150]], [40, [200, 40, 60, 150]], [35, [235, 100, 40, 150]], [30, [245, 165, 35, 140]], [27, [250, 225, 70, 120]]];
export const SLOPE_LEGEND = BANDS.map(([d, c], i) => ({ label: i ? `${d}-${BANDS[i - 1][0]}°` : `${d}°+`, color: `rgb(${c.slice(0, 3)})` })).reverse();
ml.addProtocol('slope', async (p, a) => {
  const { z, x, y } = parse(p.url), e = await decodeDem(await loadTile('dem', z, x, y, a.signal));
  const lat = Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + .5)) / 2 ** z))), res = (40075016.7 * Math.cos(lat)) / 2 ** z / 256;
  const img = new ImageData(256, 256), at = (i: number, j: number) => e[Math.max(0, Math.min(255, j)) * 256 + Math.max(0, Math.min(255, i))];
  for (let j = 0; j < 256; j++) for (let i = 0; i < 256; i++) {
    const w = Math.min(i + 1, 255) - Math.max(i - 1, 0), h = Math.min(j + 1, 255) - Math.max(j - 1, 0);
    const deg = Math.atan(Math.hypot((at(i + 1, j) - at(i - 1, j)) / (w * res), (at(i, j + 1) - at(i, j - 1)) / (h * res))) * 180 / Math.PI;
    const band = BANDS.find(([d]) => deg >= d); if (band) img.data.set(band[1], (j * 256 + i) * 4);
  }
  return { data: await createImageBitmap(img) };
});

const dem = new mlcontour.DemSource({ url: 'off://dem/{z}/{x}/{y}', encoding: 'terrarium', maxzoom: 12, worker: false, cacheSize: 120 });
(dem.manager as any).getTile = async (url: string, a: AbortController) => { const { z, x, y } = parse(url); return { data: new Blob([await loadTile('dem', z, x, y, a.signal)]) }; };
dem.setupMaplibre(ml as any);

/** 24 x 24 filled shapes */
export const ICONS: Record<string, string> = {
  sign: 'M11 4h2v2h4l3 2.500-3 2.500h-4v9h-2v-9H6V6h5z', table: 'M6 7h12v2h-3.500l1.200 3H20v2h-3.500l1.500 4h-2.200l-1.500-4H9.700l-1.500 4H6l1.500-4H4v-2h4.300l1.200-3H6zm5.600 2-1.200 3h3.200l-1.200-3z', rv: 'M3 7h13v2h2.500L21 12.500V16h-2a2.200 2.200 0 0 1-4.400 0H9.400A2.200 2.200 0 0 1 5 16H3zm2 2v3h4V9zm11 1.500V13h3l-1.500-2.500z',
  tent: 'M12 5 4 18h5l3-5 3 5h5z', hut: 'M12 5 4 11v8h5v-5h6v5h5v-8z', drop: 'M12 4c4 5 5.500 7.500 5.500 10a5.500 5.500 0 0 1-11 0C6.500 11.500 8 9 12 4z',
  fuel: 'M6 5h8v14H6zm9 4 3 2v6h-2v-5l-1-1zM8 7v3h4V7z', flag: 'M7 4h2v1h9l-2.500 3.500L18 12H9v8H7z', peak: 'M3 18 10 6l4 7 2-3 5 8z', eye: 'M2 12c5-8 15-8 20 0-5 8-15 8-20 0zm10-3.200a3.200 3.200 0 1 0 0 6.400 3.200 3.200 0 0 0 0-6.400z',
  ranger: 'M12 4l7 2.500v5c0 4-3 7-7 8.500-4-1.500-7-4.500-7-8.500v-5zM12 8l-1.100 2.400-2.600.3 1.900 1.800-.5 2.600 2.300-1.300 2.300 1.300-.5-2.600 1.900-1.800-2.600-.3z', toilet: 'M6.500 6.500 17.500 4v3H17v13H7.500V8.500h-1zM13 9.500a3 3 0 1 0 2 4.800 3.400 3.400 0 0 1-2-4.800z',
  cache: 'M4 7h16v11H4zm2 2v2.500h12V9zm4.500 4.500v2h3v-2z', shelter: 'M12 5 3 11h2v8h2v-8h10v8h2v-8h2z', ban: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zm0 2.500c1.200 0 2.300.4 3.300 1.100l-7.700 7.700A5.500 5.500 0 0 1 12 6.500zm0 11c-1.200 0-2.300-.4-3.300-1.100l7.700-7.700A5.500 5.500 0 0 1 12 17.500z',
  parking: 'M8 5h5a4.500 4.500 0 0 1 0 9h-2v5H8zm3 3v3h2a1.500 1.500 0 0 0 0-3z', gate: 'M4 6h2.500v12H4zM17.500 6H20v12h-2.500zM6.500 8h11v2h-11zM6.500 13h11v2h-11z', aim: 'M11 3h2v3.100a6 6 0 0 1 4.900 4.900H21v2h-3.100a6 6 0 0 1-4.900 4.900V21h-2v-3.100A6 6 0 0 1 6.100 13H3v-2h3.100A6 6 0 0 1 11 6.100zM12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
  paw: 'M12 11.500c3 0 5 2.800 5 5S15 19 12 19s-5-.300-5-2.500 2-5 5-5zM5.500 8.500a1.800 2.200 0 1 0 .01 0zM9.500 4.500a1.800 2.200 0 1 0 .01 0zM14.500 4.500a1.800 2.200 0 1 0 .01 0zM18.500 8.500a1.800 2.200 0 1 0 .01 0z', fish: 'M3 12c3-5 9-6 13-1l5-3.500v9L16 13c-4 5-10 4-13-1zM7.500 10a1.200 1.200 0 1 0 .01 0z', boat: 'M3 14h18c-1 4-4 5-9 5s-8-1-9-5zM11 4v8.500H5.500zM13 6l4.500 6.500H13z',
  up: 'M12 4l7 8h-4.500v8h-5v-8H5z', down: 'M12 20l-7-8h4.500V4h5v8H19z', flat: 'M4 8h16v3H4zM4 13.500h16v3H4z',
  rapids: 'M3 8l3-3 3 3 3-3 3 3 3-3 3 3v3l-3-3-3 3-3-3-3 3-3-3-3 3zM3 15l3-3 3 3 3-3 3 3 3-3 3 3v3l-3-3-3 3-3-3-3 3-3-3-3 3z', falls: 'M3 4.500h8v3H3zM11 4.500c5.500 0 8 2.500 8 7.500v3.500h-2.600V12c0-3-1.700-4.500-5.400-4.500zM11 9c2.500 0 3.600 1.200 3.600 3.500v3H12v-3c0-.700-.300-1-1-1zM3 20l3-3 3 3 3-3 3 3 3-3 3 3v1.500H3z', dam: 'M10 4h5l4 16h-9zM3 7h5.500v2.500H3zM3 11.500h5.500V14H3zM3 16h5.500v2.500H3z',
  climb: 'M3 20 8 5l4 3 2-4 7 16h-6l-2-5-2.500 2L9 20z',
  bird: 'M4 11c2.500-4 7-5 10-3l1.500-1.800a2.600 2.600 0 0 1 4.300 1.600L22 9l-2.200 1c0 4-3 7-7 7H9.500L4 19.500 6.200 16C4.200 15 3.300 13.500 4 11z', mushroom: 'M4 12c0-5 4-8 8-8s8 3 8 8zm5.500 1.500h5l1 6.500h-7z', note: 'M5 5h14v10h-7l-4 4v-4H5zm3 3v1.500h8V8zm0 3v1.500h5V11z', dot: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z', hazard: 'M10.500 5h3l-.5 9h-2zM10.500 16h3v3h-3z', fire: 'M12 3c1 4 6 6 5 12-.5 3-3 5-5 5s-5-2-5-5c0-2 1-3 2-4 0 2 1 3 2 3 1-3-1-6 1-11z', pin: 'M12 4l2.400 5 5.600.7-4 4 1 5.800-5-2.800-5 2.800 1-5.800-4-4 5.600-.7z',
};
/** Your own waypoints are square, so they stand apart from the round built-in places. */
function icon(name: string, color: string, square = false): ImageData {
  const S = 52, c = new OffscreenCanvas(S, S), g = c.getContext('2d')!;
  const shape = (r: number) => { g.beginPath(); if (square) g.roundRect(S / 2 - r, S / 2 - r, r * 2, r * 2, r * .4); else g.arc(S / 2, S / 2, r, 0, 7); };
  shape(23); g.fillStyle = '#fff'; g.fill();
  shape(20); g.fillStyle = color; g.fill();
  g.translate(S / 2 - 15.600, S / 2 - 15.600); g.scale(1.300, 1.300); g.fillStyle = '#fff'; g.fill(new Path2D(ICONS[name]), 'evenodd');
  return g.getImageData(0, 0, S, S);
}

const FC = (features: GeoJSON.Feature[] = []): GeoJSON.FeatureCollection => ({ type: 'FeatureCollection', features });
const R = ['Noto Sans Regular'], B = ['Noto Sans Bold'], I = ['Noto Sans Italic'];
const zw = (...s: any[]): any => ['interpolate', ['exponential', 1.5], ['zoom'], ...s];
const cls = (...c: string[]): any => ['match', ['get', 'class'], c, true, false];
const name: any = ['coalesce', ['get', 'name:latin'], ['get', 'name_en'], ['get', 'name']];
const halo = { 'text-halo-color': 'rgba(255,255,255,.9)', 'text-halo-width': 1.5 };
const tint = (o: { color: string }): any => ['case', ['==', ['get', '_c'], 1], '#c81e1e', o.color];
const solid: any = ['all', ['!=', ['get', 'surface'], 'unpaved'], ['!', cls('track', 'path', 'ferry', 'rail', 'transit', 'aerialway', 'pier')]];

const single: any = ['!', ['has', 'point_count']];
/** Layers with so many pins that they are grouped. */
const crowds = ['bc_rec', 'sightings', 'climbing', 'rivers', 'paddle'];
/** The numbered circles standing in for a crowd of pins. */
const group = (id: string, color: string, minzoom: number): any[] => [
  { id: `${id}-group`, type: 'circle', source: id, minzoom, filter: ['has', 'point_count'], paint: { 'circle-color': ['case', ['==', ['coalesce', ['get', 'shut'], 0], 1], '#b91c1c', color], 'circle-opacity': .82, 'circle-radius': ['step', ['get', 'point_count'], 11, 10, 14, 50, 17], 'circle-stroke-color': '#fff', 'circle-stroke-width': 1.500 } },
  { id: `${id}-count`, type: 'symbol', source: id, minzoom, filter: ['has', 'point_count'], layout: { 'text-field': ['get', 'point_count_abbreviated'], 'text-font': B, 'text-size': 11, 'text-allow-overlap': true }, paint: { 'text-color': '#fff' } }];
/** Handy on site but not worth a pin from far away. Water, camps, huts and ranger stations always count as important. */
export const MINOR = ['toilet', 'cache', 'dump', 'view'];
function style(): ml.StyleSpecification {
  const v = (id: string, type: string, layer: string, rest: object) => ({ id, type, source: 'base', 'source-layer': layer, ...rest });
  const layers: any[] = [
    { id: 'bg', type: 'background', paint: { 'background-color': '#f1f3ea' } },
    v('wood', 'fill', 'landcover', { filter: cls('wood', 'forest'), paint: { 'fill-color': '#cfe2bd', 'fill-opacity': .85 } }),
    v('grass', 'fill', 'landcover', { filter: cls('grass', 'farmland', 'wetland'), paint: { 'fill-color': ['match', ['get', 'class'], 'wetland', '#cfe3d8', '#e2ebcf'] } }),
    v('rock', 'fill', 'landcover', { filter: cls('rock', 'sand'), paint: { 'fill-color': '#dedbd3' } }),
    v('ice', 'fill', 'landcover', { filter: cls('ice'), paint: { 'fill-color': '#e4f3fa' } }),
    v('urban', 'fill', 'landuse', { filter: cls('residential', 'commercial', 'industrial'), paint: { 'fill-color': '#e6e3dd', 'fill-opacity': .7 } }),
    v('park', 'line', 'park', { minzoom: 7, paint: { 'line-color': '#4f8a4b', 'line-width': 1.2, 'line-dasharray': [4, 2], 'line-opacity': .6 } }),
    v('water', 'fill', 'water', { paint: { 'fill-color': '#a3cde2' } }),
    v('river', 'line', 'waterway', { paint: { 'line-color': '#6baacb', 'line-width': zw(8, .6, 14, ['match', ['get', 'class'], 'river', 3, 1.200]) } }),
    { id: 'topo', type: 'raster', source: 'topo', layout: { visibility: 'none' } },
    { id: 'sat', type: 'raster', source: 'sat', layout: { visibility: 'none' } },
    { id: 'hillshade', type: 'hillshade', source: 'dem', paint: { 'hillshade-exaggeration': .45, 'hillshade-shadow-color': '#3d4a3f', 'hillshade-highlight-color': '#ffffff', 'hillshade-accent-color': '#5d6b5a' } },
    { id: 'slope', type: 'raster', source: 'slope', layout: { visibility: 'none' }, paint: { 'raster-opacity': .75, 'raster-resampling': 'nearest' } },
    { id: 'contour', type: 'line', source: 'contours', 'source-layer': 'contours', paint: { 'line-color': '#a06a3a', 'line-opacity': .55, 'line-width': ['match', ['get', 'level'], 1, 1.100, .5] } },
    { id: 'contour-label', type: 'symbol', source: 'contours', 'source-layer': 'contours', minzoom: 12, filter: ['>', ['get', 'level'], 0], layout: { 'symbol-placement': 'line', 'text-field': ['concat', ['number-format', ['get', 'ele'], {}], ' m'], 'text-font': R, 'text-size': 10 }, paint: { 'text-color': '#8a5526', ...halo } },
    v('building', 'fill', 'building', { minzoom: 14, paint: { 'fill-color': '#c9c3ba' } }),
    v('rail', 'line', 'transportation', { filter: cls('rail'), minzoom: 9, paint: { 'line-color': '#8b8f8d', 'line-width': 1.200, 'line-dasharray': [6, 2] } }),
    v('ferry', 'line', 'transportation', { filter: cls('ferry'), paint: { 'line-color': '#3e7fa8', 'line-width': 1.200, 'line-dasharray': [5, 4] } }),
    v('path', 'line', 'transportation', { filter: cls('path'), minzoom: 11, paint: { 'line-color': '#1f5e4a', 'line-width': zw(11, .8, 16, 2.600), 'line-dasharray': [3, 1.500] } }),
    v('track', 'line', 'transportation', { filter: cls('track'), minzoom: 9, paint: { 'line-color': '#8c4a1c', 'line-width': zw(9, .5, 12, 1.300, 16, 3.500), 'line-dasharray': [6, 2] } }),
    v('road-case', 'line', 'transportation', { filter: ['!', cls('track', 'path', 'ferry', 'rail', 'transit', 'aerialway', 'pier')], layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': ['case', ['==', ['get', 'surface'], 'unpaved'], '#8c4a1c', '#7d8580'], 'line-width': zw(6, .5, 12, ['match', ['get', 'class'], ['motorway', 'trunk', 'primary'], 5, ['secondary', 'tertiary'], 3.500, 1.800], 16, ['match', ['get', 'class'], ['motorway', 'trunk', 'primary'], 15, ['secondary', 'tertiary'], 11, 7]) } }),
    v('road', 'line', 'transportation', { minzoom: 8, filter: solid, layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': ['match', ['get', 'class'], ['motorway', 'trunk'], '#f0a04b', 'primary', '#f7cf72', ['secondary', 'tertiary'], '#fff2b8', '#ffffff'], 'line-width': zw(8, .3, 12, ['match', ['get', 'class'], ['motorway', 'trunk', 'primary'], 3.500, ['secondary', 'tertiary'], 2.200, 1], 16, ['match', ['get', 'class'], ['motorway', 'trunk', 'primary'], 12, ['secondary', 'tertiary'], 9, 5.500]) } }),
    v('road-dirt', 'line', 'transportation', { minzoom: 9, filter: ['all', ['==', ['get', 'surface'], 'unpaved'], ['!', cls('track', 'path')]], paint: { 'line-color': '#f6e3cf', 'line-width': zw(9, .3, 12, 1, 16, 5), 'line-dasharray': [4, 1] } }),
    v('lift', 'line', 'transportation', { filter: cls('aerialway'), minzoom: 11, paint: { 'line-color': '#444', 'line-width': 1, 'line-dasharray': [8, 3] } }),
    v('border', 'line', 'boundary', { filter: ['<=', ['coalesce', ['get', 'admin_level'], 99], 4], paint: { 'line-color': '#7a5c86', 'line-width': 1.200, 'line-dasharray': [6, 3, 1, 3] } }),
    { id: 'bc_land-crown', type: 'fill', source: 'bc_wmu', minzoom: LAND_Z0, layout: { visibility: 'none' }, paint: { 'fill-color': OWNERS.crown[0], 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 8, .12, 13, .08, 16, .04] } }, // everything in BC; parcels draw over it
    ...OVERLAYS.filter((o) => o.tiles).flatMap((o) => { const src = { source: o.id, 'source-layer': 'land', minzoom: LAND_Z0, layout: { visibility: 'none' } }; return [
      { id: o.id, type: 'fill', ...src, paint: { 'fill-color': o.paint, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 8, .26, 12, .18, 14, .1, 16, .05] } },
      { id: `${o.id}-edge`, type: 'line', ...src, minzoom: 10, paint: { 'line-color': o.paint, 'line-width': zw(10, .4, 12, 1, 14, 2.200, 16, 3), 'line-opacity': .8 } }]; }),
    ...OVERLAYS.filter((o) => o.geom === 'fill' && !o.tiles).flatMap((o) => [
      { id: o.id, type: 'fill', source: o.id, layout: { visibility: 'none' }, paint: { 'fill-color': o.paint ?? tint(o), 'fill-opacity': o.id === 'protected' ? .1 : ['case', ['==', ['get', '_c'], 1], .2, o.file ? .06 : .22] } },
      { id: `${o.id}-edge`, type: 'line', source: o.id, layout: { visibility: 'none' }, paint: { 'line-color': o.paint ?? tint(o), 'line-width': zw(5, .7, 12, 2) } }]),
    ...OVERLAYS.filter((o) => o.id === 'official').map((o) => ({ id: o.id, type: 'line', source: o.id, minzoom: o.minzoom, layout: { visibility: 'none' }, paint: { 'line-color': o.paint, 'line-width': zw(8, .8, 11, 1.300, 16, 3), 'line-dasharray': [2, 1], 'line-opacity': ['match', ['get', 's'], 'nr', .6, 1] } })),
    ...OVERLAYS.filter((o) => o.geom === 'line' && o.id !== 'official').map((o) => ({ id: o.id, type: 'line', source: o.id, layout: { visibility: 'none' },
      paint: { 'line-color': o.color, 'line-opacity': ['case', ['==', ['get', 'LIFE_CYCLE_STATUS_CODE'], 'RETIRED'], .55, .9], 'line-width': zw(10, 1, 15, 3), 'line-dasharray': ['case', ['==', ['get', 'LIFE_CYCLE_STATUS_CODE'], 'RETIRED'], ['literal', [2, 2]], ['literal', [1, 0]]] } })),
    ...OVERLAYS.filter((o) => o.label).map((o) => ({ id: `${o.id}-name`, type: 'symbol', source: o.id, minzoom: ['bc_wmu', 'ab_wmu', 'ab_fmz', 'ab_pluz'].includes(o.id) ? 5 : 8, layout: { visibility: 'none', ...(o.geom === 'line' && { 'symbol-placement': 'line' }), 'text-field': o.label, 'text-font': B, 'text-size': o.geom === 'line' ? 11 : 12, 'text-max-width': 9, 'text-padding': o.geom === 'line' ? 2 : 12 }, paint: { 'text-color': o.paint ?? tint(o), ...halo } })),
    { id: 'region-edge', type: 'line', source: 'regions', paint: { 'line-color': '#0f6b57', 'line-width': 2, 'line-opacity': .7, 'line-dasharray': [2, 2] } },
    { id: 'saved-line', type: 'line', source: 'saved', filter: ['==', ['geometry-type'], 'LineString'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['match', ['get', 'kind'], 'track', '#2563c9', '#7c3aa8'], 'line-width': 3.500, 'line-opacity': .85 } },
    { id: 'alt', type: 'line', source: 'route', filter: ['!', ['get', 'sel']], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#8f8791', 'line-width': 5, 'line-opacity': .8 } },
    { id: 'route-case', type: 'line', source: 'route', filter: ['get', 'sel'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#fff', 'line-width': 8 } },
    { id: 'route', type: 'line', source: 'route', filter: ['get', 'sel'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['coalesce', ['get', 'color'], '#d0156b'], 'line-width': 4.500 } },
    { id: 'rec', type: 'line', source: 'rec', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#2563c9', 'line-width': 4 } },
    v('road-name', 'symbol', 'transportation_name', { minzoom: 12, layout: { 'symbol-placement': 'line', 'text-field': ['coalesce', name, ['get', 'ref']], 'text-font': R, 'text-size': 11 }, paint: { 'text-color': '#3a3f3c', ...halo } }),
    v('river-name', 'symbol', 'waterway', { minzoom: 12, layout: { 'symbol-placement': 'line', 'text-field': name, 'text-font': I, 'text-size': 11 }, paint: { 'text-color': '#2c6c8f', ...halo } }),
    v('lake-name', 'symbol', 'water_name', { layout: { 'text-field': name, 'text-font': I, 'text-size': 12, 'text-max-width': 7 }, paint: { 'text-color': '#2c6c8f', ...halo } }),
    v('peak', 'symbol', 'mountain_peak', { minzoom: 9, layout: { 'text-field': ['concat', '▲ ', ['coalesce', name, ''], ['case', ['has', 'ele'], ['concat', '\n', ['to-string', ['get', 'ele']], ' m'], '']], 'text-font': R, 'text-size': 11, 'text-max-width': 8, 'symbol-sort-key': ['get', 'rank'] }, paint: { 'text-color': '#4a3b2c', ...halo } }),
    v('place', 'symbol', 'place', { filter: cls('city', 'town', 'village', 'hamlet', 'suburb', 'province', 'state'), layout: { 'text-field': name, 'text-font': B, 'text-max-width': 8, 'symbol-sort-key': ['get', 'rank'], 'text-size': ['match', ['get', 'class'], 'city', 17, 'town', 14, 12] }, paint: { 'text-color': '#1d2a24', ...halo } }),
    { id: 'poi-minor', type: 'symbol', source: 'poi-minor', minzoom: 12.500, layout: { 'icon-image': ['concat', 'poi-', ['get', 'kind']], 'icon-size': zw(12, .3, 15, .46), 'icon-overlap': ['step', ['zoom'], 'never', 14, 'always'], 'symbol-sort-key': ['get', 'rank'], 'text-field': ['step', ['zoom'], '', 14, ['get', 'name']], 'text-font': R, 'text-size': 11, 'text-offset': [0, 1.200], 'text-anchor': 'top', 'text-optional': true, 'text-max-width': 8 }, paint: { 'text-color': '#22302a', ...halo } },
    ...group('poi', '#3f6b58', 9),
    { id: 'poi', type: 'symbol', source: 'poi', minzoom: 9, filter: single, layout: { 'icon-image': ['concat', 'poi-', ['get', 'kind']], 'icon-size': zw(10, .34, 15, .5), 'symbol-sort-key': ['get', 'rank'], 'icon-overlap': ['step', ['zoom'], 'never', 13, 'always'], 'text-field': ['step', ['zoom'], '', 13, ['get', 'name']], 'text-font': R, 'text-size': 11, 'text-offset': [0, 1.200], 'text-anchor': 'top', 'text-optional': true, 'text-max-width': 8 }, paint: { 'text-color': '#22302a', ...halo } },
    ...group('bc_rec', '#1d7a46', 0), ...group('sightings', '#475569', 0), ...group('climbing', '#b4235a', 0), ...group('rivers', '#0b63a5', 0), ...group('paddle', '#a34a12', 7),
    ...OVERLAYS.filter((o) => o.geom === 'point').map((o) => ({ id: o.id, type: 'symbol', source: o.id, ...(crowds.includes(o.id) && { filter: single }), minzoom: ['bc_noshoot_pins', 'paddle'].includes(o.id) ? 7 : 0, layout: { visibility: 'none', ...(o.id === 'paddle' && { 'icon-overlap': ['step', ['zoom'], 'never', 13, 'always'], 'symbol-sort-key': ['match', ['get', 'k'], ['dam', 'weir'], 0, 'falls', 1, 'rapids', 2, 3] }), 'icon-image': o.id === 'paddle' ? ['concat', 'paddle-', ['get', 'k']] : o.id === 'rivers' ? ['concat', 'river-', ['get', 'pin']] : o.id === 'sightings' ? ['concat', 'sight-', ['get', 'sort']] : ['case', ['==', ['get', 'CLOSURE_IND'], 'Y'], 'closed', ...(o.id === 'bc_rec' ? [['>', ['to-number', ['get', 'DEFINED_CAMPSITES'], 0], 0], 'rec-camp', ['in', 'trail', ['downcase', ['coalesce', ['get', 'PROJECT_TYPE'], '']]], 'rec-trail', 'rec-day'] : [o.id])], 'icon-size': .5, 'icon-allow-overlap': !crowds.includes(o.id),
      'text-field': ['step', ['zoom'], '', 12, ['coalesce', ['get', 'PROJECT_NAME'], ['get', 'ALERT_TYPE'], ['get', 'INCIDENT_NAME'], ['get', 'name'], '']], 'text-font': B, 'text-size': 11, 'text-offset': [0, 1.300], 'text-anchor': 'top', 'text-optional': true, 'text-max-width': 8 }, paint: { 'text-color': o.color, ...halo } })),
    { id: 'saved-point', type: 'symbol', source: 'saved', filter: ['==', ['geometry-type'], 'Point'], layout: { 'icon-image': ['coalesce', ['get', 'icon'], 'waypoint'], 'icon-size': .55, 'icon-allow-overlap': true, 'text-field': ['get', 'name'], 'text-font': B, 'text-size': 12, 'text-offset': [0, 1.300], 'text-anchor': 'top', 'text-optional': true }, paint: { 'text-color': '#5b2a7a', ...halo } },
    { id: 'wind', type: 'fill', source: 'wind', paint: { 'fill-color': '#f97316', 'fill-opacity': .38 } },
    { id: 'wind-edge', type: 'line', source: 'wind', paint: { 'line-color': '#9a3412', 'line-width': 2 } },
    { id: 'measure-fill', type: 'fill', source: 'measure', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': '#0ea5e9', 'fill-opacity': .18 } },
    { id: 'measure-case', type: 'line', source: 'measure', filter: ['==', ['geometry-type'], 'LineString'], paint: { 'line-color': '#fff', 'line-width': 6 } },
    { id: 'measure', type: 'line', source: 'measure', filter: ['==', ['geometry-type'], 'LineString'], paint: { 'line-color': '#0369a1', 'line-width': 3 } },
    { id: 'measure-dot', type: 'circle', source: 'measure', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 6, 'circle-color': '#0369a1', 'circle-stroke-color': '#fff', 'circle-stroke-width': 2.500 } },
    { id: 'me-acc', type: 'fill', source: 'me', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': '#1a73e8', 'fill-opacity': .12 } },
    { id: 'me', type: 'circle', source: 'me', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 8, 'circle-color': '#1a73e8', 'circle-stroke-color': '#fff', 'circle-stroke-width': 3 } },
    { id: 'hover', type: 'circle', source: 'hover', paint: { 'circle-radius': 6, 'circle-color': '#fff', 'circle-stroke-color': '#d0156b', 'circle-stroke-width': 3 } },
  ];
  // crowded pins are drawn as one numbered circle until there is room for them. A red circle has a closed site in it.
  const crowd: Record<string, object> = { poi: { cluster: true, clusterRadius: 44, clusterMaxZoom: 11, clusterMinPoints: 3 }, bc_rec: { cluster: true, clusterRadius: 44, clusterMaxZoom: 11, clusterMinPoints: 3, clusterProperties: { shut: ['max', ['case', ['==', ['get', 'CLOSURE_IND'], 'Y'], 1, 0]] } }, sightings: { cluster: true, clusterRadius: 44, clusterMaxZoom: 12, clusterMinPoints: 3 }, climbing: { cluster: true, clusterRadius: 44, clusterMaxZoom: 12, clusterMinPoints: 3 }, rivers: { cluster: true, clusterRadius: 36, clusterMaxZoom: 8, clusterMinPoints: 4 }, paddle: { cluster: true, clusterRadius: 44, clusterMaxZoom: 11, clusterMinPoints: 3 } };
  const gj = (id: string, attribution?: string) => [id, { type: 'geojson', data: FC(), ...crowd[id], ...(attribution ? { attribution } : {}) }];
  return {
    version: 8, glyphs: 'glyph://{fontstack}/{range}', layers,
    sources: {
      base: { type: 'vector', tiles: ['off://base/{z}/{x}/{y}'], maxzoom: 14, attribution: '<a href="https://openfreemap.org">OpenFreeMap</a> <a href="https://www.openmaptiles.org/">© OpenMapTiles</a> Data from <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' },
      dem: { type: 'raster-dem', tiles: ['off://dem/{z}/{x}/{y}'], encoding: 'terrarium', tileSize: 256, maxzoom: 12, attribution: '<a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md">Terrain: Mapzen, NRCan, USGS</a>' },
      slope: { type: 'raster', tiles: ['slope://dem/{z}/{x}/{y}'], tileSize: 256, minzoom: 9, maxzoom: 12 },
      contours: { type: 'vector', maxzoom: 15, tiles: [dem.contourProtocolUrl({ thresholds: { 10: [100, 500], 12: [40, 200], 13: [20, 100] }, contourLayer: 'contours', elevationKey: 'ele', levelKey: 'level' })], minzoom: 10 },
      topo: { type: 'raster', tiles: ['off://topo/{z}/{x}/{y}'], tileSize: 512, minzoom: 4, maxzoom: 15, attribution: 'Toporama: © Natural Resources Canada' },
      sat: { type: 'raster', tiles: ['off://sat/{z}/{x}/{y}'], tileSize: 256, maxzoom: 15, attribution: '<a href="https://s2maps.eu">Sentinel-2 cloudless</a> by EOX (modified Copernicus Sentinel data 2020), non-commercial use' },
      ...Object.fromEntries([...OVERLAYS.map((o) => (o.tiles ? [o.id, { type: 'vector', tiles: [`off://${o.tiles}/{z}/{x}/{y}`], minzoom: LAND_Z0, maxzoom: LAND_Z1, bounds: LAND_BOUNDS[o.tiles!], attribution: o.credit }] : gj(o.id, o.credit))), ...['poi', 'poi-minor', 'saved', 'route', 'rec', 'me', 'hover', 'regions', 'measure', 'wind'].map((s) => gj(s))]),
    } as any,
  };
}

export type Theme = 'day' | 'night' | 'sun';
type Paints = Record<string, Record<string, unknown>>;
const width = (id: string, k: number) => ({ 'line-width': zw(11, .8 * k, 16, (id === 'path' ? 2.600 : 3.500) * k) });
const LOOKS: Record<Exclude<Theme, 'day'>, Paints> = {
  night: {
    bg: { 'background-color': '#17201c' }, wood: { 'fill-color': '#1d3026' }, grass: { 'fill-color': '#1f2c24' }, rock: { 'fill-color': '#2a2f30' }, ice: { 'fill-color': '#2c3f49' }, urban: { 'fill-color': '#2a302e' }, water: { 'fill-color': '#16384a' }, river: { 'line-color': '#2f6f8f' }, building: { 'fill-color': '#3b4540' },
    topo: { 'raster-brightness-max': .5 }, sat: { 'raster-brightness-max': .85 }, hillshade: { 'hillshade-exaggeration': .4, 'hillshade-shadow-color': '#000000', 'hillshade-highlight-color': '#60776b', 'hillshade-accent-color': '#0a100d' }, contour: { 'line-color': '#c0905f', 'line-opacity': .4 },
    park: { 'line-color': '#6fae6a' }, rail: { 'line-color': '#7c8782' }, ferry: { 'line-color': '#5fa6cf' }, path: { 'line-color': '#8fe0c0' }, official: { 'line-color': ['match', ['get', 'u'], WINTER, '#8cc4f5', '#b5e04a'] }, track: { 'line-color': '#e0a06a' }, 'road-case': { 'line-color': ['case', ['==', ['get', 'surface'], 'unpaved'], '#d08a50', '#0c1310'] }, 'road-dirt': { 'line-color': '#6b4a2e' },
    road: { 'line-color': ['match', ['get', 'class'], ['motorway', 'trunk'], '#c98238', 'primary', '#b8974a', ['secondary', 'tertiary'], '#a39c74', '#8a958f'] }, lift: { 'line-color': '#b9c4be' }, border: { 'line-color': '#b79bc4' }, 'saved-line': { 'line-color': ['match', ['get', 'kind'], 'track', '#6ea6ff', '#c792f0'] }, rec: { 'line-color': '#6ea6ff' }, 'region-edge': { 'line-color': '#6fcbb0' },
  },
  sun: {
    bg: { 'background-color': '#ffffff' }, wood: { 'fill-color': '#d9ecca', 'fill-opacity': .8 }, urban: { 'fill-color': '#ece8e0' }, water: { 'fill-color': '#7cc0e4' }, river: { 'line-color': '#1f7fb0' }, hillshade: { 'hillshade-exaggeration': .25 }, contour: { 'line-color': '#7a4210', 'line-opacity': .7 },
    path: { 'line-color': '#003d2a', ...width('path', 1.500) }, official: { 'line-color': ['match', ['get', 'u'], WINTER, '#0b4a8a', '#335400'], ...width('path', 1.500) }, track: { 'line-color': '#6b2c00', ...width('track', 1.400) }, 'road-case': { 'line-color': ['case', ['==', ['get', 'surface'], 'unpaved'], '#6b2c00', '#3a413d'] },
  },
};
const plain = new Map<string, any>();
/** Recolours the map. Anything a look doesn't mention goes back to its daytime colour. */
export function applyTheme(m: ml.Map, t: Theme) {
  if (!ready) return;
  if (!plain.size) for (const l of style().layers) plain.set(l.id, l); const look = t === 'day' ? {} : LOOKS[t], text = t === 'night' ? { 'text-color': '#eaf2ed', 'text-halo-color': 'rgba(12,20,16,.92)' } : t === 'sun' ? { 'text-color': '#000000', 'text-halo-color': '#ffffff' } : {};
  for (const [id, l] of plain) {
    if (!m.getLayer(id)) continue; const words = l.type === 'symbol' && l.paint?.['text-halo-width'], all = { ...LOOKS.night[id], ...LOOKS.sun[id], ...(words && { 'text-color': 1, 'text-halo-color': 1 }) }, want: Record<string, unknown> = { ...(words && text), ...(look as Paints)[id] };
    for (const p of Object.keys(all)) m.setPaintProperty(id, p as any, p in want ? want[p] : l.paint?.[p]);
  }
}

const LAND = ['wood', 'grass', 'rock', 'ice', 'urban', 'water', 'building'];
export interface Layers { base: 'map' | 'topo' | 'sat'; hillshade: boolean; contours: boolean; slope: boolean; terrain: boolean; poi: boolean; overlays: string[] }
export const DEFAULT_LAYERS: Layers = { base: 'map', hillshade: true, contours: true, slope: false, terrain: false, poi: true, overlays: ['official', 'bc_land', 'ab_area', 'bc_grazing', 'bc_noshoot', 'bc_noshoot_pins', 'bc_fsr', 'bc_rec', 'bc_fsr_safety', 'bc_fires', 'bc_evac'] };
const rank = (o: { geom: string; tiles?: string }) => (o.geom === 'line' ? 0 : o.tiles ? 2 : 1);
/** Lines that open trail details. */
export const TRAILS = ['path', 'track', 'road-dirt', 'road'];
export const CLICKABLE = ['saved-point', 'poi', 'poi-minor', ...OVERLAYS.filter((o) => o.geom === 'point').map((o) => o.id), 'saved-line', ...OVERLAYS.filter((o) => o.geom !== 'point').sort((a, b) => rank(a) - rank(b)).map((o) => o.id), 'bc_land-crown'];

/** The map refuses changes until its style is in, so earlier ones wait: main.ts applies the current state once it is. */
let ready = false;
export function createMap(container: HTMLElement, view: { center: [number, number]; zoom: number }) {
  const map = new ml.Map({ container, style: style(), ...view, maxPitch: 75, attributionControl: false, maxZoom: 18, minZoom: 3 });
  map.once('style.load', () => { ready = true; });
  map.addControl(new ml.AttributionControl({ compact: true }), 'bottom-right');
  map.once('load', () => { const c = container.querySelector('.maplibregl-ctrl-attrib'); c?.classList.remove('maplibregl-compact-show'); c?.removeAttribute('open'); }); // credits stay one tap away instead of covering the map
  map.addControl(new ml.ScaleControl({ maxWidth: 110 }), 'bottom-right');
  map.addControl(new ml.NavigationControl({ visualizePitch: true }), 'top-right');
  for (const [k, p] of Object.entries(POI_KINDS)) map.addImage(`poi-${k}`, icon(p.icon, p.color), { pixelRatio: 1 });
  for (const o of OVERLAYS) if (o.icon) map.addImage(o.id, icon(o.icon, o.color));
  for (const [k, p] of Object.entries(REC_ICONS)) map.addImage(`rec-${k}`, icon(p.icon, p.color));
  for (const [k, n] of [['up', 'up'], ['down', 'down'], ['flat', 'flat'], ['none', 'drop']]) map.addImage(`river-${k}`, icon(n, k === 'none' ? '#5b6b78' : '#0b63a5'));
  for (const [k, p] of Object.entries(PADDLE_KINDS)) map.addImage(`paddle-${k}`, icon(p.icon, p.color));
  for (const [k, p] of Object.entries(SORTS)) map.addImage(`sight-${k}`, icon(p.icon, p.color));
  map.addImage('closed', icon('hazard', '#b91c1c')); map.addImage('waypoint', icon('pin', '#6b2f8f', true)); map.addImage('report', icon('note', '#b45309', true)); for (const [k, p] of Object.entries(WP_TYPES)) map.addImage(`wp-${k}`, icon(p.icon, p.color, true));
  return map;
}
export const setData = (m: ml.Map, id: string, f: GeoJSON.Feature[]) => (m.getSource(id) as ml.GeoJSONSource | undefined)?.setData(FC(f));
export function applyLayers(m: ml.Map, l: Layers) {
  if (!ready) return;
  const vis = (id: string, on: boolean) => { if (m.getLayer(id)) m.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none'); };
  vis('topo', l.base === 'topo'); vis('sat', l.base === 'sat'); for (const id of LAND) vis(id, l.base === 'map');
  vis('hillshade', l.hillshade && l.base !== 'sat'); vis('slope', l.slope); for (const id of ['poi', 'poi-minor', 'poi-group', 'poi-count']) vis(id, l.poi); for (const id of crowds) for (const x of ['group', 'count']) vis(`${id}-${x}`, l.overlays.includes(id));
  for (const id of ['contour', 'contour-label']) vis(id, l.contours && l.base !== 'topo');
  for (const o of OVERLAYS) { vis(o.id, l.overlays.includes(o.id)); vis(`${o.id}-edge`, l.overlays.includes(o.id)); vis(`${o.id}-name`, l.overlays.includes(o.id)); }
  vis('bc_land-crown', l.overlays.includes('bc_land'));
  m.setTerrain(l.terrain ? { source: 'dem', exaggeration: 1.200 } : null);
}
export function accuracyRing([lon, lat]: number[], r: number): GeoJSON.Feature {
  const k = 111320, pts = Array.from({ length: 33 }, (_, i) => { const a = (i / 32) * 2 * Math.PI; return [lon + (Math.cos(a) * r) / (k * Math.cos((lat * Math.PI) / 180)), lat + (Math.sin(a) * r) / k]; });
  return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [pts] } };
}
/** Saved copies of a layer from every downloaded area. */
export async function savedOverlay(id: string): Promise<GeoJSON.Feature[]> {
  const d = await db(), all = await Promise.all((await d.getAllKeys('regions')).map((r) => d.get('overlays', `${r}/${id}`)));
  const seen = new Set<string>(); // neighbouring areas both hold features that cross their border
  return all.flatMap((f) => f?.features ?? []).filter((f) => { const k = JSON.stringify((f.geometry as any).coordinates).slice(0, 120) + JSON.stringify(f.properties).slice(0, 120); return !seen.has(k) && !!seen.add(k); });
}
export { ml, lat2y };
