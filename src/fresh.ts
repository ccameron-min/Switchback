/*
 * Freshwater fishing. What may be copied into the app, and where from:
 * - BC salmon: the federal fisheries pages, one per region. Read here when online, and by scripts/fresh.mjs for the copy that ships.
 * - National parks: Parks Canada's own pages, typed in by hand below. The regulations alone are not enough: superintendents close waters by order.
 * - Alberta: only which waters have their own rules and the guide page they are on (scripts/fish-ab.py).
 * Trout and other fish in both provinces are set by orders printed only in guides that may not be copied without permission.
 */
import type { FreshRegion, FreshRow } from './salt';
import { inSeason } from './seasons';

/** The fisheries page for a region: the Cariboo has two, the Omineca and Peace share one. */
export const freshKey = (region?: string, mu?: string) => { const r = region?.replace(/\D/g, ''); if (!r || r > '8') return; if (r !== '5') return r; const n = +(mu?.split('-')[1] ?? 0); return n ? (n >= 6 && n <= 11 ? '5b' : '5a') : undefined; };

const MON = 'janfebmaraprmayjunjulaugsepoctnovdec', dayOf = (m: string, d: string) => (MON.indexOf(m.slice(0, 3).toLowerCase()) / 3 + 1) * 100 + +d;
/** Days a row covers as month * 100 + day. Open-ended rows run to the end of the licence year, March 31. Undefined when no dates are set. */
export function freshDates(d: string): [number, number] | undefined {
  const m = /^([A-Z][a-z]+) (\d+) (?:to ([A-Z][a-z]+) (\d+)|until further notice)$/.exec(d); if (!m) return;
  return [dayOf(m[1], m[2]), m[3] ? dayOf(m[3], m[4]) : 331];
}
export type FreshKind = 'keep' | 'release' | 'closed' | 'rule';
/** What a limit means, going only by the words the department uses. */
export const freshKind = (l: string): FreshKind => (/^(no fishin[gf]|finfish closure|0 per day)/i.test(l) ? 'closed' : /non-?retention|no retention|catch and release/i.test(l) ? 'release' : /\d+ (?:[a-z-]+ )*per day/i.test(l) ? 'keep' : 'rule');
export interface FreshWater { h?: string; w: string; keep: FreshRow[]; release: FreshRow[]; closed: FreshRow[]; rule: FreshRow[]; /** no dates set yet, or wording the app doesn't know */ unsure: FreshRow[] }
/** The rows in force on a day, by water. A closure for the same stretch and fish beats a limit. */
export function freshToday(r: FreshRegion, now = new Date()): FreshWater[] {
  const by = new Map<string, FreshWater>(), md = (now.getMonth() + 1) * 100 + now.getDate();
  for (const x of r.rows) {
    const d = freshDates(x.d), k = `${x.h ?? ''}|${x.w}`; if (d && !inSeason(d, md)) continue;
    let o = by.get(k); if (!o) by.set(k, (o = { h: x.h, w: x.w, keep: [], release: [], closed: [], rule: [], unsure: [] })); o[d && !/^to be determined/i.test(x.l) ? freshKind(x.l) : 'unsure'].push(x);
  }
  for (const o of by.values()) o.keep = o.keep.filter((x) => !o.closed.some((c) => c.a === x.a && (/^all$/i.test(c.s) ? /salmon$|^no fishing$|closure|^0 per day/i.test(c.l.replace(/\.$/, '')) : c.s === x.s)));
  return [...by.values()];
}

// ---------- national parks ----------
export interface ParkRules { name: string; url: string; /** title of the page these come from */ page?: string; updated?: string; until?: string; shut?: string; rows?: { w: string; d: [number, number][] }[]; closed?: string; limits?: string[]; notes?: string[] }
const PC = 'https://parks.canada.ca/pn-np/', EDGE = '2027-03-31', BOTH = 'All lakes, rivers and streams in Yoho and Kootenay are closed to fishing and watercraft until March 31, 2027, to slow the spread of whirling disease and other invasive species.';
const OLD = 'Fishing is banned in all streams, but not lakes. The park\'s page still shows lake dates from past years, so ask the park before you fish.', OTHER = 'https://laws-lois.justice.gc.ca/eng/regulations/C.R.C.,_c._1120/';
export const PARKS_CHECKED = '2026-12-20';
/** Read from each park's page on that day. Update every April, when the new season's rules come out. */
export const PARKS: Record<string, ParkRules> = {
  BANF: { name: 'Banff', url: `${PC}ab/banff/activ/peche-fishing`, page: 'Fishing / Angling, Banff National Park', updated: '2026-07-30', until: EDGE,
    rows: [{ w: 'Bow River from Hector Lake to the east park boundary, with its backwaters and oxbows. No ice fishing', d: [[101, 1231]] }, { w: 'Lake Minnewanka, Two Jack Lake, Ghost Lakes, Vermilion Lakes, and the inflow streams and beaver ponds beside them', d: [[516, 907]] }, { w: 'Tributaries of the Bow River, except the Cascade River', d: [[701, 831]] }, { w: 'Cascade River and its tributaries above Lake Minnewanka', d: [[701, 1101]] }, { w: 'Owen Creek', d: [[701, 815]] }, { w: 'All other waters that are not closed', d: [[701, 1101]] }],
    limits: ['Lake trout from Lake Minnewanka: 2', 'Everything else, everywhere: 0. Release it where you caught it'],
    closed: 'Agnes, Elk, Hidden, Johnson, Margaret, Marvel, Mystic, Rainbow and Sawback lakes, the two Fish Lakes near campsite Mo18, Cave and Basin marsh, Babel, Cuthead, Helen, Outlet, Sawback and Skoki creeks, the Bow River from Bow Lake to Hector Lake, the Spray River above Spray Lakes reservoir, the upper Castleguard River, the streams flowing out of Luellen, Marvel, Mystic and Johnson lakes, and the Clearwater and Siffleur river systems except Isabella Lake' },
  JASP: { name: 'Jasper', url: `${PC}ab/jasper/activ/experience/ete-summer/peche-fishing`, page: 'Fishing, Jasper National Park', updated: '2026-12-18', until: EDGE,
    rows: [{ w: 'Sunwapta River, and the Athabasca River upstream of Athabasca Falls', d: [[101, 1231]] }, { w: 'Athabasca River from Athabasca Falls to 12 Mile Bridge, and the Fiddle, Maligne (below Maligne Canyon), Miette, Rocky, Snake Indian and Snaring rivers', d: [[401, 907], [1031, 331]] }, { w: 'Athabasca River from 12 Mile Bridge to the east park boundary, with side channels, Pocahontas Ponds and connected wetlands', d: [[530, 907], [1031, 331]] }, { w: 'Maligne River from 420 m below the Maligne Lake outlet bridge to Medicine Lake. Fly fishing only', d: [[801, 1001]] }, { w: 'All other rivers and streams that are not closed', d: [[701, 907]] }, { w: 'Annette, Beaver, Dragon, Long, Lorraine, Moab, Mona, No Name (Hwy 93 south, km 48) and Pyramid lakes, and lakes Three, Four and Five in the Valley of the Five', d: [[516, 907]] }, { w: 'Maligne, Talbot and Edna lakes', d: [[516, 930]] }, { w: 'Medicine Lake. Fly fishing only', d: [[701, 1101]] }, { w: 'All other lakes that are not closed', d: [[701, 1101]] }],
    limits: ['Rainbow, brook, lake and cutthroat trout, northern pike, lake and mountain whitefish: 2 in total', 'Whitefish from Lac Beauvert: 0', 'All other fish: 0'],
    closed: 'Jacques, Osprey and Mile 9 lakes, the Jacques Lake outlet stream down to the Rocky River, the Maligne Lake outlet, all streams flowing into Amethyst Lake, the lake\'s southeast outlet and the first 400 m of the Astoria River, the Moab Lake outlet down to the Whirlpool River, and the Beaver Lake outlet down to Maligne Lake Road' },
  WATE: { name: 'Waterton Lakes', url: `${PC}ab/waterton/activ/experiences/peche-fishing`, page: 'Fishing regulations, Waterton Lakes National Park', updated: '2026-08-10', until: EDGE,
    rows: [{ w: 'Upper and Middle Waterton lakes, Akamina, Cameron and Crandell lakes, and Cameron Creek', d: [[516, 907]] }, { w: 'All other lakes that are not closed', d: [[701, 1031]] }],
    limits: ['Grayling, rainbow, brown, brook and lake trout, northern pike, mountain and lake whitefish: 2 in total', 'Cutthroat trout from Akamina, Alderson, Bertha, Cameron, Carthew, Crypt, Lineham and Lone lakes and Cameron Creek: 2. From anywhere else: 0', 'Bull trout and all other fish: 0'],
    closed: 'all other streams and rivers, including the Belly River, Blakiston, Bauerman, Dungarvan and Sofa creeks, and Maskinonge Lake and its inlet', notes: ['Barbless hooks only. All fishing gear needs a self-certification permit.'] },
  YOHO: { name: 'Yoho', url: `${PC}bc/yoho/activ/peche-fishing`, page: 'Fishing / Angling, Yoho National Park', updated: '2026-03-10', until: EDGE, shut: BOTH },
  KOOT: { name: 'Kootenay', url: `${PC}bc/kootenay/activ/peche-fishing`, page: 'Fishing / Angling, Kootenay National Park', updated: '2026-03-10', until: EDGE, shut: BOTH },
  REVE: { name: 'Mount Revelstoke', url: `${PC}bc/revelstoke/activ/peche-fishing`, page: 'Fishing, Mount Revelstoke National Park', shut: OLD }, GLAC: { name: 'Glacier', url: `${PC}bc/glacier/activ/peche-fishing`, page: 'Fishing, Glacier National Park', shut: OLD },
  ELKI: { name: 'Elk Island', url: OTHER }, WOOD: { name: 'Wood Buffalo', url: OTHER }, PRIM: { name: 'Pacific Rim', url: OTHER }, GULF: { name: 'Gulf Islands', url: OTHER }, GWAA: { name: 'Gwaii Haanas', url: OTHER },
};

// ---------- Alberta ----------
export interface AbWater { n: string; z: string; /** page of the guide */ p: number; /** longitude, latitude pairs in fiftieths of a degree */ a?: number[] }
export interface AbFish { guide: string; until: string; waters: AbWater[] }
/** Waters with their own rules within `km`, nearest first. Shapes are coarse, so distances are too. */
export function watersNear(f: AbFish, at: [number, number], km = 15): { w: AbWater; km: number }[] {
  const kx = 111.3 * Math.cos((at[1] * Math.PI) / 180), out: { w: AbWater; km: number }[] = [];
  for (const w of f.waters) { let best = Infinity; for (let i = 0; i < (w.a?.length ?? 0); i += 2) best = Math.min(best, Math.hypot((w.a![i] / 50 - at[0]) * kx, (w.a![i + 1] / 50 - at[1]) * 111.2)); if (best <= km) out.push({ w, km: best }); }
  return out.sort((a, b) => a.km - b.km || a.w.n.localeCompare(b.w.n));
}
