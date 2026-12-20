"""Builds public/data/seasons_ab.json from Schedule 15 of Alberta's Wildlife Regulation (AR 143/1997).

Usage: python scripts/seasons-ab.py 1997_143.pdf YYYY-MM-DD   (needs: pip install pymupdf)
The PDF is at https://kings-printer.alberta.ca/documents/Regs/1997_143.pdf. The date is the day you downloaded it.

Alberta King's Printer lets anyone reproduce the regulation, with care for accuracy and credit. The printed hunting guide
does not allow copying, so nothing is taken from it. Anything here that can't be read exactly stops the build.
"""
import json, re, sys
import pymupdf
pymupdf.TOOLS.mupdf_display_errors(False)
MONTH = {'J': 1, 'F': 2, 'M': 3, 'Ap': 4, 'Ma': 5, 'Ju': 6, 'A': 8, 'S': 9, 'O': 10, 'N': 11, 'D': 12}

def spans(page):
    return [(pymupdf.Rect(s['bbox']), s['size'], s['text'], bool(s['flags'] & 1)) for b in page.get_text('dict')['blocks'] for l in b.get('lines', []) for s in l['spans'] if s['text'].strip()]
def cell(all_spans, r):
    """Text of a cell. Footnote numbers come out as ^1 right after the text they are attached to."""
    r = pymupdf.Rect(r); got = [w for w in all_spans if r.x0 - 1 <= (w[0].x0 + w[0].x1) / 2 <= r.x1 + 1 and r.y0 - 1 <= (w[0].y0 + w[0].y1) / 2 <= r.y1 + 1]
    if not got: return ''
    big = max(w[1] for w in got); text = [[w[0], w[2]] for w in got if not (w[3] or w[1] < big * .8)]
    for w in got:
        if w[3] or w[1] < big * .8:
            near = min(text, key=lambda t: abs(t[0].x1 - w[0].x0) + 2 * max(0, w[0].y0 - t[0].y1, t[0].y0 - w[0].y1) + abs(t[0].y0 - w[0].y0)); near.append(w[2].strip())
    lines = []
    for t in sorted(text, key=lambda t: t[0].y1):
        s = t[1].rstrip() + '^' + ''.join(t[2:]) + ' ' if len(t) > 2 else t[1]
        if lines and abs(lines[-1][0] - t[0].y1) < 3: lines[-1][1].append((t[0].x0, s))
        else: lines.append([t[0].y1, [(t[0].x0, s)]])
    return re.sub(r'\s+', ' ', ' '.join(''.join(s for _, s in sorted(l[1])) for l in lines)).replace('\u2011', '-').replace('\u2019', "'").strip()

def dates(s):
    """'S1 - N3^1' -> [[901, 1103, '1']]"""
    if s == 'Closed': return []
    s = s.replace('F28 or F29', 'F29').replace('Residents only', ''); out = []
    s = re.sub(r'\(Wed - Sat only\)(\^\S+)?', '', s)
    def one(m):
        a, b = m.group(1, 2), m.group(3, 4); out.append([MONTH[a[0]] * 100 + int(a[1]), MONTH[b[0]] * 100 + int(b[1]), m.group(5) or '']); return ''
    left = re.sub(r'(Ap|Ma|Ju|[JFMASOND])(\d+) ?- ?(Ap|Ma|Ju|[JFMASOND])(\d+) ?(?:\^([\d.,]+))?', one, s)
    if left.strip(' ,') or not out: raise SystemExit(f'Cannot read dates: {s!r}, left {left!r}')
    return out
def units(s, known):
    """'200 - 208, 110^2' -> {200: '', ..., 110: '2'}. A range covers every unit that exists between its ends."""
    out = {}; s = re.sub(r'\(Camp Wainwright\)', '', s); s = re.sub(r'[()]', '', s)
    for p in filter(None, (x.strip() for x in s.split(','))):
        m = re.fullmatch(r'(\d{3})(?:\^(\d))?(?: ?- ?(\d{3}))?', p)
        if not m: raise SystemExit(f'Cannot read units: {p!r} in {s!r}')
        a, b = int(m[1]), int(m[3] or m[1])
        for u in ([a] if a == b else [k for k in known if a <= k <= b]): out[u] = m[2] or ''
    return out

NOTES = {'1A': {'2': 'On Blood Reserve 148 the general season is every day but Sunday', '3': 'Three-point or larger elk only', '5': 'No hunting on Saturday or Sunday in WMU 624'},
  '1B': {'2': 'Three-point or larger elk only', '3': 'Archery or muzzleloader of .44 calibre or more only', '4': 'Archery, shotgun, crossbow or muzzleloader of .44 calibre or more only'},
  '1C': {'2': 'Three-point or larger elk only', '3': 'Full curl sheep only'}, '1D': {'2': 'Six-point or larger elk only', '3': 'Three-point or larger elk only', '4': 'Full curl sheep only', '5': 'Only in the part of the unit named on the licence'},
  '1E': {'2': 'Six-point or larger elk only', '3': 'Three-point or larger elk only', '4': 'Allocated licences are for either Sept 1 to Oct 31 or Nov 1 to 30', '4.001': ''},
  '1F': {'1': 'Dogs may be used from Sept 1 to Oct 31', '2': ''}, '1G': {'1': 'No dogs. Residents only', '2': 'Call 1-800-661-3729 before hunting each day: the season closes when the quota is reached', '3': 'Residents only'},
  '6': {'1': '', '2': '', '3': 'Non-resident aliens: at most 2 goldeneye', '4': 'Non-resident aliens: at most 6 goldeneye in possession'}}
LAST_FEB = {'1A': '4', '1B': '5', '1C': '4', '1D': '', '1E': '6', '1F': '', '1G': '', '6': ''}

def read(pdf, known):
    doc = pymupdf.open(pdf); rows = []; table = None; started = False; carry = {}
    for page in doc:
        ws = spans(page); heads = [(r.y0, m) for m in ('1A', '1B', '1C', '1D', '1E', '1F', '1G', '6') for r in page.search_for(f'Table {m}') if r.x0 > 200 and abs((r.x0 + r.x1) / 2 - 306) < 25]
        if not started and not any(m == '1A' for _, m in heads): continue
        started = True
        if page.rect.width > 0 and any('Additional Seasons' in w[2] or 'Fur Seasons' in w[2] for w in ws): continue
        for t in page.find_tables().tables:
            above = [m for y, m in sorted(heads) if y < t.bbox[1] + 12]
            if above and above[-1] != table: table = above[-1]; carry = {}
            xs = {}
            for r in t.rows:
                c = [None if b is None else (cell(ws, b), b) for b in r.cells]; txt = ' '.join(x[0] for x in c if x)
                if 'Footnotes applicable' in txt or re.match(r'1 (The use|This season)', txt) or re.match(r'\^?1? ?The use of dogs', txt): break
                if re.search(r'Species|Archery Only', txt): 
                    continue
                # find_tables sometimes splits a page into extra columns, so place cells by position instead
                cols = {'1F': ((191, 'sp'), (263, 'a'), (335, 'g'), (999, 'w')), '1G': ((191, 'sp'), (263, 'a'), (335, 'g'), (999, 'w')), '6': ((209, 'sp'), (259, 'day'), (313, 'pos'), (388, 'g'), (999, 'w'))}.get(table, ((208, 'sp'), (258, 'ty'), (318, 'a'), (372, 'g'), (999, 'w')))
                rec = {}
                for x in c:
                    if not x or not x[0]: continue
                    mid = (x[1][0] + x[1][2]) / 2; k = next(k for lim, k in cols if mid < lim); rec[k] = (rec[k] + ' ' + x[0]) if k in rec and rec[k] != x[0] else x[0]
                if not rec: continue
                rows.append([table, page.number + 1, rec, t.bbox])
        if table == '6': break
    return rows, doc


# Table 4 sits sideways on the page and mixes words with dates, so it is typed in by hand. Last compared with the PDF current
# to September 17, 2026. Pronghorn and Class 2 sheep (items 8 to 18) use their own hunting areas, not WMUs, so they stay as text.
ARCH, GEN, ML, SG = 'archery', 'general', 'Archery or muzzleloader of .44 calibre or more only', 'Archery, shotgun, crossbow or muzzleloader of .44 calibre or more only'
TABLE4 = [
    ('Bighorn sheep, trophy ram', 'Draw or allocated licence', ARCH, 'S9 - N30^1', [410], []),
    ('Bighorn sheep, trophy ram', 'Resident draw', ARCH, 'N1 - N30^1', [408], ['Only west of Highway 40']),
    ('Bighorn sheep, trophy ram', 'Resident draw', GEN, 'A25 - O31^1', [446], []),
    ('Bighorn sheep, trophy ram', 'Resident draw', GEN, 'A25 - O31^1', [444], ['Only north of Beaverdam Road']),
    ('Bighorn sheep, trophy ram', 'Residents', GEN, 'A25 - O31', [444], ['Only south of Beaverdam Road']),
    ('Bighorn sheep, trophy ram', 'Non-residents', GEN, 'S1 - O15^1', [444], ['Only south of Beaverdam Road']),
    ('Bighorn sheep, trophy ram', 'Residents', ARCH, 'S9 - O31', [410], []),
    ('Bighorn sheep, trophy ram', 'Resident draw', GEN, 'N1 - N10^1, N11 - N20^1, N21 - N30^1', [438], ['Only in sheep hunting area 438C']),
    ('White-tailed deer and mule deer', 'Camp Wainwright deer licence', GEN, 'N26 - N28^1', [728, 730], [ML]),
    ('White-tailed deer and mule deer', 'Camp Wainwright deer licence', GEN, 'N30 - D2^1, D3 - D5^1, D7 - D9^1, D10 - D12^1', [728, 730], []),
    ('White-tailed deer and mule deer', 'Antlerless, Foothills deer licence', GEN, 'D1 - D20', [212], ['Monday to Friday only', SG]),
    ('White-tailed deer', 'Resident WMU 248 licence', GEN, 'O25 - D7', [248], [SG, 'Guns only where the municipality allows them']),
    ('Elk', 'Resident antlered or antlerless draw', GEN, 'N1 - N30^1', [116, 118, 119], ['No Sundays']),
    ('Elk', 'Resident antlered or antlerless draw', GEN, 'N1 - N30^1', [624], ['No Saturdays or Sundays']),
    ('Elk', 'Resident antlered or antlerless draw', GEN, 'J1 - J31^1, F1 - F29^1', [116, 118, 119], ['No Sundays']),
    ('Elk', 'Antlered, three points or more', GEN, 'S9 - O24^1, O25 - D24^1, D25 - J31^1, F1 - F29^1', [300], []),
    ('Elk', 'Antlerless, resident WMU 212 licence', ARCH, 'S1 - N30^1', [212], []),
    ('Elk', 'Antlerless, resident WMU 212 licence', GEN, 'N1 - N30^1, D1 - D31^1, J1 - J31^1, F1 - F29^1', [212], ['Weapon limits differ by season: see the guide']),
    ('Elk', 'Antlerless, residents', ARCH, 'S1 - O31', [338], []),
    ('Elk', 'Antlerless, residents', ARCH, 'A25 - S16', [344, 438, 441, 444], []),
    ('Elk', 'Antlerless, residents', GEN, 'S17 - D20^1', [344], ['Only south of the Wildhay River and Polecat Haul Road, west of Willow Creek Haul Road']),
    ('Elk', 'Antlerless, residents', GEN, 'S17 - N30^1', [438], ['Only northwest of Highway 16 and southwest of Highway 40']),
    ('Elk', 'Antlerless, residents', GEN, 'S17 - N30^1', [441], ['Only east of the Smoky River and southwest of the Muskeg River']),
    ('Elk', 'Antlerless, residents', GEN, 'S17 - N30^1', [444], ['Only west of the Smoky River and north of Beaverdam Road']),
    ('Elk', 'Resident either-sex draw', GEN, 'N26 - N28^1', [728, 730], [ML]),
    ('Elk', 'Resident either-sex draw', GEN, 'N30 - D12^1', [728, 730], ['No Sundays', 'Dec 1 to 3: muzzleloader or bow only']),
    ('Moose', 'Antlerless, residents', ARCH, 'A25 - S23', [353], []),
    ('Moose', 'Antlerless, residents', GEN, 'S24 - N30^1', [353], ['Only west of range 23'])]
# Places where the printed guide and the law disagree (found by comparing every unit on December 20, 2026). The law's dates are kept and the entry says so.
DIFFER = [
    ('Elk', [1117, 1231], [102, 104, 108, 124, 128, 142, 144, 148, 150], 'The printed guide ends this season on Dec 20'),
    ('Elk', [1025, 1220], [303], 'The printed guide ends this season on Dec 31'),
    ('Black bear', [401, 531], [400, 404, 406, 408], 'The printed guide ends this season on May 15')]
# Rows Alberta has set aside for 2026 on its corrections page (mywildalberta.ca, Advisories, Corrections and Closures): these stay general licence, which the law also lists.
SET_ASIDE = [('Mule deer', 'Antlered', ARCH, 420), ('Mule deer', 'Antlered', ARCH, 406)]
NAMES = {'White-tailed Deer': 'White-tailed deer', 'Mule Deer': 'Mule deer', 'Class 1 Sheep': 'Bighorn sheep, trophy ram', 'Goat': 'Mountain goat', 'Black Bear': 'Black bear'}

def build(rows, known):
    out = []; last = {}
    for table, page, rec, _ in rows:
        if 'sp' in rec: last = {'table': table}
        if 'ty' in rec: last = {k: v for k, v in last.items() if k in ('sp', 'table')}
        if not last: raise SystemExit(f'Row without a species on page {page}: {rec}')
        last = {**last, **rec}; r = last; notes = NOTES[table]
        if 'w' not in rec: raise SystemExit(f'No units on page {page}: {rec}')
        def marks(s): return [m for x in re.findall(r'\^([\d.,]+)', s or '') for m in x.split(',') if m]
        sp = re.sub(r'\^\S+', '', r['sp']); tyn = marks(r.get('ty')); ty = re.sub(r'\^\S+', '', r.get('ty', '')).strip()
        wm = units(r['w'], known)
        for k in (('g',) if table == '6' else ('a', 'g')):
            if k not in r: raise SystemExit(f'No {k} season on page {page}: {r}')
            txt = re.sub(r'\^(\d), ?(\d)', r'^\1,\2', r[k])
            for a, b, m in dates(txt):
                ms = [x for x in m.split(',') if x and x != LAST_FEB[table]]; draw = table[0] == '1' and table not in ('1F', '1G') and '1' in ms
                for um in sorted(set(wm.values())):
                    n = [notes[x] for x in [*ms, *tyn, *([um] if um else [])] if not (draw and x == '1') or x in tyn]
                    if um == '3' and table == '1C' or um == '4' and table == '1D':
                        us = [u for u, v in wm.items() if v == um]; full = {'1C': 302, '1D': 400}[table]
                        parts = [([u for u in us if u == full], n), ([u for u in us if u != full], [])]
                    else: parts = [([u for u, v in wm.items() if v == um], n)]
                    for us, nn in parts:
                        if not us: continue
                        e = {'s': NAMES.get(sp, sp), 't': ty, 'k': 'bird' if table == '6' else {'a': ARCH, 'g': GEN}[k], 'd': [a, b], 'u': us}
                        if draw: e['draw'] = 1
                        nn = [x for x in dict.fromkeys(nn) if x]
                        if table == '6':
                            e['day'] = re.sub(r'\^\d', '', r['day']); e['pos'] = re.sub(r'\^\d', '', r['pos'])
                            nn += [notes[x] for x in dict.fromkeys(marks(r['day']) + marks(r['pos'])) if notes[x]]
                            if sp == 'Wild Turkey': e['draw'] = 1
                        if nn: e['n'] = nn
                        out.append(e)
    for sp, ty, k, u in SET_ASIDE:
        hit = [e for e in out if (e['s'], e['t'], e['k']) == (sp, ty, k) and e.get('draw') and e['u'] == [u]]
        if len(hit) != 1: raise SystemExit(f'The row set aside for {sp} {u} is out of date')
        out.remove(hit[0])
    for sp, d, us, n in DIFFER:
        hit = [e for e in out if e['s'] == sp and e['d'] == d and set(e['u']) <= set(us)]
        if {u for e in hit for u in e['u']} != set(us): raise SystemExit(f'The difference listed for {sp} {us} is out of date')
        for e in hit: e['n'] = [*e.get('n', []), n]; e['differ'] = 1
    for s, t, k, d, u, n in TABLE4:
        for a, b, m in dates(d): out.append({'s': s, 't': t, 'k': k, 'd': [a, b], 'u': u, **({'draw': 1} if m else {}), **({'n': n} if n else {})})
    return out

if __name__ == '__main__':
    pdf, got = sys.argv[1:3]
    known = sorted({int(f['p']['WMUNIT_CODE']) for f in json.load(open('public/data/ab_wmu.json', encoding='utf8'))['features'] if 'WMUNIT_CODE' in f['p']})
    rows, doc = read(pdf, known); out = build(rows, known)
    lost = sorted({u for e in out for u in e['u']} - set(known))
    if lost: raise SystemExit(f'Units not on the map: {lost}')
    text = ' '.join(re.sub(r'\s+', ' ', doc[i].get_text()) for i in range(3)); m = re.search(r'current as of (\w+ \d+, \d{4})', text, re.I)
    json.dump({'law': 'Wildlife Regulation, Alberta Regulation 143/1997, Schedule 15', 'current': m[1], 'checked': got, 'until': '2027-06-30', 'sunday': [[162, 166], [200, 260], [300, 360], [400, 446], [500, 544], [841, 841]], 'rows': out},
        open('public/data/seasons_ab.json', 'w', encoding='utf8', newline=''), ensure_ascii=False, separators=(',', ':'))
    print(len(out), 'seasons,', len({u for e in out for u in e['u']}), 'units, law current to', m[1]); print('Units with no season:', [u for u in known if not any(u in e['u'] for e in out)])
