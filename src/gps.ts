import { kvGet, kvSet } from './db';
import { dist, project } from './geo';
import { native, onNative, parseFixes } from './native';
import type { Cue } from './routing/router';

export interface Fix { at: [number, number]; acc: number; ele?: number; speed: number; t: number }
export interface Recording { start: number; coords: number[][]; times: number[]; distance: number; /** Android app: how far into its file of positions this has got */ from?: number }

/** Progress along a route. Searches just ahead of the last position first, so loops and out-and-backs don't jump. */
export class Follower {
  private cum = [0]; private off = 0; along = 0; away = 0; offRoute = false;
  constructor(readonly coords: number[][], readonly time: number, readonly cues: Cue[]) {
    for (let i = 1; i < coords.length; i++) this.cum.push(this.cum[i - 1] + dist(coords[i - 1], coords[i]));
  }
  get total() { return this.cum[this.cum.length - 1]; }
  update(at: [number, number], acc: number) {
    const scan = (lo: number, hi: number) => {
      let best = Infinity, along = 0;
      for (let i = 1; i < this.coords.length; i++) {
        if (this.cum[i] < lo || this.cum[i - 1] > hi) continue;
        const q = project(at, this.coords[i - 1], this.coords[i]);
        if (q.d < best - .5) { best = q.d; along = this.cum[i - 1] + (this.cum[i] - this.cum[i - 1]) * q.t; }
      }
      return { best, along };
    };
    const limit = Math.max(50, acc * 1.5); let r = scan(this.along - 150, this.along + 1500);
    if (r.best > limit) r = scan(-1, Infinity);
    this.away = r.best;
    if (r.best > limit) this.off++; else { this.off = 0; this.along = r.along; }
    const was = this.offRoute; this.offRoute = this.off >= 2; // one stray fix is not a wrong turn
    return { left: this.total - this.along, timeLeft: this.time * (1 - this.along / (this.total || 1)), next: this.cues.find((c) => c.dist > this.along + 8), changed: was !== this.offRoute };
  }
}

export class Gps {
  fix: Fix | null = null; rec: Recording | null = null;
  private watch = 0; private lock: any; private saved = 0; private heard = 0;
  /** @param busy whether positions matter while the screen is off, as when directions are spoken */
  constructor(private onFix: () => void, private onError: (m: string) => void, private onRecording = () => {}, private busy = () => false) {
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.persist(); else if (native) this.drain(); else if (this.rec || this.lock) this.wake(); });
    // with the screen off the Android app keeps positions in a file, so there is no need to wake the page for each one
    onNative('fix', () => { if (!document.hidden || this.busy()) this.drain(); });
    onNative('recording', () => { this.start(); this.onRecording(); });
    onNative('denied', () => { if (this.rec && !this.rec.coords.length) { this.rec = null; kvSet('recording', null).catch(() => {}); } this.onError('Recording needs precise location. Allow it for Switchback in Android settings.'); });
    addEventListener('pagehide', () => this.persist());
  }
  get on() { return !!this.watch; }
  async resume() { const r = await kvGet<Recording | null>('recording', null); if (this.rec) return false; /* started by hand while the map was loading */ if (r) { this.rec = r; if (native) { this.drain(); this.recordNative(); } else this.start(); } return !!r; }
  start() {
    if (this.watch) return;
    if (!navigator.geolocation) return this.onError('This device has no location support.');
    this.watch = navigator.geolocation.watchPosition((p) => this.take(p), (e) => {
      this.onError(e.code === 1 ? (native ? 'Location is blocked. Allow it for Switchback in Android settings.' : 'Location is blocked. Allow it in your browser settings for this site.') : 'No GPS signal yet. Still trying.');
      if (e.code === 1) this.stop();
    }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 30000 });
  }
  stop() { if (this.watch) navigator.geolocation.clearWatch(this.watch); this.watch = 0; this.sleep(); }
  async wake() { if (native) return native.awake(true); try { this.lock = await (navigator as any).wakeLock?.request('screen'); } catch { /* low battery can refuse it */ } }
  sleep() { native?.awake(false); this.lock?.release?.(); this.lock = undefined; }
  private take(p: GeolocationPosition) {
    if (native && this.rec && Date.now() - this.heard < 10000) return; // the recorder's own positions are better, and one source avoids zigzags
    const c = p.coords; this.add({ at: [c.longitude, c.latitude], acc: c.accuracy, ele: c.altitude ?? undefined, speed: c.speed ?? NaN, t: p.timestamp }, !native); this.onFix();
  }
  /** Takes in what the Android app has recorded since last time. */
  private drain() {
    if (!native || !this.rec) return; let any = false;
    for (let s; (s = native.fixes(String(this.rec.start), this.rec.from ?? 0));) { this.rec.from = (this.rec.from ?? 0) + s.length; for (const f of parseFixes(s)) { this.add(f, true); any = true; } }
    if (any) { this.heard = Date.now(); this.onFix(); }
  }
  private recordNative() { native!.record(String(this.rec!.start)); }
  private add({ at, acc, ele, speed, t }: Fix, keep: boolean) {
    if (!Number.isFinite(speed)) speed = this.fix && t > this.fix.t ? dist(this.fix.at, at) / ((t - this.fix.t) / 1000) : 0;
    this.fix = { at, acc, ele, speed, t };
    if (keep && this.rec && acc <= 50) {
      const l = this.rec.coords[this.rec.coords.length - 1], d = l ? dist(l, at) : Infinity;
      // standing still, GPS wanders; ignore moves smaller than its own error
      if (!l || d > Math.max(5, Math.min(acc * .5, 15))) {
        this.rec.coords.push(Number.isFinite(ele ?? NaN) ? [...at, ele!] : at); this.rec.times.push(t);
        if (l) this.rec.distance += d;
        if (Date.now() - this.saved > 10000) this.persist();
      }
    }
  }
  private persist() { if (this.rec) { this.saved = Date.now(); kvSet('recording', this.rec).catch(() => {}); } }
  record() { this.rec = { start: Date.now(), coords: [], times: [], distance: 0 }; this.persist(); if (native) this.recordNative(); else { this.start(); this.wake(); } }
  async finish() { if (native) { this.drain(); native.stop(); } const r = this.rec; this.rec = null; await kvSet('recording', null); if (!native) this.sleep(); return r; }
}
