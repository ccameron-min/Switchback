import type { Api } from './worker';
const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
w.postMessage({ base: document.baseURI });
const waiting = new Map<number, { ok(v: any): void; no(e: Error): void }>(); let n = 0;
w.onmessage = (e) => { const p = waiting.get(e.data.id); waiting.delete(e.data.id); if ('err' in e.data) p?.no(new Error(e.data.err)); else p?.ok(e.data.ok); };
w.onerror = (e) => { for (const p of waiting.values()) p.no(new Error(e.message || 'The routing engine stopped.')); waiting.clear(); };
export function call<K extends keyof Api>(type: K, ...[msg]: Parameters<Api[K]>): ReturnType<Api[K]> {
  return new Promise((ok, no) => { waiting.set(++n, { ok, no }); w.postMessage({ id: n, type, msg }); }) as ReturnType<Api[K]>;
}
