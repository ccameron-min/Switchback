import { decodeLine, dist, project } from './geo.ts';
import type { Tide } from './tides';

/**
 * Beach sections that the tide cuts off. Heights are only used where somebody has published one, with the tide table it
 * was quoted against: a height means nothing without its table. Sections with no published height are still flagged.
 * Lines come from OpenStreetMap. Juan de Fuca cut-offs are placed from BC Parks' kilometre figures.
 * OpenStreetMap puts the name Tripod Beach on Cape Sutil's beach. The cliffs are at the foot of the long stairs, 1.5 km further east.
 */
export interface TidalSection {
  id: string; name: string; trail: string; /** metres above chart datum */ limit?: number; /** the station whose table the height refers to */ station?: { id: string; name: string };
  source: string; url: string; official: boolean; note?: string;
  /** how close, in metres, a route has to run. Tight where an inland trail runs alongside. */ near: number; line: string;
}
const TOFINO = { id: '5cebf1e23d0f4a073c4bc07c', name: 'Tofino' }, RENFREW = { id: '5cebf1e23d0f4a073c4bc060', name: 'Port Renfrew' }, SCOTT = { id: '5cebf1e23d0f4a073c4bc0a1', name: 'Cape Scott' };
const WCT = { trail: 'West Coast Trail', station: TOFINO, source: 'Parks Canada trail map, 2023', url: 'https://parks.canada.ca/pn-np/bc/pacificrim/activ/sco-wct', official: true, near: 20 };
const JDF = { trail: 'Juan de Fuca Marine Trail', station: RENFREW, source: 'BC Parks trail brochure', url: 'https://nrs.objectstore.gov.bc.ca/kuwyyf/juan_de_fuca_brochure_acb8364968.pdf', official: true, near: 60, note: 'Orange balls in the trees mark the exits from the beach. The position shown is approximate.' };
const NCT = { trail: 'North Coast Trail', near: 60 }, BCP = { source: 'BC Parks', url: 'https://bcparks.ca/cape-scott-park/hiking/', official: true };
const INLAND = 'There is an inland trail if the tide is too high.';
export const TIDAL: TidalSection[] = [
  { ...WCT, id: 'pachena', name: 'Pachena Beach', limit: 2.4, note: INLAND, line: 'xsszVy|xhHlDrA@jByC~DcBdBK\\L`@jAn@dBrDg@vGw@b@m@J' },
  { ...WCT, id: 'darling', name: 'Darling River to Tsocowis Creek beach', limit: 2.7, note: INLAND, line: 'bzfzVuljhHuAj@}CTiCGwCNeHv@kD?aFf@uHZsN`BeMpCgGtCiCj@sJUcBHkH|AsLr@sFYuGBgDb@iEdAqDb@mGTsF|@uIbCuBUIc@' },
  { ...WCT, id: 'klanawa', name: 'Trestle Creek to Klanawa River beach', limit: 2.7, line: 'd{yyV{qghH}@`@y@DSVy@X]n@]H_Az@y@nAiBf@oYlDwE|@kAf@aANUR}Ex@mBEkEViEh@aC?oFE}H[}Ce@gAEwOt@{BX}GLiDV}Cd@}A@mCg@{CCwLPuE^yLf@yCVsDt@' },
  { ...WCT, id: 'tsusiat', name: 'Tsusiat Point', limit: 2.1, note: INLAND, line: '|ukyVegchHi@jBXfAqALa@CqDqB' },
  { ...WCT, id: 'owen', name: 'Beach route to Thrasher Cove', limit: 2.4, note: 'Parks Canada calls this a difficult route with surge channels and many boulders. There is an inland trail.', line: 'bq_wVqhigHQtAp@RAZs@XmQpAqD|AuAlB}A`@yCFeB`@sE?sAL}Dz@eAb@eCDUJEl@[VwCr@uCf@eACi@YWx@cAb@a@A_Et@uAHsBCsARYEc@q@cAW_@`Ag@R{I`BqECiGx@_B]}AVWZkBRuBCmCz@cA`AEZo@Hc@CsEw@k@s@NWIWs@KaAeAg@QwDa@G_AgC_B{@UoAAy@Q}@g@Wk@mCoAcAG]}@mA{AmAeAFi@QYsGeByB?gAoAQk@i@W{@GeBm@yCe@sDI_CqA[w@_Ai@{CcAuBeCmBQeAk@mAKgAg@oASeC_AgDk@yBoAgAa@o@IaCoAgEi@_Bc@aDaE}Aw@qASeBeAHqAWy@kAq@oCeCD{@VUGy@iA_C' },
  { ...WCT, id: 'owenpt', name: 'Owen Point', limit: 1.8, note: 'The lowest limit on this beach route, so plan the rest around it.', line: 'b_{vVy_hgHo@Hc@CsEw@k@s@NWIWs@KaAeAg@Q' },
  { ...JDF, id: 'bear', name: 'Bear Beach cut-off, km 8.7', limit: 3, line: 'fbztVeavfH|@UfA?fIsA`Km@' },
  { ...JDF, id: 'chine', name: 'Chin Beach east cut-off, km 20.6', limit: 2.75, line: 'pijuV{~yfHdBAn@Q|BL~ATp@Xh@ATVv@{@lDmA' },
  { ...JDF, id: 'chinw', name: 'Chin Beach west cut-off, km 21.3', limit: 2.75, line: 'fwkuV_lzfH`DqB~EaAtCGDg@Z[pBm@' },
  { ...JDF, id: 'sombe', name: 'Sombrio Beach east cut-off, km 28', limit: 3, line: 'frsuVwl~fHjAu@`EaBf@u@z@yDGqA' },
  { ...JDF, id: 'sombm', name: 'Sombrio Beach main cut-off, km 29.6', limit: 2.6, line: 'veuuVwb`gH|@k@~Aa@lE]zDoBnCy@' },
  { ...JDF, id: 'sombw', name: 'Sombrio Beach west cut-off, km 30.2', limit: 3, line: 'hbvuVcn`gHlIy@dGsAdBGlCH' },
  { ...NCT, id: 'tripod', name: 'Tripod Beach cliffs', limit: 2.3, station: SCOTT, source: 'hiker guides, which give 2.3 to 2.5 m', url: 'https://offtracktravel.ca/north-coast-trail-breakdown-campgrounds-itineraries', official: false,
    note: 'There is no inland trail. BC Parks says not to wade past at high tide because you could be swept out to sea, but gives no height.', line: 'tlnlWclmuHU\\cDMuAc@cPOsDuAaAh@' },
  { ...NCT, id: 'skinner', name: 'Skinner Creek beach', limit: 2.8, station: SCOTT, source: 'a hiker guide', url: 'https://happiestoutdoors.ca/north-coast-trail-itinerary/', official: false,
    note: 'BC Parks says this beach can be very dangerous and virtually impassable at high tide, but gives no height. A rough inland trail bypasses it.', line: 'vhdlWisluHwAb@eBKMs@oK}A_d@iOiGwA' },
  { ...NCT, ...BCP, id: 'sutil', name: 'Beaches between Cape Sutil and Irony Creek', note: 'Look for floats and buoys marking the inland routes when the water is high.', line: 'h{~lWqkiuHE]qAcAwAH\\a@Kg@_Bk@aBaBaBuCgBk@gBiAeC}BM{@No@j@g@_@uB{AkAe@uBSyBLsAhBuBd@gCx@eAdBu@U_@E{@VW~BQLyAxBsBEU[Qc@CyFNsEi@}Cs@_B{@aCiC}BcF}D}E_@oBsBmCY}@g@MyCFiCa@oCuAqAHgAQkBp@gCV_CCmBcA_EGwB[aBc@[q@w@YiCGi@Wq@u@Bk@v@Wm@mA]Cs@g@?a@gCgA_AcAe@eAyAEu@eAwCsBGUn@}@Ie@`@mABs@[{@u@c@e@EaAJQVm@PyAu@aBReAQoB}@He@{@{@_A]Aw@cBuAMi@FeAVg@oA[k@\\gDv@?d@cAxAmAXeDt@oEPkDAoCWaD{@gBu@yFwC{ASiFCgFWoAt@_BJw@CsBg@uA?gAQaDZoAE}@n@i@UqDbA}@@iAT]MUuAo@KWJgDe@c@]I_Bs@i@iADmCc@yAN_Be@a@_@wCO[WE]i@UyE?kN`@uBE_APyHTiAZ_A?mCZaAM_GIsA_@qBgAo@}AgAGi@UoDIq@s@k@GiCcAeEdA{A@sCi@cJl@qCpAsB~B' },
  { ...NCT, ...BCP, id: 'laura', name: 'Beaches between the Stranby River and Laura Creek', note: 'The beach gets narrow and steep at high tide.', line: 'jxumWqqbuHsK_HcFaBsCDqAWkDyAaBQ}DiAeR}O}Ae@eBE}Ck@iFiDcCmDgE{DqBsC]GaEwGuBuA{B}@wGmEiCqCgFuBoC{As@_Am@MeBaAU]cEiCyCsEoNqMkCkB_CyBu@aBMuA|@_CUOVs@~@c@VkAKi@Xo@g@{C_BuCDc@yGsAiACqBRkG_@gBJaH_@eEJaGl@oHWiLeBkGLuOOaBSkBT{Kg@yD@aA\\kDVoAl@eHLyAPyExAuCHaD_@oD{@mBmAsFkBuAcBsEyBo@w@_GwBmBYs@]BQ_CS_Ac@Ig@v@i@K{@d@eAUkBw@a@Yq@L[oA{@eAkCp@cDh@g@LiAImAy@g@q@MyBKwDy@eD@aEk@uGz@iCOoE`CwA`@uDHgFWgDdAuA`E{@RmBbBaBZ_EKgAYyAKALs@RWEEWd@{@UYkJu@We@iAs@q@C_A^}@CyAYkA^cEaAqAEmClAsCHwBa@mBq@cCGgEf@yAEkCWuB}@c@BcC|Am@Bs@VyDjCCxC{@n@m@jCwAhAs@N]~@m@Ru@n@hB~Ee@lERh@c@`AqAb@SX}B_@{BXKxAk@pA\\\\e@Vg@BmAfBq@V@nA}Ap@kBJk@a@c@DoBQo@Sm@Fu@_@o@K' },
];

/** The times between highs and lows are estimated, usually to within 0.2 m, so every limit is lowered by that much. */
export const MARGIN = .2;
export interface Crossing { s: TidalSection; /** positions in the route's coords */ from: number; to: number; length: number }
const lines = new Map<string, number[][]>();
const lineOf = (s: TidalSection) => { let l = lines.get(s.id); if (!l) lines.set(s.id, l = decodeLine(s.line)); return l; };

/** Every time the route goes along a section, in route order. Brushing past where a beach and an inland trail meet doesn't count. */
export function tidalCrossings(coords: number[][]): Crossing[] {
  const out: Crossing[] = [];
  for (const s of TIDAL) {
    const line = lineOf(s), xs = line.map((p) => p[0]), ys = line.map((p) => p[1]), pad = .002, box = [Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) + pad, Math.max(...ys) + pad];
    let total = 0; for (let i = 1; i < line.length; i++) total += dist(line[i - 1], line[i]);
    const close = (p: number[]) => { for (let i = 1; i < line.length; i++) if (project(p, line[i - 1], line[i]).d <= s.near) return true; return false; }, need = Math.min(100, total / 2);
    let run: { from: number; to: number; length: number; gap: number } | null = null;
    const end = () => { if (run && run.length >= need) out.push({ s, from: run.from, to: run.to, length: run.length }); run = null; };
    for (let i = 1; i < coords.length; i++) {
      const a = coords[i - 1], b = coords[i]; if (Math.max(a[0], b[0]) < box[0] || Math.min(a[0], b[0]) > box[2] || Math.max(a[1], b[1]) < box[1] || Math.min(a[1], b[1]) > box[3]) { if (run) end(); continue; }
      const d = dist(a, b), n = Math.max(1, Math.ceil(d / 15));
      for (let k = 0; k < n; k++) {
        const f = (k + .5) / n, on = close([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
        if (on) { run ??= { from: i - 1, to: i, length: 0, gap: 0 }; run.to = i; run.length += d / n; run.gap = 0; } else if (run && (run.gap += d / n) > 200) end();
      }
    }
    end();
  }
  return out.sort((a, b) => a.from - b.from || a.to - b.to);
}

/** The sections walked between two positions, such as one day. Leaves out a few steps of a section that ends at camp. */
export const crossingsOn = (coords: number[][], from: number, to: number) => tidalCrossings(coords).filter((c) => {
  const a = Math.max(c.from, from), b = Math.min(c.to, to); let d = 0; for (let i = a + 1; i <= b; i++) d += dist(coords[i - 1], coords[i]); return d > 0 && d >= Math.min(150, c.length / 2);
});

/** Times when the water is below a limit. Uses the usual smooth curve between each high and low. Ends are rounded inwards to 5 minutes. */
export function lowWindows(tides: Tide[], limit: number, from: number, to: number): [number, number][] {
  const STEP = 3e5, out: [number, number][] = [], level = (t: number) => { const i = tides.findIndex((x) => x.t >= t); if (i < 0 || (i === 0 && tides[0].t !== t)) return Infinity; if (tides[i].t === t) return tides[i].h; const a = tides[i - 1], b = tides[i]; return (a.h + b.h) / 2 + ((a.h - b.h) / 2) * Math.cos((Math.PI * (t - a.t)) / (b.t - a.t)); };
  let start = NaN, last = NaN;
  for (let t = Math.ceil(from / STEP) * STEP; t <= to; t += STEP) { if (level(t) <= limit) { if (Number.isNaN(start)) start = t; last = t; } else if (!Number.isNaN(start)) { out.push([start, last]); start = NaN; } }
  if (!Number.isNaN(start)) out.push([start, last]); return out.filter(([a, b]) => b > a);
}

/** Sunrise and sunset for a date at a place west of Greenwich, good to a few minutes. Null where the sun doesn't rise or set. */
export function daylight(day: string, [lon, lat]: number[]): [number, number] | null {
  const R = Math.PI / 180, noon = Date.parse(`${day}T12:00Z`) - (lon / 15) * 36e5, n = noon / 864e5 + 2440587.5 - 2451545;
  const g = (357.529 + .98560028 * n) * R, q = 280.459 + .98564736 * n, l = (q + 1.915 * Math.sin(g) + .02 * Math.sin(2 * g)) * R, e = 23.439 * R;
  const dec = Math.asin(Math.sin(e) * Math.sin(l)), ra = Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l)) / R, eot = (((q - ra + 180) % 360 + 360) % 360) - 180;
  const c = (Math.sin(-.833 * R) - Math.sin(lat * R) * Math.sin(dec)) / (Math.cos(lat * R) * Math.cos(dec)); if (Math.abs(c) > 1) return null;
  const mid = noon - eot * 4 * 6e4, half = (Math.acos(c) / R) * 4 * 6e4; return [mid - half, mid + half];
}
/** Daylight times to cross: low enough water for as long as the crossing takes, in seconds. */
export function passTimes(tides: Tide[], limit: number, day: string, at: number[], cross: number): [number, number][] {
  const sun = daylight(day, at); return sun ? lowWindows(tides, limit - MARGIN, sun[0], sun[1]).filter(([a, b]) => b - a >= Math.max(cross * 1000, 9e5)) : [];
}
export const tidalText = (s: TidalSection) => `${s.name}: ${s.limit ? `only passable when the tide is below ${s.limit} m${s.official ? '' : ', according to hiker guides'}` : 'can be cut off or difficult at high tide. No limit is published'}`;
