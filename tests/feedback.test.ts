import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { PROJECT } from '../src/project';
import { formUrl, issueUrl, mailUrl, report, subject, type Draft } from '../src/feedback';

const d: Draft = { kind: 'bug', text: '  Route stops at the ferry & never ends?\nSecond line #2  ', device: true };
describe('feedback', () => {
  it('holds only what the person wrote, the version and what they agreed to add', () => {
    expect(report(d, ['Browser: Test'])).toMatch(/^Route stops at the ferry & never ends\?\nSecond line #2\n\nApp version: \d+\.\d+\.\d+\nBrowser: Test$/);
    expect(report({ ...d, device: false }, ['Browser: Test'])).not.toContain('Browser');
  });
  it('makes links that survive odd characters', () => {
    const u = new URL(issueUrl('https://example.org/new', d, [])); expect(u.searchParams.get('title')).toBe('Bug: Route stops at the ferry & never ends?'); expect(u.searchParams.get('body')).toContain('Second line #2');
    expect(decodeURIComponent(mailUrl('a@example.org', d, []).split('subject=')[1].split('&')[0])).toBe(`Switchback ${subject(d)}`); expect(subject({ ...d, text: 'x'.repeat(200) }).length).toBeLessThan(90);
  });
  it('fills in the private form', () => {
    const t = 'Bug: a & b $& #1\n\nline two', u = new URL(formUrl('https://example.org/form?usp=pp_url&entry.12={report}', t)); expect(u.searchParams.get('entry.12')).toBe(t);
    if (PROJECT.form) { expect(PROJECT.form).toMatch(/^https:\/\/.*\{report\}/); }
  });
  it('never reaches for location or saved places', () => { expect(readFileSync('src/feedback.ts', 'utf8')).not.toMatch(/geolocation|getCenter|rulesAt|'saved'\)|'regions'/); });
});
describe('sources that may not be used', () => {
  it('keeps out data without permission', () => {
    const all = ['src/land.ts', 'src/zones.ts', 'src/map.ts', 'src/tiles.ts', 'scripts/snapshot.mjs'].map((f) => readFileSync(f, 'utf8')).join();
    expect(all).not.toMatch(/OwnershipVectorTile|cadastral_and_land|yHbO69mL1QTGCPQG|ouI9Ksmf4blkssRx/);
  });
});
