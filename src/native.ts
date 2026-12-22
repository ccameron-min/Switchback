/**
 * What the Android app adds to the web app. The other end is android/app/src/main/java/.../MainActivity.java.
 * In a browser `native` is null, and everything falls back to what browsers offer.
 */
interface Bridge {
  /** starts, or carries on with, a recording that keeps going with the screen off */ record(id: string): void;
  stop(): void; recording(): boolean;
  /** recorded positions, one a line, from this place in the file on */ fixes(id: string, from: number): string;
  awake(on: boolean): void; say(text: string): void; copy(text: string): void; shareText(title: string, text: string): void;
  shareFile(name: string, type: string, base64: string): boolean; openFile(name: string, type: string, base64: string): boolean; saveFile(name: string, type: string, base64: string): void;
  /** big files go over in pieces: `first` starts a new one, and `saveParts` asks where to put it */ savePart(base64: string, first: boolean): boolean; saveParts(name: string, type: string): void;
  /** a GPX file opened from another app, once */ incoming(): string;
}
export const native = ((globalThis as { SwitchbackAndroid?: Bridge }).SwitchbackAndroid) ?? null;

type Event = 'fix' | 'recording' | 'denied' | 'back' | 'file' | 'saved' | 'unsaved' | 'noapp';
const on: Partial<Record<Event, () => unknown>> = {};
/** Runs when Android reports something. For 'back', return true if there was something to close. */
export const onNative = (name: Event, fn: () => unknown) => { on[name] = fn; };
if (native) (globalThis as { switchbackEvent?: (e: Event) => unknown }).switchbackEvent = (e) => on[e]?.();

export interface RawFix { t: number; at: [number, number]; acc: number; ele?: number; speed: number }
/** Reads lines of time, longitude, latitude, accuracy, altitude, speed. Altitude and speed can be blank; damaged lines are skipped. */
export function parseFixes(text: string): RawFix[] {
  const out: RawFix[] = [];
  for (const l of text.split('\n')) {
    const p = l.split(','); if (p.length !== 6 || p.slice(0, 4).some((x) => !x)) continue;
    const [t, lon, lat, acc] = p.map(Number); if (![t, lon, lat, acc].every(Number.isFinite) || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
    out.push({ t, at: [lon, lat], acc, ...(p[4] && { ele: Number(p[4]) }), speed: p[5] ? Number(p[5]) : NaN });
  }
  return out;
}
export const base64 = (b: Blob) => new Promise<string>((ok, no) => {
  const r = new FileReader(); r.onload = () => ok(String(r.result).slice(String(r.result).indexOf(',') + 1)); r.onerror = () => no(r.error); r.readAsDataURL(b);
});
export const unbase64 = (s: string): ArrayBuffer => { const b = atob(s), a = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return a.buffer; };
const PIECE = 3e6; // divisible by 3, so each piece is whole base64
/** Saves a file where the person chooses, or to a browser's downloads. */
export async function saveBlob(name: string, b: Blob): Promise<void> {
  if (!native) { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); return; }
  const type = b.type || 'application/octet-stream'; if (b.size <= PIECE) return native.saveFile(name, type, await base64(b));
  for (let i = 0; i < b.size; i += PIECE) if (!native.savePart(await base64(b.slice(i, i + PIECE)), i === 0)) throw new Error('there is not enough free space.'); native.saveParts(name, type);
}
