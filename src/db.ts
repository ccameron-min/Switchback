import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { BBox } from './geo';
import type { Network } from './routing/network';
import type { RoutePoint } from './routing/router';
import type { SavedTrip } from './trip';
import type { Report } from './reports';

export interface Conditions { fetched: number; weather?: any; avalanche?: any }
export interface Region {
  id: string; name: string; bbox: BBox; created: number; updated: number; bytes: number;
  layers: string[]; ways: number; topo: boolean; warnings: string[]; conditions?: Conditions;
  /** whole regions only: which one, and how far in its map goes */ major?: string; zoom?: { base: number; dem: number };
}
export interface Saved {
  id: string; kind: 'waypoint' | 'track' | 'route' | 'report'; name: string; created: number; visible: boolean;
  coords: number[][]; times?: number[]; note?: string; /** routing profile of a route */ activity?: string;
  /** waypoints only: a key of WP_TYPES, and keys of ACTIVITIES */ type?: string; tags?: string[]; /** see photos.ts */ photos?: string[];
  /** last edit, so a restored backup never replaces something newer */ updated?: number;
  stats?: { distance: number; gain: number; loss: number; time: number };
  points?: RoutePoint[]; loop?: boolean; trip?: SavedTrip; /** kind 'report' only, with the comment in `note` */ report?: Report;
}
interface Schema extends DBSchema {
  tiles: { key: string; value: ArrayBuffer };
  browse: { key: string; value: { b: ArrayBuffer; t: number }; indexes: { t: number } };
  regions: { key: string; value: Region };
  networks: { key: string; value: Network };
  overlays: { key: string; value: GeoJSON.FeatureCollection & { fetched?: number } };
  saved: { key: string; value: Saved };
  kv: { key: string; value: any };
}
let p: Promise<IDBPDatabase<Schema>> | undefined;
export const db = () => (p ??= openDB<Schema>('backcountry', 1, {
  upgrade(d) {
    for (const s of ['tiles', 'networks', 'overlays', 'kv'] as const) d.createObjectStore(s);
    d.createObjectStore('browse').createIndex('t', 't');
    d.createObjectStore('regions', { keyPath: 'id' });
    d.createObjectStore('saved', { keyPath: 'id' });
  },
}));
export const kvGet = async <T>(k: string, dflt: T): Promise<T> => (await (await db()).get('kv', k)) ?? dflt;
export const kvSet = async (k: string, v: unknown) => void (await (await db()).put('kv', v, k));
/** randomUUID only exists on secure origins; this also works over plain http on a LAN. */
export const uid = () => [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, '0')).join('');
