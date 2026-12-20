import { rows, type Overlay, type Props } from './overlay';

/*
 * Where BC bans hunting or shooting. Made by scripts/closures.py, because the province only publishes these as PDF maps
 * and as rules in words. Areas with a known boundary are shapes. The rest are pins that point to the official sketch.
 */
export const SYNOPSIS = 'https://www2.gov.bc.ca/assets/gov/sports-recreation-arts-and-culture/outdoor-recreation/fishing-and-hunting/hunting/regulations/hunting-trapping-synopsis.pdf';
/** colour, name, and what it means */
export const BANS: Record<string, [string, string, string]> = {
  both: ['#b91c1c', 'No hunting or shooting', 'Hunting and firing a gun are both banned here.'],
  hunt: ['#c2410c', 'No hunting', 'Hunting is banned here.'],
  shoot: ['#a21caf', 'No shooting', 'Firing a gun is banned here. Bows are allowed unless the regional rules say otherwise.'],
  shot: ['#a16207', 'Shotgun with shot only', 'Rifles and slugs are banned here. Shotguns firing shot are allowed.'],
  bow: ['#1d4ed8', 'Bow only', 'Only bow hunting is allowed here.'],
};
const ban = (p: Props) => BANS[p.kind] ?? BANS.both;
export const BAN_COLOR: any = ['match', ['get', 'kind'], ...Object.entries(BANS).flatMap(([k, v]) => [k, v[0]]), BANS.both[0]];
const CREDIT = 'No-hunting and no-shooting areas: Province of British Columbia hunting rules and maps';
const group = 'Hunting';
export const NO_SHOOT: Overlay[] = [
  { id: 'bc_noshoot', group, name: 'BC no-hunting and no-shooting areas', about: 'Closures with a known boundary, including highway strips and ecological reserves. Not every closure is here.', area: 'BC', geom: 'fill', color: BANS.both[0], minzoom: 0, url: '', file: true, fields: [], credit: CREDIT,
    closed: (p) => p.kind !== 'shot', paint: BAN_COLOR, legend: Object.values(BANS).slice(0, 4).map(([c, n]) => [c, n]), label: ['get', 'name'],
    info: (p) => ({ title: `${ban(p)[1]}: ${p.name}`, rows: rows(ban(p)[2], p.season && `In force ${p.season}.`, `${p.why}.`), link: p.link }) },
  { id: 'bc_noshoot_pins', group, name: 'BC closures without a mapped boundary', about: 'BC only sketches these. A pin marks the general area, not the edge.', area: 'BC', geom: 'point', color: BANS.both[0], icon: 'ban', minzoom: 0, url: '', file: true, fields: [], credit: CREDIT,
    info: (p) => ({ title: `${ban(p)[1]}: ${p.name}`, rows: rows(p._km !== undefined && (p._km < 1 ? 'Less than 1 km from here.' : `About ${Math.round(p._km)} km from here.`), ban(p)[2], p.note && `${p.note}.`, 'The pin is approximate. Look up the real boundary before you hunt or shoot nearby.', `BC hunting synopsis, page ${p.page}${p.map ? `, map ${p.map}` : ''}`), link: `${SYNOPSIS}#page=${p.page + 2}` }) },
];
