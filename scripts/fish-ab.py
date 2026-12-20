"""
Builds public/data/fish_ab.json: which Alberta lakes and rivers have rules of their own, roughly where they are, and the guide page to read.
  python -I -X utf8 scripts/fish-ab.py <guide.pdf> <folder of shapes>
Only names and page numbers come from the guide, which may not be copied without permission, so never add its seasons or limits here.
Shapes: layers 0 and 1 of fisheries/fisheries_regulations on geospatial.alberta.ca (Open Government Licence - Alberta), saved as <layer>-<offset>.json.
"""
import collections, glob, json, re, sys
import pymupdf

guide, shapes = sys.argv[1:3]
doc = pymupdf.open(guide); waters, cur = [], None
for i, page in enumerate(doc):
    lines = []
    for b in page.get_text('dict')['blocks']:
        for l in b.get('lines', []):
            s = ''.join(x['text'] for x in l['spans']).strip()
            if s and abs(l['dir'][1]) > .9: lines.append((l['bbox'][0], l['bbox'][3], l['spans'][0]['size'], s))  # tables are printed sideways
    head = [x for x in lines if re.match(r'(ES|PP|NB)\d - (Lakes|Rivers)', x[3])]
    if not head and not cur: continue
    if not any(re.match(r'OPEN|CLOSED', x[3]) for x in lines): continue
    col = [x[1] for x in lines if x[3] == 'Waterbody']
    if col: edge = col[0]
    else:
        c = collections.Counter(round(x[1]) for x in lines if x[2] < 7.6); edge = max(k for k, v in c.items() if v >= 3)
    last = None
    for x, kind, v in sorted([(h[0], 0, h[3]) for h in head] + [(l[0], 1, l) for l in lines if l[2] < 7.6], key=lambda e: e[:2]):
        if kind == 0: cur = (v[:3], 0 if 'Rivers' in v else 1); last = None; continue
        t = v[3]
        if abs(v[1] - edge) > 3 or re.search(r'=|^at that waterbody|^Licence|^(OPEN|CLOSED|Waterbody|Legend)', t) or len(t) > 60: continue
        if last is not None and x - last <= 8.6: waters[-1]['n'] += ' ' + t
        else: waters.append({'n': t, 'z': cur[0], 'k': cur[1], 'p': i + 1})
        last = x
merged = {}
for w in waters: merged.setdefault((w['n'], w['z'], w['k']), w)
waters = list(merged.values())
if not 550 < len(waters) < 700: raise SystemExit(f'{len(waters)} waters read. The guide is not laid out as expected')

clean = lambda s: re.sub(r'[^a-z0-9 ]', '', re.sub(r"[’']", '', s.lower().replace('.', ''))).strip()
def names(n):
    out = [n, re.sub(r'\s*\([^)]*\)', '', n)]
    m = re.search(r'^(.*?)\s*\(([^)]*)\)\s*(.*)$', n)
    if m and not re.search(r'(?i)unnamed|upper|middle', m[2]):
        for alt in re.split(r' or ', m[2], flags=re.I): out += [f'{alt} {m[3]}', alt]
    out += [re.sub(r'Lakes$', 'Lake', x) for x in out] + [re.sub(r'(Lake|Pond)$', r'\1s', x) for x in out] + [re.sub(r' Lake Reservoir$', ' Reservoir', x) for x in out] + [re.sub(r' Reservoir$', ' Lake Reservoir', x) for x in out]
    return list(dict.fromkeys(clean(x) for x in out))
at, count = collections.defaultdict(set), collections.Counter()
for f in glob.glob(shapes + '/*.json'):
    for x in json.load(open(f, encoding='utf8')).get('features', []):
        a = x['attributes']; count[f.replace('\\', '/').split('/')[-1][0]] += 1
        for nm in {a['Official_Name'], a['Common_Name']} - {None, ''}:
            for part in x['geometry'].get('paths') or x['geometry'].get('rings') or []:
                for (x1, y1), (x2, y2) in zip(part, part[1:] + part[-1:]):
                    n = max(1, int(max(abs(x1 - x2), abs(y1 - y2)) / .02))
                    for j in range(n): at[clean(nm), a['FMZ']].add((round((x1 + (x2 - x1) * j / n) * 50), round((y1 + (y2 - y1) * j / n) * 50)))
print('shapes', dict(count)); lost = []
for w in waters:
    hit = next((at[k, w['z']] for k in names(w['n']) if (k, w['z']) in at), None)
    if hit: w['a'] = [c for p in sorted(hit) for c in p]
    else: lost.append(f"{w['z']} {w['n']}")
    del w['k']
json.dump({'guide': '2026', 'until': '2027-03-31', 'waters': waters}, open('public/data/fish_ab.json', 'w', encoding='utf8'), ensure_ascii=False, separators=(',', ':'))
print(len(waters), 'waters,', len(lost), 'with no shape:', '; '.join(lost))
