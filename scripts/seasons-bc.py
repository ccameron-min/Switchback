"""BC hunting seasons: reads Schedules 1 to 8 of the Hunting Regulation, B.C. Reg. 190/84, and writes public/data/seasons_bc.json.

Usage: python -I scripts/seasons-bc.py <folder of 190_84 schedules as 02.html to 09.html> <folder of region synopsis PDFs> [--report]

The seasons come from the law (King's Printer Licence - British Columbia). The synopsis may not be copied, so nothing is taken
from it. It is only used as a check: each animal in each unit is compared day by day, and where the law copy and the rulebook
in force differ, the animal is left out for that unit and listed under "changed", so the app sends people to the rulebook.
Needs PyMuPDF."""
import collections, datetime, html, json, re, sys
import pymupdf

LAW, BOOK, REPORT = sys.argv[1], sys.argv[2], '--report' in sys.argv
MON = {m: i + 1 for i, m in enumerate('Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split())}
DATE = r'(Jan|Feb|Mar|Apr|May|June?|July?|Aug|Sept?|Oct|Nov|Dec)[a-z]*\.? ?(\d+)(?:,? (\d{4}))?'
DAYS = [m * 100 + d for m, n in zip(range(1, 13), (31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31)) for d in range(1, n + 1)]
REAL = set()  # every unit the law names, filled in below

def days(r): return {d for d in DAYS if (r[0] <= d <= r[1] if r[0] <= r[1] else d >= r[0] or d <= r[1])}
def units(s):
    s = re.sub(r'(\d)\.(\d)', r'\1-\2', s); out = set()
    for a, b, _, d in re.findall(r'(\d)-(\d+)(?:\s*to\s*[^\d\s]*(\d)-(\d+))?', s): out |= {int(a) * 100 + n for n in range(int(b), int(d or b) + 1)}
    return out & REAL if REAL else out

# The moving dates in the law, worked out for the licence year 2026-2027 (Thanksgiving is October 12, 2026).
MOVING = {
    'The first Saturday after the first Monday in October to the first Sunday after January 19': (1010, 124),
    'The first Saturday after the first Monday in October to the first Sunday after November 17': (1010, 1122),
    'The first Monday after November 18 to the last Friday before the third Saturday in December': (1123, 1218),
    'The third Saturday in December to the first Sunday after January 5': (1219, 110),
    'The first Monday after January 6 to the first Sunday after January 19': (111, 124),
    'The first Saturday in September to the first Tuesday after the second Saturday in September': (905, 915),
    'The first Saturday after the first Monday in October to the first Tuesday after December 31': (1010, 105),
    'Saturday preceding Thanksgiving to Nov. 30': (1010, 1130),
}
def join(rs):
    """Joins ranges that touch, such as September 10 to March 31 and April 1 to June 15."""
    have = set().union(*map(days, rs)) if rs else set()
    if len(have) == 365: return [(101, 1231)]
    out = []
    for i, s in enumerate(DAYS):
        if s in have and DAYS[i - 1] not in have:
            j = i
            while DAYS[(j + 1) % 365] in have: j = (j + 1) % 365
            out.append((s, DAYS[j]))
    return sorted(out, key=lambda r: (r[0] < 401, r))
def ranges(s):
    if re.search('no closed season', s, re.I): return [(101, 1231)]
    out = []
    for part in s.split(';'):
        part = part.strip()
        if part.startswith('In a leap year'): continue  # 2027 is not one
        if part in MOVING: out.append(MOVING[part]); continue
        found = []
        for g in (m.groups() for m in re.finditer(DATE + r'\s*(?:[-–]|to)\s*' + DATE, part)):
            if g[2] and not (g[2] == '2026' or (g[2] == '2027' and MON[g[0][:3]] < 7)): continue
            found.append((MON[g[0][:3]] * 100 + int(g[1]), MON[g[3][:3]] * 100 + int(g[4])))
        if part and not found and not re.search(r'\d{4}', part): raise SystemExit(f'Dates not understood: {part}')
        out += found
    return join(out)

NAMES = [('mule deer', '^MULE'), ('white-tailed deer', '^WHITE-TAILED'), ('fallow deer', '^FALLOW'), ('elk', '^ELK'), ('moose', '^MOOSE'), ('mountain sheep', 'MOUNTAIN SHEEP'), ('mountain goat', 'MOUNTAIN GOAT'), ('bison', '^BISON'),
    ('black bear', '^BLACK BEAR'), ('cougar', '^COUGAR'), ('wolf', '^WOLF'), ('coyote', '^COYOTE'), ('lynx', '^LYNX'), ('bobcat', '^BOBCAT'), ('wolverine', '^WOLVERINE'), ('raccoon', 'RACC?OON'), ('skunk', 'SKUNK'), ('opossum', 'OPOSSUM'),
    ('snowshoe hare', 'HARE'), ('Columbian ground squirrel', 'GROUND SQUIRREL'), ('blue grouse', 'SOOTY|DUSKY|BLUE'), ('spruce grouse', 'SPRUCE'), ('ruffed grouse', 'RUFFED'), ('sharp-tailed grouse', 'SHARP'), ('ptarmigan', 'PTARMIGAN'),
    ('pheasant', 'PHEASANT'), ('quail', 'QUAIL'), ('chukar partridge', 'CHUKAR'), ('gray partridge', '^GRAY'), ('turkey', 'TURKEY'), ('raven', 'RAVEN'), ('ducks', 'DUCKS'), ('coots', 'COOTS'), ('snipe', 'SNIPE'), ('brant', 'BRANT'),
    ("snow and Ross's geese", 'SNOW (GEESE|&)'), ('white-fronted geese', 'WHITE.FRONTED'), ('Canada and cackling geese', 'CANADA'), ('band-tailed pigeon', 'BAND-TAILED'), ('doves', 'DOVES|MOURNING')]
GROUSE = {'blue grouse', 'spruce grouse', 'ruffed grouse'}
def names(s): return [n for n, r in NAMES if re.search(r, s)]

def animals(sp, c):
    """What a class lets you take, so "either sex" in one and "bucks" plus "antlerless" in the other compare as equal."""
    c = c.lower()
    if 'deer' in sp:
        if 'either' in c or not c: return {'4pt', 'buck', 'antlerless'}
        return {'antlerless'} if 'antlerless' in c else {'4pt'} if re.search('4 (pt|point)', c) else {'4pt', 'buck'}
    if sp == 'elk':
        if 'antlerless' in c: return {'cow'}
        return {'6pt'} if re.search('6 (pt|point)', c) else {'6pt', '3pt'} if re.search('3 (pt|point)', c) else {'6pt', '3pt', 'bull'}
    if sp == 'moose': return {'spike'} if re.search('spike|2 pt', c) else {'spike', 'bull'}
    if sp == 'turkey': return {'bearded'} if 'bearded' in c else {'bearded', 'other'}
    return {'any'}
WHO = {'all': ['gun', 'bow', 'youth gun', 'youth bow'], 'bow': ['bow', 'youth bow'], 'youth': ['youth gun', 'youth bow'], 'youth bow': ['youth bow']}
def allowed(rows):
    """(animal, unit) -> every (person and weapon, class, day) that is open."""
    out = collections.defaultdict(set)
    for sp, cls, who, us, rs in rows:
        add = {(w, a, d) for r in rs for d in days(r) for a in animals(sp, cls) for w in WHO[who]}
        for u in us: out[sp, u] |= add
    return out

# ---------- the law ----------
def text(x): return re.sub(r'\s+', ' ', html.unescape(re.sub(r'<[^>]+>', '', re.sub(r'<br ?/?>', '; ', x))).replace('\xa0', ' ')).replace('\u2019', "'").strip()
def table(n):
    x = open(f'{LAW}/{n:02}.html', encoding='utf8', errors='replace').read(); out = []
    current = re.search(r'current to ([A-Z][a-z]+ \d+, \d{4})', text(x)).group(1)
    for r in re.findall(r'<tr.*?</tr>', x[x.find('Part 1'):], re.S):
        c = [text(t) for t in re.findall(r'<t[dh][^>]*>(.*?)</t[dh]>', r, re.S)]
        if len(c) == 5 and c[0] != 'Item': out.append(c)
    return current, out

# Part 2 of each schedule, read by hand: which table rows are for young hunters or bows only, and the seasons given only in the text.
R7A = '7-2 to 7-18, 7-23 to 7-30, 7-37 to 7-41'
WHO_ROW = {(2, '6'): 'youth', (2, '6.1'): 'senior', (3, '1'): 'youth', (3, '7'): 'youth', (3, '10'): 'youth', (4, '4'): 'youth', (4, '7'): 'youth', (5, '4.1'): 'youth', (5, '4.3'): 'youth', (6, '8.1'): 'youth',
    (7, '2.3'): 'youth', (7, '2.4'): 'bow', (7, '2.5'): 'youth', (7, '2.6'): 'bow', (7, '7'): 'youth bow', (7, '7.1'): 'youth', (8, '5'): 'youth', (8, '7'): 'youth', (8, '9.1'): 'youth'}
CLASS_ROW = {(3, '11'): 'spike', (3, '11.1'): 'spike', (3, '11.2'): 'spike', (8, '10'): 'spike', (7, '20'): 'palm', (7, '20.1'): 'palm', (3, '12'): 'Full curl bighorn rams', (3, '13'): 'Mature bighorn rams', (5, '5'): 'Full curl rams',
    (6, '14'): 'Full curl thinhorn rams', (7, '29'): 'Full curl bighorn rams', (7, '30'): 'Full curl thinhorn rams', (7, '31'): 'Full curl thinhorn rams'}
DATES_ROW = {(8, '11'): 'Sept. 10 to Oct. 20'}  # the first nine days are bow only, section 14
R4, R5W, R6D, R8 = '4-1 to 4-9, 4-14 to 4-40', '5-1 to 5-6, 5-12 to 5-15', '6-1 to 6-11, 6-14, 6-15, 6-30', '8-1 to 8-15, 8-21 to 8-26'
EK, WK = '4-1 to 4-7, 4-20 to 4-26, 4-34 to 4-36, 4-40', '4-8, 4-9, 4-14 to 4-19, 4-27 to 4-33, 4-37, 4-38'
NO_LIMIT = {(6, '36'), (7, '48')}  # the law copy and the rulebook give different numbers here
PART = 'Only in part of this unit: '
SPECIAL = PART + 'the special areas mapped in the rulebook'
PRIVATE = 'Private land only, with permission'
TEXT = [  # animals, class, who, units, dates, note
    ('MULE', 'Antlerless', 'youth', '1-1, 1-2, 1-4 to 1-6', 'Sept 10 to Dec 10'), ('MULE', 'Antlerless', 'youth bow', '1-1, 1-2, 1-4 to 1-6', 'Aug 25 to Sept 9'), ('MULE', 'Bucks', 'bow', '1-1 to 1-15', 'Aug 25 to Sept 9'),
    ('MULE', 'Antlerless', 'all', '1-1, 1-2, 1-4 to 1-6, 1-15', 'Sept 10 to Dec 10', SPECIAL), ('MULE', 'Antlerless', 'bow', '1-1, 1-2, 1-4 to 1-6', 'Aug 25 to Sept 9', SPECIAL),
    ('BLACK BEAR', '', 'bow', '1-1 to 1-15', 'Aug 25 to Sept 9'), ('BLUE RUFFED', '', 'bow', '1-1 to 1-15', 'Aug 20 to Aug 31'),
    ('MULE', 'Bucks', 'bow', '2-2 to 2-19', 'Sept 1 to Sept 9'), ('BLACK BEAR', '', 'bow', '2-2 to 2-19', 'Sept 1 to Sept 9'), ('BLUE SPRUCE RUFFED', '', 'bow', '2-2 to 2-19', 'Sept 1 to Sept 9'), ('PTARMIGAN', '', 'bow', '2-2, 2-3, 2-5 to 2-19', 'Sept 1 to Sept 9'),
    ('MULE', 'Bucks', 'bow', '2-16', 'Sept 1 to Dec 15', PART + 'Bowen Island'), ('MULE', 'Antlerless', 'bow', '2-16', 'Nov 5 to Dec 5', PART + 'Bowen Island'), ('MULE', 'Either sex', 'bow', '2-16', 'Jan 1 to Jan 15', PART + 'Bowen Island'),
    ('MULE', 'Either sex', 'bow', '2-16', 'Dec 16 to Jan 15', PART + 'Texada Island'),
    ('MULE', 'Bucks', 'bow', '3-12 to 3-14, 3-17 to 3-31, 3-34 to 3-44', 'Sept 1 to Sept 9'), ('WHITE-TAILED', 'Bucks', 'bow', '3-12 to 3-20, 3-26 to 3-44', 'Sept 1 to Sept 9'),
    ('MULE', 'Bucks', 'bow', R4, 'Sept 1 to Sept 9'), ('WHITE-TAILED', 'Bucks', 'bow', R4, 'Sept 1 to Sept 9'), ('WHITE-TAILED', 'Either sex', 'bow', R4, 'Dec 1 to Dec 20'), ('BLACK BEAR', '', 'bow', R4, 'Sept 1 to Sept 9'),
    ('BLACK BEAR', '', 'all', R4, 'Aug 1 to Aug 31', PRIVATE), ('ELK', 'Bulls', 'bow', EK, 'Sept 1 to Sept 9'), ('ELK', 'Bulls (6 pt.)', 'bow', WK, 'Sept 1 to Sept 9'), ('TURKEY', 'Bearded', 'bow', R4, 'Sept 1 to Sept 30'),
    ('MOOSE', 'spike', 'bow', '4-7 to 4-9, 4-14 to 4-18, 4-27 to 4-33, 4-36 to 4-40', 'Sept 1 to Sept 19'), ('MOOSE', 'spike', 'bow', '4-1 to 4-6, 4-19 to 4-26, 4-34, 4-35', 'Sept 1 to Oct 14'),
    ('MULE', 'Bucks', 'bow', '5-8, 5-11', 'Dec 1 to Dec 24', 'In 5-11, only in the part mapped in the rulebook'), ('MULE', 'Bucks', 'bow', '5-1 to 5-3, 5-7 to 5-9, 5-12 to 5-14', 'Sept 1 to Sept 9'), ('MULE', 'Bucks', 'bow', '5-1 to 5-6, 5-13, 5-14', 'Dec 1 to Dec 10'),
    ('WHITE-TAILED', 'Bucks', 'bow', R5W, 'Sept 1 to Sept 9'), ('WHITE-TAILED', 'Bucks', 'bow', '5-1, 5-2, 5-13, 5-14', 'Dec 1 to Dec 10'),
    ('MOOSE', 'Bulls', 'bow', '6-1, 6-2', 'Sept 1 to Sept 9; Nov 16 to Nov 20'), ('MOOSE', 'Bulls', 'all', '6-2', 'Oct 20 to Nov 15', PART + 'Tweedsmuir Park'), ('ELK', 'Bulls', 'bow', '6-13', 'Sept 1 to Sept 14'),
    ('MOUNTAIN GOAT', 'Billies', 'bow', '6-8', 'Aug 15 to Oct 19', PART + 'the area mapped in the rulebook'),
    ('MULE', 'Bucks', 'bow', '6-3, 6-10, 6-11, 6-14, 6-15', 'Sept 1 to Sept 9; Dec 1 to Dec 10'), ('MULE', 'Bucks', 'bow', '6-1, 6-2, 6-4 to 6-9, 6-30', 'Sept 1 to Sept 9'), ('MULE', 'Bucks (4 pt.)', 'bow', '6-7 to 6-9, 6-30', 'Dec 1 to Dec 10'),
    ('MULE', 'Antlerless', 'bow', '6-10, 6-11, 6-14, 6-15', 'Dec 1 to Dec 10'),
    ('WHITE-TAILED', 'Bucks', 'bow', R6D, 'Sept 1 to Sept 9'), ('WHITE-TAILED', 'Either sex', 'bow', '6-3, 6-7 to 6-11, 6-14, 6-15, 6-30', 'Dec 1 to Dec 20'), ('BLUE SPRUCE RUFFED', '', 'bow', '6-1 to 6-30', 'Sept 1 to Sept 9'),
    ('MOOSE', 'spike', 'bow', '7-2 to 7-15', 'Sept 1 to Sept 9'), ('WHITE-TAILED', 'Bucks', 'bow', R7A, 'Sept 1 to Sept 9'), ('ELK', 'Bulls (6 pt.)', 'bow', '7-2 to 7-18, 7-23 to 7-30, 7-38 to 7-40', 'Sept 1 to Sept 9'),
    ('ELK', 'Bulls (3 pt.)', 'bow', '7-50', 'Sept 10 to Oct 31'),
    ('MULE', 'Bucks', 'bow', R8, 'Sept 1 to Sept 9'), ('WHITE-TAILED', 'Bucks', 'bow', R8, 'Sept 1 to Sept 9'), ('WHITE-TAILED', 'Either sex', 'bow', R8, 'Dec 1 to Dec 20'), ('ELK', 'Bulls (6 pt.)', 'bow', R8, 'Sept 1 to Sept 9'),
    ('BLUE SPRUCE RUFFED', '', 'bow', R8, 'Dec 1 to Dec 10'), ('BLUE SPRUCE RUFFED', '', 'youth', R8, 'Sept 1 to Sept 9'), ('BLACK BEAR', '', 'all', R8, 'Aug 1 to Aug 31', PRIVATE),
]
GULF, LOW = 'Most Gulf Islands have no bow-only season', 'Below 1,100 m there is no closed season'
R7B = '7-19 to 7-22, 7-31 to 7-36, 7-42 to 7-58'
NOTES = [  # animal, units, note: places inside a unit where Part 2 changes the dates
    ('mule deer', '1-1', 'Sidney, James and Valdes islands have their own dates. ' + GULF), ('mule deer', '1-6', 'On Denman and Hornby islands it starts October 5, with no bow-only season. One area has an antler limit'),
    ('black bear', '1-1', GULF), ('blue grouse', '1-1', GULF), ('ruffed grouse', '1-1', GULF), ('cougar', '6-1 to 6-11', 'Closes early, with 72 hours notice, once 5 females are taken in the region'),
    ('wolf', '4-4 to 4-7', LOW), ('wolf', '4-2, 4-3, 4-20 to 4-22, 4-24 to 4-26, 4-34 to 4-37, 4-40', LOW + ' in the East Kootenay Trench'), ('wolf', R7B, LOW), ('coyote', R7B, LOW),
    ('Columbian ground squirrel', R4 + ', 3-12 to 3-44, 5-1 to 5-15, 7-2 to 7-58', PRIVATE), ('raven', '5-1 to 5-15, 7-20 to 7-46', PRIVATE),
    ('mountain goat', '4-30, 4-37, 4-39', 'Only part of this unit is open'), ('mountain goat', '6-9, 6-14', 'Some dates cover only part of this unit'), ('turkey', '4-7 to 4-9, 4-14 to 4-18', 'December is private land only'),
    ('snipe', '2-4', 'No open season on the Boundary Bay foreshore'), ('Canada and cackling geese', '2-4', 'The February and March season does not apply within 100 m of a dyke in Delta, other than Westham Island'),
    *((b, '7-33', 'Part of the Peace River is closed to waterfowl hunting. Check the rulebook maps') for b in ('ducks', 'coots', 'snipe', 'white-fronted geese', "snow and Ross's geese", 'Canada and cackling geese')),
]
CLASSES = {'spike': 'Spike-fork bulls (2 points or fewer on one antler)', 'palm': 'Bulls with a spike-fork antler, a tripalm or 10 points'}
CHECK_MAPS = {'moose', 'mountain goat', 'mountain sheep', 'black bear', 'sharp-tailed grouse', 'elk'}
def label(c):
    c = CLASSES.get(c, c); c = re.sub(r';|\(youth season\)', '', c, flags=re.I).strip()
    c = re.sub(r'\(2 pt\.\)', '(2 points or fewer on one antler)', c); c = re.sub(r'\((\d) pt\.(?: or better)?\)', r'with \1 points or more on one antler', c); return c[:1].upper() + c[1:]
def law():
    rows, seen = [], []
    for n in range(1, 9):
        cur, tab = table(n + 1); seen.append(cur)
        for item, species, where, when, bag in tab:
            ns, us = names(species), units(where)
            if not ns or not us: raise SystemExit(f'Not understood: {n} {item} {species} {where}')
            parts = [(us & units(R7A), 'youth'), (us - units(R7A), 'all')] if (n, item) == (7, '13') else [(us, WHO_ROW.get((n, item), 'all'))]
            m = re.match(r'(?:MULE \(Black-tailed\) DEER|WHITE-TAILED DEER|ELK|MOOSE|MOUNTAIN SHEEP)\b(.*)', species); cls = CLASS_ROW.get((n, item)) or (m[1].strip(' ;') if m else '')
            if ns == ['turkey']: cls = 'Bearded' if 'BEARDED' in species else 'Any turkey'
            if ns == ['fallow deer']: cls = 'Either sex'
            if 'Cocks' in species: cls = 'Cocks'
            note = []
            if re.search('Zone|portion', where): note = ['Some of these units are only partly open. Check the rulebook maps']
            elif '**' in where and CHECK_MAPS & set(ns) and (ns, n) != (['black bear'], 2): note = ['Some areas are closed or have extra rules. Check the rulebook maps']
            if (n, item) in NO_LIMIT: bag = ''; note = note + ['Check the rulebook for the limit']
            if (n, item) == (6, '29'): parts = [(us - {612, 613}, 'all'), (us & {612, 613}, 'all')]  # Part 3 gives 6-12 and 6-13 half the limit
            for u, who in parts:
                for sp in ns: rows.append(dict(sp=sp, cls=cls, who='youth' if who == 'senior' else who, senior=who == 'senior', u=u, r=ranges(DATES_ROW.get((n, item), when)), bag='5(15)' if u == {612, 613} and (n, item) == (6, '29') else bag, note=note, region=n))
    for t in TEXT:
        for sp in names(t[0]): rows.append(dict(sp=sp, cls=t[1], who=t[2], senior=False, u=units(t[3]), r=ranges(t[4]), bag='', note=list(t[5:]), region=int(t[3][0])))
    return seen, rows

# ---------- the rulebook, for checking only ----------
FILES = [('1-vancouver-island', [3]), ('2-lower-mainland', [3]), ('3-thompson', [3]), ('4-kootenay', [4, 5]), ('5-cariboo', [3]), ('6-skeena', [3, 4]), ('7a-omineca', [3]), ('7b-peace', [3, 4]), ('8-okanagan', [3])]
# Rows whose text wraps over several lines, as (file, page): groups of line positions that make one row.
WRAP = {('1-vancouver-island', 3): [[117, 118], [146, 147], [149, 150]], ('3-thompson', 3): [[32, 34, 33], [37, 39, 38]], ('4-kootenay', 4): [[112, 113]], ('6-skeena', 3): [[58, 59, 61], [66, 67, 69], [133, 134]],
    ('7a-omineca', 3): [[18, 20, 19], [28, 30, 29], [32, 35, 33]],
    ('7b-peace', 3): [[36, 38, 37], [41, 44, 43], [47, 49, 48], [52, 54, 53], [57, 59, 58], [68, 70, 71], [74, 76, 75], [104, 107, 105], [109, 112, 110], [114, 117, 115], [171, 172]]}
# Labels printed in the middle of their rows, so the row just above belongs to them too.
CENTRED = {('4-kootenay', 4): [111], ('6-skeena', 4): [46, 52, 67, 73, 79], ('8-okanagan', 3): [158]}
def book():
    rows, odd = [], []
    for f, pages in FILES:
        for p in pages:
            L = collections.defaultdict(list)
            for w in pymupdf.open(f'{BOOK}/{f}.pdf')[p - 1].get_text('words'): L[round((w[1] + w[3]) / 2 / 4)].append(w)
            for k in L: L[k].sort()
            for g in WRAP.get((f, p), []):
                L[g[0]] = [w for k in g for w in L.get(k, [])]
                for k in g[1:]: L.pop(k, None)
            on, sp = False, []
            for k in sorted(L):
                r = L[k]; s = ' '.join(w[4] for w in r)
                if s.startswith('SPECIES'): on = True; continue
                if not on: continue
                if 'Regulations Synopsis' in s or re.match(r'Map [A-H]\d', s): break
                if '(MU' in s: continue
                lab = ' '.join(w[4] for w in r if w[0] < 135 and not re.search(r'\d-\d', w[4])); u = units(re.sub(r'\([^)]*Windy[^)]*\)', '', s)); d = []
                if len(re.findall(r'\b[a-z]{3,}\b', re.sub('no closed season|bow only|youth only', '', s, flags=re.I))) > 5: continue  # a footnote
                new = names(lab) if re.match('[A-Z&]{2,}|&', lab) else []
                if new and not u and re.match('&|RUFFED|SPRUCE', lab):
                    i = len(rows)
                    while i and rows[i - 1][0] == tuple(sp): i -= 1; rows[i] = (tuple(sp + new),) + rows[i][1:]
                    sp = sp + new
                elif new: sp = new
                if re.search(DATE + r'\s*[-–]', s) or re.search('no closed', s, re.I): d = ranges(s.replace(';', ' '))
                if new and k in CENTRED.get((f, p), []): rows[-1] = (tuple(new),) + rows[-1][1:]
                if not (u and d):
                    if u or d: odd.append((f, p, k, s[:110]))
                    continue
                y, b = bool(re.search('Youth', s)), bool(re.search('Bow Only', s))
                if 'deer' in str(sp) or 'elk' in sp: s += ' ' + ' '.join(w[4] for j in (k - 1, k + 1) for w in L.get(j, []) if not any(x[4][:1].isdigit() and '-' in x[4] for x in L.get(j, [])))  # the class can sit a hair above or below
                cls = re.search('(Either [Ss]ex|Antlerless|4 Point Bucks|Bucks|Spike-fork|[36] Point Bulls|Bulls|Bearded|Any [Tt]urkey)', s)
                rows.append((tuple(sp), cls[1] if cls else '', 'youth bow' if y and b else 'youth' if y else 'bow' if b else 'all', u, d, s))
    return rows, odd

# ---------- put together ----------
seen, rows = law(); REAL = set().union(*(r['u'] for r in rows)) - units('3-21 to 3-25, 4-10 to 4-13')  # numbers inside the law's ranges that are not units
for r in rows: r['u'] &= REAL
bk, odd = book(); final = [(sp, c, w, u, d) for sps, c, w, u, d, _ in bk for sp in sps]
# The rulebook gives these as maps or footnotes instead of table rows.
isle = units('1-1, 1-2, 1-4 to 1-6, 1-15')
final += [('mule deer', 'Antlerless', 'all', isle, [(910, 1210)]), ('mule deer', 'Antlerless', 'bow', isle - {115}, [(825, 909)]), ('moose', 'Bulls', 'all', {602}, [(1020, 1115)]), ('mountain goat', '', 'bow', {608}, [(815, 1019)])]
mine, theirs = allowed((r['sp'], r['cls'], r['who'], r['u'], r['r']) for r in rows), allowed(final)
pairs = set(mine) | set(theirs); differ = collections.defaultdict(set)
for sp, u in pairs:
    if mine.get((sp, u)) != theirs.get((sp, u)): differ[sp].add(u)
if REPORT:
    print('law current to', seen); print('rulebook rows', len(bk), 'law rows', len(rows), 'units', len(REAL)); print(*odd, sep='\n')
    print(f'{len(pairs) - sum(map(len, differ.values()))} of {len(pairs)} animal and unit pairs agree')
    def show(x):
        g = collections.defaultdict(list)
        for w, c, d in x: g[w, c].append((d, d))
        return [(*k, *join(v)) for k, v in sorted(g.items())][:4]
    same = collections.defaultdict(list)
    for sp, us in sorted(differ.items()):
        for u in sorted(us): a, b = mine.get((sp, u), set()), theirs.get((sp, u), set()); same[sp, str(show(a - b)), str(show(b - a))].append(f'{u // 100}-{u % 100}')
    for (sp, a, b), us in same.items(): print(' ', sp, ' '.join(us), '| law only', a, '| book only', b)

KIND = {'bow': 'bow', 'youth': 'youth', 'youth bow': 'youth bow', 'all': 'general'}
def limit(r):
    """Daily and possession limits for birds and small game, season limits for the rest."""
    bag = r['bag'].replace('*', '').replace(';', '').strip()
    if not bag: return {}
    if bag == 'NBL': return {'lim': 'No bag limit'}
    m = re.fullmatch(r'(\d+) ?\((\d+)\)', bag)
    if 'deer' in r['sp'] or r['sp'] == 'turkey': return {}  # shared limits, so one number would mislead
    if m: return {'day': m[1], 'pos': m[2]}
    return {'day': bag.split()[0]} if 'per day' in bag else {'lim': f'Season limit {bag}'}
out = []
for r in rows:
    groups = collections.defaultdict(list)
    for u in sorted(r['u'] - differ[r['sp']]):
        n = list(r['note']) + [t for sp, w, t in NOTES if sp == r['sp'] and u in units(w)]
        if r['senior']: n += ['Also open to hunters 65 and over', PART + 'the area mapped in the rulebook']
        if r['sp'] in GROUSE and r['region'] != 1: n.append('Blue, spruce and ruffed grouse count together toward the limit')
        groups[tuple(n)].append(u)
    for n, g in groups.items():
        for d in r['r']: out.append({'s': r['sp'][:1].upper() + r['sp'][1:], 't': label(r['cls']), 'k': KIND[r['who']], 'd': list(d), 'u': g, **limit(r), **({'n': list(n)} if n else {})})
out.sort(key=lambda r: (r['s'], r['k'], r['d'], r['u']))
oldest = min(seen, key=lambda s: datetime.datetime.strptime(s, '%B %d, %Y'))
json.dump({'law': 'Hunting Regulation, B.C. Reg. 190/84, Schedules 1 to 8', 'current': oldest, 'checked': datetime.date.today().isoformat(), 'until': '2027-06-30',
    'changed': [{'s': s[:1].upper() + s[1:], 'u': sorted(u)} for s, u in sorted(differ.items()) if u], 'rows': out}, open('public/data/seasons_bc.json', 'w', encoding='utf8'), ensure_ascii=False, separators=(',', ':'))
print(len(out), 'seasons written')
