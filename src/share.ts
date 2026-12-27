import type { Saved } from './db';
import { toGpx } from './gpx';
import { isReport, reportText } from './reports';
import { base64, native } from './native';

export const gpxFile = (items: Saved[], name: string) => new File([toGpx(items)], `${name.replace(/[^\w -]/g, '').trim() || 'export'}.gpx`, { type: 'application/gpx+xml' });
/** A waypoint or trip report as a message anyone can open, with or without a mapping app. */
export function waypointText(s: Saved): string {
  const at = `${s.coords[0][1].toFixed(5)},${s.coords[0][0].toFixed(5)}`;
  return `${s.name}\n${isReport(s) ? `${reportText(s)}\n` : ''}${at.replace(',', ', ')}\nhttps://www.google.com/maps/search/?api=1&query=${encodeURIComponent(at)}`;
}
export const canShareText = () => !!native || typeof navigator.share === 'function';
export const canShareFile = (f: File) => { if (native) return true; try { return canShareText() && !!navigator.canShare?.({ files: [f] }); } catch { return false; } };
/**
 * Opens the device's share menu. 'failed' covers browsers that say they can share a file and then refuse its type:
 * Chrome keeps a list of allowed types, and GPX may not be on it. 'opened' is the Android app, which can't tell if it was sent.
 */
export async function send(data: ShareData): Promise<'sent' | 'opened' | 'cancelled' | 'failed'> {
  if (native) { // Android doesn't say what became of it, only that the menu opened
    const f = data.files?.[0]; if (!f) { native.shareText(data.title ?? '', data.text ?? ''); return 'opened'; }
    return native.shareFile(f.name, f.type, await base64(f)) ? 'opened' : 'failed';
  }
  try { await navigator.share(data); return 'sent'; } catch (e) { return (e as Error).name === 'AbortError' ? 'cancelled' : 'failed'; }
}
export const copyText = async (t: string) => { if (native) native.copy(t); else await navigator.clipboard.writeText(t); };
