import type { Layers } from './map';

/** One tap sets the layers that matter for a kind of trip. `profile` is what routes start with, `topic` is where the Rules tab opens. */
export interface Mode { id: string; name: string; icon: string; about: string; overlays: string[]; slope: boolean; profile: string; topic: string }
const FIRE = ['bc_fires', 'bc_evac', 'bc_area'], LAND = ['bc_land', 'ab_area', 'bc_reserves', 'ab_reserves'];
export const MODES: Mode[] = [
  { id: 'hike', name: 'Hike', icon: 'hike', about: 'Camps, trails, parks and fire closures', overlays: ['official', 'bc_rec', 'protected', 'bc_parks', ...FIRE], slope: false, profile: 'hike', topic: 'camp' },
  { id: '4x4', name: '4x4', icon: 'truck', about: 'Forest roads, vehicle closures and land ownership', overlays: ['official', ...LAND, 'bc_fsr', 'bc_fsr_safety', 'ab_trails', 'bc_mvp', 'bc_mvp_roads', 'ab_pluz', 'ab_ohv', 'bc_rec', ...FIRE], slope: false, profile: '4x4', topic: 'drive' },
  { id: 'hunt', name: 'Hunt', icon: 'target', about: __TRIAL__ ? 'Units, land ownership and leases' : 'Units, land ownership, leases and no-shooting areas', overlays: ['official', ...LAND, 'bc_grazing', 'ab_grazing', 'bc_noshoot', 'bc_noshoot_pins', 'bc_wmu', 'ab_wmu', 'bc_fsr', ...FIRE], slope: false, profile: 'hike', topic: 'hunt' },
  { id: 'fish', name: 'Fish', icon: 'fish', about: 'Fishing zones, conservation areas and rec sites', overlays: ['official', 'ab_fmz', 'natparks', 'pfma', 'rca', 'sturgeon', 'bc_rec', 'bc_fsr', ...FIRE], slope: false, profile: 'hike', topic: 'fish' },
  { id: 'paddle', name: 'Paddle', icon: 'boat', about: 'Rapids, dams, launches and river levels', overlays: ['paddle', 'rivers', 'bc_rec', 'protected', ...FIRE], slope: false, profile: 'paddle', topic: 'fish' },
  { id: 'winter', name: 'Winter', icon: 'snow', about: 'Slope angle, and where sleds can go', overlays: ['official', 'bc_ama', 'bc_sled', 'bc_mvp', 'ab_pluz', 'bc_area', 'protected'], slope: true, profile: 'skitour', topic: 'sled' },
];
export const modeById = (id: string) => MODES.find((m) => m.id === id);
export const withMode = (l: Layers, m: Mode): Layers => ({ ...l, overlays: [...m.overlays], slope: m.slope });
/** The mode the layers match exactly, so the buttons never claim something that has since been changed. */
export const modeOf = (l: Layers) => MODES.find((m) => m.slope === l.slope && m.overlays.length === l.overlays.length && m.overlays.every((o) => l.overlays.includes(o)));
