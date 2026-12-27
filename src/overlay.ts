import type { BBox } from './geo';

export type Props = Record<string, any>;
export interface Info { title: string; rows: string[]; note?: string; link?: string }
export interface Overlay {
  id: string; group: string; name: string; about: string; area: 'BC' | 'AB' | 'BC + AB'; geom: 'line' | 'point' | 'fill'; /** flat colour */ color: string; icon?: string;
  url: string; /** several sub-layers read as one */ parts?: number[];
  /** ships inside the app, see scripts/snapshot.mjs */ file?: boolean;
  /** vector tiles of land ownership, see land.ts */ tiles?: 'landbc'; /** fill colour expression */ paint?: any; legend?: [string, string][];
  /** map label, as a MapLibre expression */ label?: any;
  /** draws in red */ closed?: (p: Props) => boolean;
  fields: string[]; where?: string; simplify?: number; minzoom: number;
  /** changes day to day, so refreshed separately from the rest of an area */ live?: boolean;
  /** reads a box from somewhere other than an ArcGIS map server */ load?(b: BBox, signal?: AbortSignal): Promise<GeoJSON.FeatureCollection & { fetched?: number }>;
  credit: string; info(p: Props): Info;
}
export const BC = (s: string, layer: number) => `https://services6.arcgis.com/ubm4tcTYICKBpist/arcgis/rest/services/${encodeURIComponent(s)}/FeatureServer/${layer}`;
export const ABO = 'https://services.arcgis.com/Eb8P5h4CJk8utIBz/arcgis/rest/services/';
export const OGLBC = 'Open Government Licence - British Columbia', OGLAB = 'Open Government Licence - Alberta';
export const clean = (s?: string | null) => (s ? new DOMParser().parseFromString(s.replace(/(<)?\bBR\s*\/?>/gi, ' '), 'text/html').body.textContent!.replace(/\s+/g, ' ').trim() : undefined);
export const day = (v: unknown) => (v ? new Date(v as number).toLocaleDateString() : '');
export const rows = (...r: (string | false | null | undefined)[]) => r.filter((x): x is string => !!x);
