import { dist, type LngLat } from './geo';
import { sacLevel, trackGrade } from './routing/profiles';
import { typeLabel } from './routing/router';
import type { Network, Tags } from './routing/network';

/** One piece of road or trail under a tap. `ways` holds every connected piece with the same name. */
export interface TrailHit { id: number; tags: Tags; away: number; ways: number[] }
export interface Fact { name: string; value: string; /** nobody has mapped this */ none?: boolean }
export type TrailClass = 'path' | 'track' | 'road';

const FOOT = /^(path|footway|steps|bridleway|cycleway|pedestrian)$/;
const classOf = (t: Tags): TrailClass => (FOOT.test(t.highway ?? '') ? 'path' : t.highway === 'track' ? 'track' : 'road');

const SAC = ['Easy: well-made trail, no exposure', 'Moderate: steep in places, sure footing needed', 'Hard: rough or exposed, hands needed at times', 'Alpine: exposed, simple scrambling', 'Difficult alpine: scrambling and climbing, mountain experience needed', 'Very difficult alpine: exposed climbing, experts only'];
const SEEN: Record<string, string> = { excellent: 'Clear all the way', good: 'Mostly clear', intermediate: 'Faint in places', bad: 'Often hard to see', horrible: 'Mostly not visible, route finding needed', no: 'No visible trail, navigation skills needed' };
const SURFACE: Record<string, string> = {
  paved: 'Paved', asphalt: 'Asphalt', concrete: 'Concrete', paving_stones: 'Paving stones', unpaved: 'Unpaved', gravel: 'Loose gravel', fine_gravel: 'Fine gravel', compacted: 'Packed gravel', pebblestone: 'Pebbles', dirt: 'Dirt', earth: 'Dirt',
  ground: 'Natural ground', grass: 'Grass', sand: 'Sand', mud: 'Mud', rock: 'Rock', stone: 'Rock', wood: 'Boardwalk or wood', woodchips: 'Wood chips', snow: 'Snow', ice: 'Ice', metal: 'Metal', shells: 'Shells',
};
const GRADE = ['Solid, fine for any vehicle', 'Firm gravel, fine for most vehicles', 'Gravel and dirt, extra clearance helps', 'Mostly dirt or grass, high clearance or 4WD advised', 'Soft and unimproved, 4WD advised'];
const ROUGH: Record<string, string> = { bad: 'Rough, but passable in an ordinary car with care', very_bad: 'Rough, high clearance needed', horrible: 'Very rough, 4WD with high clearance needed', very_horrible: 'Extreme, specialized off-road vehicles only', impassable: 'Not passable by any wheeled vehicle' };
const BIKE = ['Easy, no obstacles', 'Small roots and stones', 'Bigger obstacles and steps', 'Technical, with large rocks and tight turns', 'Very steep and technical', 'Extreme', 'Beyond most riders'];

/** Trails can mix surfaces, as in "dirt;gravel". */
const surfaceText = (s: string) => { const l = s.split(/[;,]/).map((x) => x.trim()).filter(Boolean).map((x) => (Object.hasOwn(SURFACE, x) ? SURFACE[x] : x.replace(/_/g, ' '))); return l.map((x, i) => (i ? x.toLowerCase() : x[0].toUpperCase() + x.slice(1))).join(', '); };
function drivingText(t: Tags): string | undefined {
  const open = (v?: string) => !!v && /^(yes|designated|permissive|permit)$/.test(v);
  if (classOf(t) === 'path') return open(t.atv) || open(t.ohv) ? 'A trail open to ATVs, too narrow for a truck' : open(t.motorcycle) ? 'A trail open to motorbikes, not trucks' : 'A trail, not for 4-wheel vehicles';
  const only = t['4wd_only'], g = trackGrade(t), out = [only === 'recommended' ? '4WD recommended' : only && only !== 'no' ? '4WD only' : '', Object.hasOwn(ROUGH, t.smoothness ?? '') ? ROUGH[t.smoothness] : '', GRADE[g - 1] ? `${only && only !== 'no' ? GRADE[g - 1].replace(/, [^,]*advised$/, '') : GRADE[g - 1]} (track grade ${g} of 5)` : ''].filter(Boolean);
  return out.length ? out.join('. ') : undefined;
}
function accessText(t: Tags): string | undefined {
  const path = classOf(t) === 'path', own = path ? t.foot : t.motor_vehicle ?? t.vehicle, v = own ?? t.access;
  if (v === 'private') return 'Mapped as private'; if (v === 'permit') return 'Permit needed';
  return v === 'no' ? (path ? 'Mapped as closed to walkers' : 'Mapped as closed to motor vehicles') : undefined;
}
/** What is mapped about a trail, in plain words. For trails and tracks the first four are always listed, so a gap reads as a gap and not as "easy". Roads leave out the two about walking. */
export function trailFacts(t: Tags): Fact[] {
  const fact = (name: string, value: string | undefined, none = 'Not rated'): Fact => (value ? { name, value } : { name, value: none, none: true }), bike = t['mtb:scale'] === undefined ? undefined : BIKE[parseInt(t['mtb:scale'])], access = accessText(t);
  const walk = [fact('Difficulty', SAC[sacLevel(t) - 1]), fact('Visibility', Object.hasOwn(SEEN, t.trail_visibility ?? '') ? SEEN[t.trail_visibility] : undefined)];
  return [
    ...walk.filter((x) => !x.none || classOf(t) !== 'road'),
    fact('Surface', t.surface?.trim() ? surfaceText(t.surface) : undefined, 'Not recorded'), fact('4WD', drivingText(t)),
    ...(bike ? [{ name: 'Biking', value: bike }] : []), ...(access ? [{ name: 'Access', value: access }] : []),
  ];
}
export const trailType = (t: Tags) => { const l = typeLabel(t); return l[0].toUpperCase() + l.slice(1); };
export const trailTitle = (t: Tags) => t.name ?? t.ref ?? `Unnamed ${typeLabel(t)}`;

/** The road or trail nearest to a tap, within `reach` metres. A different kind from the line that was drawn there has to be clearly closer. */
export function findTrail(n: Network, at: LngLat, reach: number, want?: TrailClass): TrailHit | null {
  const kx = 111320 * Math.cos((at[1] * Math.PI) / 180), ky = 110574, X = (i: number) => (n.lon[i] - at[0]) * kx, Y = (i: number) => (n.lat[i] - at[1]) * ky;
  let best = -1, score = Infinity, away = 0;
  n.ways.forEach((w, k) => {
    if (!w.tags.highway) return; let d = Infinity;
    for (let i = 1; i < w.nodes.length; i++) {
      const x = X(w.nodes[i - 1]), y = Y(w.nodes[i - 1]), dx = X(w.nodes[i]) - x, dy = Y(w.nodes[i]) - y;
      if (Math.min(x, x + dx) > reach || Math.max(x, x + dx) < -reach || Math.min(y, y + dy) > reach || Math.max(y, y + dy) < -reach) continue;
      const f = Math.max(0, Math.min(1, -(x * dx + y * dy) / (dx * dx + dy * dy || 1))); d = Math.min(d, Math.hypot(x + dx * f, y + dy * f));
    }
    const s = d + (want && classOf(w.tags) !== want ? reach / 2 : 0); if (d <= reach && s < score) { best = k; score = s; away = d; }
  });
  if (best < 0) return null; const { id, tags } = n.ways[best];
  return { id, tags, away, ways: tags.name ? connected(n, best) : [id] };
}
/** Trails are mapped in many short pieces. This follows one name from piece to piece. */
function connected(n: Network, start: number): number[] {
  const same = n.ways.filter((w) => w.tags.name === n.ways[start].tags.name), at = new Map<number, number[]>();
  same.forEach((w, k) => w.nodes.forEach((i) => { const l = at.get(i); if (l) l.push(k); else at.set(i, [k]); }));
  const seen = new Set([same.indexOf(n.ways[start])]); for (const k of seen) for (const i of same[k].nodes) for (const j of at.get(i)!) seen.add(j); // a Set also visits what is added while it runs
  return [...new Set([...seen].map((k) => same[k].id))];
}
/** Used to match a report to a trail when its number has changed in OpenStreetMap since. */
export const sameTrail = (hit: { name?: string; ways: number[]; at: LngLat }, r: { way?: number; trail?: string }, at: ArrayLike<number>) =>
  (r.way !== undefined && hit.ways.includes(r.way)) || (hit.name === r.trail && dist(hit.at, at) < (hit.name ? 3000 : 100));
