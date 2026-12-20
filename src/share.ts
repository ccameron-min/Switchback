import type { Saved } from './db';
import { toGpx } from './gpx';

export const gpxFile = (items: Saved[], name: string) => new File([toGpx(items)], `${name.replace(/[^\w -]/g, '').trim() || 'export'}.gpx`, { type: 'application/gpx+xml' });
/** A waypoint as a message anyone can open, with or without a mapping app. */
export function waypointText(s: Saved): string {
  const at = `${s.coords[0][1].toFixed(5)},${s.coords[0][0].toFixed(5)}`;
  return `${s.name}\n${at.replace(',', ', ')}\nhttps://www.google.com/maps/search/?api=1&query=${encodeURIComponent(at)}`;
}
export const canShareText = () => typeof navigator.share === 'function';
export const canShareFile = (f: File) => { try { return canShareText() && !!navigator.canShare?.({ files: [f] }); } catch { return false; } };
/**
 * Opens the device's share menu. 'failed' covers browsers that say they can share a file and then refuse its type:
 * Chrome keeps a list of allowed types, and GPX may not be on it.
 */
export async function send(data: ShareData): Promise<'sent' | 'cancelled' | 'failed'> {
  try { await navigator.share(data); return 'sent'; } catch (e) { return (e as Error).name === 'AbortError' ? 'cancelled' : 'failed'; }
}
