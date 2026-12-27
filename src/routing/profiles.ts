import type { Tags } from './network';

export type Kind = 'foot' | 'bike' | 'motor' | 'snow' | 'horse' | 'paddle';
export interface Options { difficulty: 1 | 2 | 3; avoidFerries: boolean; avoidHighways: boolean }
/** speed: km/h on the flat. pen: how much worse than ideal (>=1); steers the choice without changing the time estimate. */
export interface Ride { speed: number; pen: number; /** km/h the other way, when that differs */ back?: number }
export interface Profile {
  id: string; name: string; group: string; kind: Kind; vmax: number;
  /** names for the three difficulty settings, or null when difficulty doesn't apply */
  levels: [string, string, string] | null;
  ride(t: Tags, o: Options): Ride | null;
}

const UNPAVED = /^(unpaved|gravel|fine_gravel|compacted|dirt|earth|ground|grass|sand|mud|rock|pebblestone|wood|snow|ice|woodchips|stone|shells)/;
const ROUGH = /^(dirt|earth|ground|grass|sand|mud|rock|stone|pebblestone)/;
const SMOOTH = ['excellent', 'good', 'intermediate', 'bad', 'very_bad', 'horrible', 'very_horrible', 'impassable'];
const SAC = ['hiking', 'mountain_hiking', 'demanding_mountain_hiking', 'alpine_hiking', 'demanding_alpine_hiking', 'difficult_alpine_hiking'];
const MAJOR = /^(motorway|trunk)/, ROAD = /^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|road)/;
const PATH = /^(path|footway|steps|bridleway|cycleway|pedestrian)$/;

export const isUnpaved = (t: Tags) => (t.surface ? UNPAVED.test(t.surface) : /^(track|path|bridleway)$/.test(t.highway ?? ''));
export const sacLevel = (t: Tags) => SAC.indexOf(t.sac_scale) + 1;
export const trackGrade = (t: Tags) => +(t.tracktype?.match(/grade(\d)/)?.[1] ?? 0);
const smooth = (t: Tags) => SMOOTH.indexOf(t.smoothness);

/** Most specific access tag wins, as OSM defines it. */
function access(t: Tags, keys: string[]): string {
  for (const k of keys) if (t[k]) return t[k];
  return t.access ?? '';
}
const NO = /^(no|private|agricultural|forestry|military|emergency|delivery)$/, OK = /^(yes|designated|permissive|official)$/;
const restricted = (a: string) => (/^(permit|customers|destination|discouraged)$/.test(a) ? 2.5 : 1);
const ferry = (o: Options, a: string): Ride | null => (NO.test(a) || o.avoidFerries ? null : { speed: 18, pen: 1.2 });

function foot(base: number, road = 1.3, vmax = 99) {
  return (t: Tags, o: Options): Ride | null => {
    const h = t.highway ?? '', a = access(t, ['foot']);
    if (t.route === 'ferry') return ferry(o, a) && { speed: Math.min(18, vmax), pen: 1.2 };
    if (!h || NO.test(a) || /^(motorway|via_ferrata)/.test(h)) return null;
    const sac = sacLevel(t);
    if (sac > [1, 3, 6][o.difficulty - 1]) return null;
    let speed = base, pen = restricted(a);
    if (sac >= 2) { speed *= [1, 1, .9, .75, .6, .5, .4][sac]; pen *= 1 + (sac - 1) * .05; }
    if (/^(bad|horrible|no)$/.test(t.trail_visibility ?? '')) { if (o.difficulty === 1) return null; speed *= .7; pen *= 1.3; }
    if (/^trunk/.test(h)) pen *= o.avoidHighways ? 12 : 5;
    else if (/^(primary|secondary)/.test(h)) pen *= road * 1.8;
    else if (ROAD.test(h)) pen *= road;
    else if (h === 'track') pen *= 1.1;
    if (h === 'steps') speed *= .7;
    return { speed, pen };
  };
}

function bike(type: 'road' | 'gravel' | 'mtb') {
  return (t: Tags, o: Options): Ride | null => {
    const h = t.highway ?? '', a = access(t, ['bicycle', 'vehicle']), ok = OK.test(a);
    if (t.route === 'ferry') return ferry(o, a);
    if (!h || NO.test(a) || a === 'dismount' || /^(steps|via_ferrata)$/.test(h)) return null;
    if (/^(motorway|footway|pedestrian|bridleway)/.test(h) && !ok) return null;
    const dirt = isUnpaved(t), mtb = parseInt(t['mtb:scale'] ?? ''), path = h === 'path';
    if (path && sacLevel(t) > 2 && !ok) return null;
    let speed = { road: 24, gravel: 19, mtb: 15 }[type], pen = restricted(a);
    if (path && !ok && Number.isNaN(mtb)) pen *= 1.6; // nothing says bikes are welcome here
    if (MAJOR.test(h)) pen *= o.avoidHighways ? 10 : 2.5; else if (/^primary/.test(h)) pen *= 1.7; else if (/^secondary/.test(h)) pen *= 1.3;
    if (h !== 'cycleway' && t.bicycle !== 'designated') pen *= 1.1;
    if (type === 'road') {
      if (dirt) { if (path || trackGrade(t) > 2) return null; speed = 13; pen *= 4; }
    } else if (type === 'gravel') {
      if (mtb > o.difficulty - 1 || trackGrade(t) > 2 + o.difficulty) return null;
      if (path) { speed = 11; pen *= 1.8; } else if (dirt) speed = 16; else pen *= 1.25;
    } else {
      if (mtb > [1, 2, 4][o.difficulty - 1]) return null;
      if (path) speed = mtb >= 2 ? 8 : 10; else if (dirt) { speed = 13; pen *= 1.15; } else pen *= 1.8;
    }
    return { speed, pen };
  };
}

const CAR_SPEED: Record<string, number> = { motorway: 100, trunk: 85, primary: 75, secondary: 65, tertiary: 55, unclassified: 45, residential: 35, living_street: 15, service: 20, road: 35, track: 22 };
interface Motor { keys: string[]; rough: 0 | 1 | 2; dirt: number; trails?: boolean; cap?: number; offHighway?: boolean }
function motor(m: Motor) {
  return (t: Tags, o: Options): Ride | null => {
    const h = (t.highway ?? '').replace(/_link$/, ''), a = access(t, [...m.keys, 'motor_vehicle', 'vehicle']);
    if (t.route === 'ferry') return ferry(o, a);
    if (!h || NO.test(a) || t.service === 'parking_aisle') return null;
    const explicit = m.keys.some((k) => OK.test(t[k] ?? ''));
    // trails are closed to motors unless mapped as open
    if (PATH.test(h)) return m.trails && explicit ? { speed: 14, pen: restricted(a) } : null;
    if (!CAR_SPEED[h]) return null;
    if (m.offHighway && /^(motorway|trunk|primary|secondary)$/.test(h) && !explicit) return null;
    const s = smooth(t), g = trackGrade(t), hc = (t['4wd_only'] ?? 'no') !== 'no', dirt = isUnpaved(t);
    let speed = CAR_SPEED[h], pen = restricted(a);
    const ms = parseInt(t.maxspeed ?? ''); if (ms) speed = /mph/.test(t.maxspeed) ? ms * 1.6 : ms;
    if (m.rough === 0) {
      if (hc || s >= 4 || g >= [3, 4, 4][o.difficulty - 1]) return null;
      if (h === 'track') { if (o.difficulty === 1 && !t.surface && !g) return null; pen *= 2.5; }
    } else {
      const lim = m.rough - 1 + o.difficulty; // 1 = easy in a 4x4 ... 4 = hard on a dirt bike
      if (s > 3 + lim || s === 7 || g > 3 + lim || (hc && lim < 2)) return null;
    }
    if (dirt) speed = Math.min(speed, 50) * (ROUGH.test(t.surface ?? '') ? .7 : .85);
    if (g >= 3) speed = Math.min(speed, [0, 0, 0, 20, 14, 9][g]);
    if (s >= 3) speed = Math.min(speed, [0, 0, 0, 22, 13, 8, 5][s]);
    if (hc) speed = Math.min(speed, 12);
    // dirt > 1 means this activity goes looking for dirt, so pavement is what costs extra
    if (m.dirt > 1 && !dirt) pen *= m.dirt; else if (m.dirt < 1 && dirt) pen /= m.dirt;
    if (o.avoidHighways && MAJOR.test(h)) pen *= 6;
    if (h === 'service' || h === 'living_street') pen *= 1.3;
    return { speed: Math.max(4, Math.min(speed, m.cap ?? 120)), pen };
  };
}

function snow(type: 'tour' | 'xc' | 'sled') {
  return (t: Tags, o: Options): Ride | null => {
    const h = t.highway ?? '', p = t['piste:type'] ?? '';
    const a = access(t, type === 'sled' ? ['snowmobile', 'motor_vehicle', 'vehicle'] : ['ski', 'foot']);
    if (t.route === 'ferry' || NO.test(a) || /^(motorway|trunk|primary)/.test(h)) return null;
    if (type === 'sled') {
      if (OK.test(t.snowmobile ?? '')) return { speed: 35, pen: 1 };
      if (p) return null;
      if (h === 'track') return { speed: 28, pen: 1.4 };
      return /^(unclassified|service)/.test(h) && isUnpaved(t) ? { speed: 28, pen: 1.8 } : null;
    }
    if (type === 'xc') {
      if (/nordic/.test(p)) return { speed: 9, pen: 1 };
      return h === 'track' ? { speed: 6, pen: 4 } : h === 'path' && o.difficulty > 1 && sacLevel(t) < 2 ? { speed: 5, pen: 6 } : null;
    }
    if (sacLevel(t) > [2, 3, 6][o.difficulty - 1]) return null;
    if (/skitour/.test(p)) return { speed: 3.5, pen: 1 };
    if (/nordic/.test(p)) return { speed: 4, pen: 2 }; // groomed track: usually only shared with permission
    if (/^(path|track|footway|bridleway)$/.test(h)) return { speed: 3.2, pen: 1.2 };
    return ROAD.test(h) ? { speed: 3.8, pen: 2.5 } : null;
  };
}

const horse = (t: Tags, o: Options): Ride | null => {
  const h = t.highway ?? '', a = access(t, ['horse']);
  if (!h || NO.test(a) || /^(motorway|trunk|steps|cycleway|via_ferrata)/.test(h)) return null;
  if ((h === 'footway' && !OK.test(a)) || sacLevel(t) > o.difficulty) return null;
  const pen = OK.test(t.horse ?? '') || h === 'bridleway' ? 1 : h === 'track' ? 1.2 : h === 'path' ? 1.6 : isUnpaved(t) ? 1.8 : 3;
  return { speed: 6, pen: restricted(a) * pen };
};

const wheelchair = (t: Tags): Ride | null => {
  const h = t.highway ?? '', a = access(t, ['foot']);
  if (!h || NO.test(a) || t.wheelchair === 'no' || /^(motorway|trunk|steps|via_ferrata)/.test(h)) return null;
  if (OK.test(t.wheelchair ?? '')) return { speed: 4, pen: 1 };
  if (ROUGH.test(t.surface ?? '') || sacLevel(t) || smooth(t) >= 3) return null;
  if ((h === 'path' || h === 'track') && !/^(paved|asphalt|concrete|compacted|fine_gravel)/.test(t.surface ?? '')) return null;
  return { speed: 4, pen: (ROAD.test(h) ? 1.8 : 1.1) * (t.surface ? 1 : 1.4) };
};

/** How a paddling route covers a stretch: on the water, on a mapped trail, or round a hazard with no trail. `up` is against the current. */
export function paddleMode(t: Tags, o: Options, up: boolean): 'paddle' | 'carry' | 'rough' { return t.portage ? 'carry' : t.hz && !(t.hz === 'rapids' && o.difficulty === 3 && !up) ? 'rough' : 'paddle'; }
/** Rivers are drawn downstream. How far a lake crossing may stray from shore depends on the setting. */
const paddle = (t: Tags, o: Options): Ride | null => {
  if (t.portage) return NO.test(t.access ?? '') ? null : { speed: 3, pen: restricted(t.access ?? '') * (t.portage === 'maybe' ? 2.2 : 1.4) };
  if (t.water === 'lake') { const open = +(t.open ?? 0); return open > [300, 600, 1300][o.difficulty - 1] ? null : { speed: 5, pen: 1 + open / 4000 }; }
  if (t.water !== 'river') return null;
  if (t.hz) return o.difficulty === 1 ? null : t.hz === 'rapids' && o.difficulty === 3 ? { speed: 7, back: 1.2, pen: 1.8 } : { speed: 1.2, pen: 4 };
  return { speed: 7, back: 2.5, pen: t.intermittent === 'yes' ? 3 : 1 };
};

const HIKE: Profile['levels'] = ['Easy trails', 'Mountain', 'Alpine'];
const RIG: Profile['levels'] = ['Easy', 'Moderate', 'Hard'];
const P = (id: string, name: string, group: string, kind: Kind, vmax: number, levels: Profile['levels'], ride: Profile['ride']): Profile => ({ id, name, group, kind, vmax, levels, ride });

export const PROFILES: Profile[] = [
  P('hike', 'Hiking', 'On foot', 'foot', 7, HIKE, foot(4.8, 1.3, 7)),
  P('backpack', 'Backpacking', 'On foot', 'foot', 6, HIKE, foot(4, 1.6, 6)),
  P('trailrun', 'Trail running', 'On foot', 'foot', 14, HIKE, foot(9, 1.5, 14)),
  P('walk', 'Walking', 'On foot', 'foot', 7, null, foot(5, 1, 7)),
  P('accessible', 'Wheelchair / stroller', 'On foot', 'foot', 6, null, wheelchair),
  P('horse', 'Horse riding', 'On foot', 'horse', 9, HIKE, horse),
  P('4x4', '4x4', 'Motorized', 'motor', 120, RIG, motor({ keys: ['motorcar'], rough: 1, dirt: 1.6 })),
  P('overland', 'Overlanding', 'Motorized', 'motor', 120, RIG, motor({ keys: ['motorcar'], rough: 1, dirt: 2.5 })),
  P('moto', 'Dual sport / dirt bike', 'Motorized', 'motor', 120, RIG, motor({ keys: ['motorcycle', 'ohv'], rough: 2, dirt: 2, trails: true })),
  P('atv', 'ATV / side-by-side', 'Motorized', 'motor', 45, RIG, motor({ keys: ['atv', 'ohv'], rough: 2, dirt: 2, trails: true, cap: 45, offHighway: true })),
  P('car', 'Car / RV', 'Motorized', 'motor', 120, ['Maintained', 'Some gravel', 'Any passable'], motor({ keys: ['motorcar'], rough: 0, dirt: .7 })),
  P('paddle', 'Canoe / kayak', 'On the water', 'paddle', 8, ['Mapped trails only', 'Rough carries', 'Run rapids'], paddle),
  P('mtb', 'Mountain biking', 'Cycling', 'bike', 40, ['Green / blue', 'Blue / black', 'Expert'], bike('mtb')),
  P('gravel', 'Gravel / bikepacking', 'Cycling', 'bike', 45, RIG, bike('gravel')),
  P('roadbike', 'Road cycling', 'Cycling', 'bike', 55, null, bike('road')),
  P('skitour', 'Ski touring / snowshoe', 'Winter', 'snow', 6, HIKE, snow('tour')),
  P('xcski', 'Cross-country ski', 'Winter', 'snow', 14, RIG, snow('xc')),
  P('snowmobile', 'Snowmobile', 'Winter', 'snow', 40, null, snow('sled')),
];
export const profileById = (id: string) => PROFILES.find((p) => p.id === id) ?? PROFILES[0];

/** Seconds to cover d metres at a given grade (rise/run). Never faster than vmax, which keeps A* exact. */
export function travelTime(kind: Kind, speed: number, vmax: number, d: number, grade: number): number {
  const g = Math.max(-.6, Math.min(.6, grade));
  let v = speed;
  if (kind === 'foot' || kind === 'horse') v *= Math.exp(-3.5 * Math.abs(g + .05)) / Math.exp(-3.5 * .05); // Tobler
  else if (kind === 'bike') v *= g > 0 ? 1 / (1 + 16 * g) : Math.min(1.6, 1 - 6 * g) / (g < -.15 ? 1 + (-g - .15) * 10 : 1);
  else if (kind === 'snow' && speed < 15) v *= g > 0 ? 1 / (1 + 7 * g) : 1 - Math.max(g, -.25);
  else v /= 1 + 2.5 * Math.abs(g);
  return d / (Math.max(.3, Math.min(v, vmax)) / 3.6);
}
