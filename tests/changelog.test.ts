import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { newer, RELEASES } from '../src/changelog';

describe('what is new', () => {
  it('starts with this version, so none goes out without an entry', () => { expect(RELEASES[0].v).toBe(JSON.parse(readFileSync('package.json', 'utf8')).version); });
  it('lists versions newest first, each with news and a real date', () => {
    RELEASES.forEach((r, i) => { expect(r.news.length, r.v).toBeGreaterThan(0); expect(new Date(`${r.date}T12:00Z`).toISOString().slice(0, 10)).toBe(r.date); if (i) { expect(newer(RELEASES[i - 1].v, r.v), r.v).toBe(true); expect(RELEASES[i - 1].date >= r.date, r.v).toBe(true); } });
  });
  it('compares versions by number', () => { expect(newer('0.10.0', '0.9.9')).toBe(true); expect(newer('0.7.1', '0.7.1')).toBe(false); expect(newer('0.7.0', '0.7.1')).toBe(false); expect(newer('1.0.0', '0.9.9')).toBe(true); expect(newer('0.7.1', '')).toBe(true); });
});
