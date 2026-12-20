import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseFixes } from '../src/native';

const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'), J = 'android/app/src/main/java/io/github/ccameron_min/switchback/';
describe('Android app', () => {
  it('has the same version as the web app', () => {
    const v = JSON.parse(read('package.json')).version as string, [a, b, c] = v.split('.').map(Number), g = read('android/app/build.gradle');
    expect(g).toContain(`versionName '${v}'`); expect(g).toContain(`versionCode ${a * 10000 + b * 100 + c}\n`);
  });
  it('offers everything the page asks for', () => {
    const ts = read('src/native.ts'), java = read(`${J}MainActivity.java`), want = [...ts.slice(ts.indexOf('interface Bridge'), ts.indexOf('export const native')).matchAll(/(\w+)\([^)]*\): (?:void|boolean|string);/g)].map((m) => m[1]);
    expect(want.length).toBeGreaterThan(10); for (const w of want) expect(java).toMatch(new RegExp(`@JavascriptInterface public \\w+ ${w}\\(`));
  });
  it('only reports events the page knows', () => {
    const known = read('src/native.ts').match(/type Event = ([^;]+)/)![1]; for (const m of read(`${J}MainActivity.java`).matchAll(/event\("(\w+)"\)/g)) expect(known).toContain(`'${m[1]}'`);
  });
  it('never asks for background location or uses Google services', () => {
    const all = read('android/app/src/main/AndroidManifest.xml') + read('android/app/build.gradle'); expect(all).not.toMatch(/ACCESS_BACKGROUND_LOCATION|gms|firebase|play-services/i);
  });
});
describe('recorded positions', () => {
  it('reads blanks and skips damaged lines', () => {
    const r = parseFixes('1700000000000,-123.100000,49.300000,4.0,120.5,1.20\n1700000002000,-123.100100,49.300000,5.0,,\n17000,-12\n\n1,2,99,4,,\nx,1,1,1,,\n');
    expect(r).toHaveLength(2); expect(r[0]).toEqual({ t: 1700000000000, at: [-123.1, 49.3], acc: 4, ele: 120.5, speed: 1.2 }); expect(r[1].ele).toBeUndefined(); expect(r[1].speed).toBeNaN();
  });
});
