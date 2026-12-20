import { countTiles, type BBox } from './geo';

/** Ready-made regions. OpenFreeMap allows 3,000 map tiles per download, so a bigger region gets a coarser map. Routing data is complete in all of them. */
export interface Major { id: string; name: string; prov: 'BC' | 'Alberta'; bbox: BBox; whole?: boolean }
const R = (id: string, name: string, prov: Major['prov'], ...bbox: BBox): Major => ({ id, name, prov, bbox });
export const MAJORS: Major[] = [
  R('van-island', 'Vancouver Island', 'BC', -128.6, 48.25, -123.25, 51), R('sea-to-sky', 'Sea to Sky and Sunshine Coast', 'BC', -125.2, 49.3, -122.2, 51), R('fraser', 'Vancouver and Fraser Valley', 'BC', -123.35, 48.95, -120.7, 49.75),
  R('okanagan', 'Thompson and Okanagan', 'BC', -121.3, 48.95, -118, 51.6), R('w-kootenay', 'West Kootenay and Boundary', 'BC', -119.2, 48.95, -116.4, 51.2), R('e-kootenay', 'East Kootenay and BC Rockies', 'BC', -117.4, 48.95, -114.2, 51.8),
  R('cariboo', 'Cariboo and Chilcotin', 'BC', -126.2, 50.9, -119.5, 53.4), R('central-coast', 'Central Coast', 'BC', -129.5, 50.9, -125.5, 53.4), R('haida-gwaii', 'North Coast and Haida Gwaii', 'BC', -133.3, 51.8, -127.8, 55.4),
  R('north-central', 'Prince George and Bulkley Valley', 'BC', -128.6, 53.2, -120.5, 56.2), R('peace', 'Peace and Northern Rockies', 'BC', -126, 54.8, -119.9, 60.05), R('northwest', 'Stikine and Atlin', 'BC', -138, 55, -125, 60.05),
  { ...R('bc', 'All of BC', 'BC', -139.1, 48.2, -114, 60.05), whole: true },
  R('s-rockies', 'Banff, Kananaskis and southern Rockies', 'Alberta', -116.8, 48.95, -113.7, 51.9), R('jasper', 'Jasper and Nordegg', 'Alberta', -120.05, 51.7, -115, 54.2), R('calgary', 'Calgary and southern Alberta', 'Alberta', -114.6, 48.95, -109.95, 51.8),
  R('edmonton', 'Edmonton and central Alberta', 'Alberta', -116, 51.7, -109.95, 54.5), R('n-alberta', 'Northern Alberta', 'Alberta', -120.05, 54.2, -109.95, 60.05),
  { ...R('ab', 'All of Alberta', 'Alberta', -120.05, 48.95, -109.95, 60.05), whole: true },
];
/** The coarsest terrain the route planner will use. Every region has to save at least this. */
export const DEM_MIN = 8;
const fits = (b: BBox, top: number, max: number) => { let z = top; while (z > 5 && countTiles(b, 0, z) > max) z--; return z; };
export const majorZoom = (m: Major) => ({ base: fits(m.bbox, 13, 2800), dem: fits(m.bbox, 12, m.whole ? 600 : 450) });
