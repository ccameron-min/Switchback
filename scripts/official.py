"""Saves official trails that OpenStreetMap doesn't have into public/data/official.json, so they show and route with no signal.

  python scripts/official.py [CACHE_FOLDER]     Needs numpy and shapely. Run scripts/network.py first: a trail counts as missing
                                                when the network in public/net has nothing beside it.

Sources: BC recreation trails, Alberta provincial trails and Parks Canada trails, and for BC provincial parks, which publish no trail
lines of their own, the federal 1:50,000 topographic maps and BC historic trails. All under open government licences.
Each feature: n name, s source, y year of the topographic map data, u use when the name says it, r reserved only, x seasons with limits,
j positions along the line that cross a mapped road or trail (its ends always count). src/official.ts reads it.
"""
import gzip, io, json, math, re, struct, sys, time, urllib.parse, urllib.request, zipfile
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from pathlib import Path
import numpy as np
import shapely
from shapely import STRtree
from shapely.geometry import LineString, MultiLineString, Point, Polygon
from shapely.ops import linemerge

ROOT = Path(__file__).resolve().parent.parent
SOURCES = {
    'bc': ('https://maps.gov.bc.ca/arcgis/rest/services/whse/bcgw_pub_whse_forest_tenure/MapServer/3', "LIFE_CYCLE_STATUS_CODE='ACTIVE'", 'PROJECT_NAME,PROJECT_TYPE', None, 11000),
    'ab': ('https://geospatial.alberta.ca/mimas/rest/services/recreation/alberta_designated_and_provincial_trails/FeatureServer/1', '1=1', 'name', None, 3800),
    'pc': ('https://services2.arcgis.com/wCOMu5IS7YdSyPNx/arcgis/rest/services/vw_Trails_Sentiers_APCA_V2_FGP/FeatureServer/0', '1=1',
           'Name_Official_e,Label_e_5k_less,Restr_Win_Hiv_Interd,Restr_Spr_Prin_Interd,Restr_Sum_Ete_Interd,Restr_Aut_Interd', '-139.1,48.2,-109.9,60.1', 1100),
}
# only used in BC provincial parks, conservancies and protected areas, and up to 5 km outside where the same trail leads out to a road
APPROACH = 5000
CANVEC = 'https://ftp.maps.canada.ca/pub/nrcan_rncan/vector/canvec/shp/Transport/canvec_50K_BC_Transport_shp.zip'
HISTORIC = ('https://maps.gov.bc.ca/arcgis/rest/services/whse/bcgw_pub_whse_human_cultural_economic/MapServer/60', '1=1', 'LEGAL_TRAIL_NAME,LOCAL_SECTION_NAME', None, 200)
PARKS = 'https://maps-cartes.ec.gc.ca/arcgis/rest/services/CWS_SCF/CPCAD/MapServer/0'
PARK_TYPES = "'A - Park','B - Park','C - Park','Recreation Area','Protected Area','Conservancy'"
KEEP_OUT = r'(?i)white pelican|khutzeymateen|tzim-a-deen'   # closed to visitors for much of the year, or by permit only, to protect wildlife
ORDER = ('pc', 'bc', 'ab', 'hi', 'nr')     # where two run together, the first is kept
STEP, NEAR, FAR, SHORT = 10, 35, 60, 200   # metres: spacing of checks, beside a mapped way, clearly apart from it, shortest piece worth keeping
MERGE, SNAP = 15, 25                       # metres: two official lines this close are one trail; ends this close to another trail meet it

# Lambert conformal conic on a sphere: true to about 1% across both provinces, so plain metres work everywhere
R, P1, P2, L0 = 6371000, math.radians(50), math.radians(58), math.radians(-120)
_t = lambda p: np.tan(math.pi / 4 + p / 2)
N = math.log(math.cos(P1) / math.cos(P2)) / math.log(_t(P2) / _t(P1)); F = math.cos(P1) * _t(P1) ** N / N
def fwd(c):
    c = np.radians(np.asarray(c, float)); r = R * F / _t(c[:, 1]) ** N; a = N * (c[:, 0] - L0); return np.column_stack([r * np.sin(a), -r * np.cos(a)])
def inv(c):
    c = np.asarray(c, float); r = np.hypot(c[:, 0], c[:, 1]); a = np.arctan2(c[:, 0], -c[:, 1]); return np.degrees(np.column_stack([L0 + a / N, 2 * np.arctan((R * F / r) ** (1 / N)) - math.pi / 2]))

def get(url, q):
    for k in range(5):
        try:
            with urllib.request.urlopen(urllib.request.Request(url + '/query?' + urllib.parse.urlencode({'f': 'json', **q}), headers={'User-Agent': 'switchback-maps-build/1.0'}), timeout=60) as r: j = json.load(r)
            if 'error' in j: raise RuntimeError(j['error'])
            return j
        except Exception as e: err = e; time.sleep(2 + 3 * k)
    raise err
def fetch(item):
    s, (url, where, fields, box, least) = item; q = {'where': where}
    if box: q |= {'geometry': box, 'geometryType': 'esriGeometryEnvelope', 'inSR': 4326, 'spatialRel': 'esriSpatialRelIntersects'}
    j = get(url, {**q, 'returnIdsOnly': 'true'}); ids, key, out = sorted(j['objectIds']), j['objectIdFieldName'], []
    for i in range(0, len(ids), 800):
        part = ids[i:i + 800]; j = get(url, {**q, 'where': f'({where}) AND {key}>={part[0]} AND {key}<={part[-1]}', 'outFields': fields, 'outSR': 4326, 'geometryPrecision': 5, 'maxAllowableOffset': .00003})
        if j.get('exceededTransferLimit'): raise RuntimeError(f'{s}: a page was cut short')
        out += [(f['attributes'], f['geometry']['paths']) for f in j['features'] if (f.get('geometry') or {}).get('paths')]
    if len(out) < max(least, len(ids) * .98): raise RuntimeError(f'{s}: only {len(out)} of {len(ids)} came back')
    return s, out

class Remote(io.RawIOBase):
    """Reads parts of a file on a server, so a few MB of a large zip are enough."""
    def __init__(self, url):
        self.url, self.at = url, 0
        with urllib.request.urlopen(urllib.request.Request(url, method='HEAD'), timeout=60) as r: self.size = int(r.headers['Content-Length'])
    def readable(self): return True
    def seekable(self): return True
    def tell(self): return self.at
    def seek(self, o, w=0): self.at = o + (0, self.at, self.size)[w]; return self.at
    def readinto(self, b):
        if self.at >= self.size: return 0
        with urllib.request.urlopen(urllib.request.Request(self.url, headers={'Range': f'bytes={self.at}-{min(self.at + len(b), self.size) - 1}'}), timeout=60) as r: d = r.read(len(b))
        b[:len(d)] = d; self.at += len(d); return len(d)
def canvec():
    """Trails on the federal topographic maps, as (year, line)."""
    with zipfile.ZipFile(io.BufferedReader(Remote(CANVEC), 1 << 22)) as z: name = next(n for n in z.namelist() if n.endswith('/trail_1.shp')); shp, dbf = z.read(name), z.read(name[:-3] + 'dbf')
    head, size = struct.unpack('<HH', dbf[8:12]); at, years, out = 1, None, []
    for i in range(32, head - 1, 32):
        if dbf[i:i + 11].split(b'\0')[0] == b'datemin': years = at, dbf[i + 16]
        at += dbf[i + 16]
    p = 100
    while p < len(shp):
        n, words = struct.unpack('>ii', shp[p:p + 8]); b = shp[p + 8:p + 8 + words * 2]; p += 8 + words * 2
        if not struct.unpack('<i', b[:4])[0]: continue
        parts, pts = struct.unpack('<ii', b[36:44]); cut = [*struct.unpack(f'<{parts}i', b[44:44 + 4 * parts]), pts]; xy = np.frombuffer(b, '<f8', 2 * pts, 44 + 4 * parts).reshape(-1, 2); r = head + size * (n - 1) + years[0]
        out += [(int(dbf[r:r + 4]), LineString(fwd(xy[i:j]))) for i, j in zip(cut, cut[1:]) if j - i > 1]
    if len(out) < 15000: raise RuntimeError(f'only {len(out)} topographic trails')
    return out
def parks():
    """BC's parks, and the ones to leave out."""
    q = {'where': f'LOC=2 AND TYPE_E IN ({PARK_TYPES}) AND OWNER_E=\'Government of British Columbia\''}; j = get(PARKS, {**q, 'returnIdsOnly': 'true'}); ids, key, out, shut = sorted(j['objectIds']), j['objectIdFieldName'], [], []
    def page(i): part = ids[i:i + 100]; j = get(PARKS, {'where': f"({q['where']}) AND {key}>={part[0]} AND {key}<={part[-1]}", 'outFields': 'NAME_E', 'outSR': 4326, 'geometryPrecision': 5, 'maxAllowableOffset': .0002}); return j['features']
    with ThreadPoolExecutor(6) as ex:
        for f in (f for l in ex.map(page, range(0, len(ids), 100)) for f in l):
            rings = [fwd(r) for r in f['geometry']['rings'] if len(r) > 3]; hole = [bool(shapely.is_ccw(shapely.linearrings(r))) for r in rings]; g = [shapely.union_all([shapely.make_valid(Polygon(r)) for r, h in zip(rings, hole) if h == k]) for k in (False, True)]
            (shut if re.search(KEEP_OUT, f['attributes']['NAME_E'] or '') else out).append(g[0].difference(g[1]))
    if len(out) < 900 or not shut: raise RuntimeError(f'only {len(out)} parks, {len(shut)} left out')
    return out, shapely.union_all(shut)
def in_parks():
    """The older sources, cut to BC provincial parks. Same form as fetch."""
    with ThreadPoolExecutor(3) as ex: topo, areas, old = ex.submit(canvec), ex.submit(parks), ex.submit(fetch, ('hi', HISTORIC)); topo, (areas, shut), old = topo.result(), areas.result(), old.result()[1]
    lines = [('nr', {'y': y}, l) for y, l in topo] + [('hi', {'name': a.get('LEGAL_TRAIL_NAME') or a.get('LOCAL_SECTION_NAME')}, LineString(fwd(c))) for a, paths in old for c in paths if len(c) > 1]
    # lines that share an end are one trail system: all of it counts when any of it is in a park
    up, at = list(range(len(lines))), {}
    def top(i):
        while up[i] != i: up[i] = up[up[i]]; i = up[i]
        return i
    for i, (s, _, l) in enumerate(lines):
        for q in (l.coords[0], l.coords[-1]): up[top(i)] = top(at.setdefault((s, round(q[0]), round(q[1])), i))
    G, T, out = [l for *_, l in lines], STRtree(areas), {'hi': [], 'nr': []}; hits = defaultdict(list); [hits[int(i)].append(int(k)) for i, k in zip(*T.query(G, predicate='intersects'))]; inside = {top(i) for i in hits}
    near = [i for i in range(len(lines)) if i not in hits and lines[i][0] == 'nr' and top(i) in inside]; near = {near[k] for k in T.query([G[i] for i in near], predicate='dwithin', distance=APPROACH)[0].tolist()}
    for i, (s, a, l) in enumerate(lines):
        if i not in hits and i not in near: continue
        # historic trails run for hundreds of km, so only their stretches in parks count
        x = l.intersection(shapely.union_all([areas[k] for k in hits[i]])) if s == 'hi' else l
        x = x.difference(shut) if x.intersects(shut) else x; x = linemerge(x) if x.geom_type == 'MultiLineString' else x
        paths = [np.round(inv(shapely.get_coordinates(g)), 6).tolist() for g in getattr(x, 'geoms', [x]) if g.geom_type == 'LineString' and g.length > 1]
        if paths: out[s].append((a, paths))
    return out

def use(name):
    """What a trail is for, but only when its name says so."""
    n = name.lower()
    motor = re.search(r'motorcycle|\bmoto\b|motor ?bike|motori[sz]ed|dirt ?bike|\borv\b|\bohv\b|\batvs?\b|\bquads?\b', n) and not re.search(r'non[- ]?motori', n)
    if motor: return 'moto' if re.search(r'motorcycle|\bmoto\b|motor ?bike|dirt ?bike', n) and not re.search(r'\borv\b|\bohv\b|\batvs?\b|\bquads?\b', n) else 'ohv'
    if re.search(r'snow ?mobile|snow ?mobiling|\bsled(ding|ders?)?\b|polar cats|snow ?riders|sno[- ]drifters', n): return 'sled'
    if re.search(r'snow ?shoe', n) and not re.search(r'\bski\b|\bx-?c\b', n): return 'snowshoe'
    if re.search(r'cross[- ]?country|\bx-?c\b|nordic|\bski (trails?|area|club|loops?|touring|route)|\bskiing\b|\bski$|biathlon', n) and not re.search(r'bik|\bmtb\b|equestrian|hik', n): return 'ski'
    if re.search(r'\bwinter (trails?|route)|\bsnow trail', n): return 'winter'
    if re.search(r'equestrian|equine|(?<!iron )(?<!crazy )\bhorse$|\bhorse (trails?|riding|camp)|horsem[ae]n', n): return 'horse'
    if re.search(r'mountain bik|\bmtn\.? bik|\bmt\.? bik|\bmtb\b|\bbik(e|ing)\b', n): return 'bike'
    return None
def tidy(n):
    n = re.sub(r'^UNDEFINED \((.*)\)$', lambda m: m[1][0].upper() + m[1][1:], re.sub(r'\s+', ' ', n or '').strip(' -'))
    if not re.search('[A-Za-z0-9]', n) or re.fullmatch(r'(?i)(unnamed|unknown|n/?a|none|tbd|null)( trail)?', n): return None
    if len(n) > 4 and n == n.upper(): n = re.sub(r"[A-Z][A-Z']+", lambda m: m[0] if m[0] in ('ATV', 'OHV', 'ORV', 'KVR', 'TCT', 'XC', 'PLUZ', 'BC') else m[0].capitalize(), n)
    return re.sub(r'\bMc([a-z])', lambda m: 'Mc' + m[1].upper(), n)
def props(s, a):
    n = tidy({'bc': a.get('PROJECT_NAME'), 'ab': a.get('name'), 'pc': a.get('Name_Official_e') or a.get('Label_e_5k_less'), 'hi': a.get('name'), 'nr': None}[s]); p = {'s': s}
    if a.get('y'): p['y'] = a['y']
    if n: p['n'] = n
    if n and use(n): p['u'] = use(n)
    if s == 'bc' and 'reserve' in (a.get('PROJECT_TYPE') or '').lower(): p['r'] = 1
    if s == 'pc':
        x = ''.join(k for k, f in (('w', 'Win_Hiv'), ('s', 'Spr_Prin'), ('u', 'Sum_Ete'), ('f', 'Aut')) if a.get(f'Restr_{f}_Interd') == 1)
        if x == 'wsuf': return None
        if x: p['x'] = x
    return p

def unpack(path):
    """The ways in one square of public/net, as lists of positions. The layout is described in scripts/network.py."""
    d = gzip.decompress(Path(path).read_bytes()); hn = struct.unpack('<I', d[:4])[0]; h = json.loads(d[4:4 + hn]); at = 4 + hn; X, Y, x, y, out = [], [], 0, 0, []
    def u():
        nonlocal at; v = s = 0
        while True:
            c = d[at]; at += 1; v |= (c & 127) << s; s += 7
            if c < 128: return v
    def z(): v = u(); return -(v + 1) // 2 if v & 1 else v // 2
    for _ in range(h['ways']):
        u(); t = h['tags'][u()]; u(); pts = []
        for _ in range(u()):
            b = u()
            if b: pts.append(len(X) - b); continue
            x += z(); y += z(); f = u()
            if f & 1: z()
            X.append(x / 1e5); Y.append(y / 1e5); pts.append(len(X) - 1)
        if t.get('highway') and len(pts) > 1: out.append([(X[i], Y[i]) for i in pts])
    return out
def beside(job):
    """How far each position is from the nearest mapped way, up to 500 m."""
    files, pts = job; lines = [LineString(fwd(w)) for f in files for w in unpack(f)]; d = np.full(len(pts), 500.)
    if lines: i, v = STRtree(lines).query_nearest(shapely.points(pts), max_distance=500, return_distance=True, all_matches=False); d[i[0]] = v
    return d
def square(lon, lat):
    r = np.radians(lat); return np.floor((lon + 180) / 360 * 512).astype(int), np.floor((1 - np.arcsinh(np.tan(r)) / math.pi) / 2 * 512).astype(int)
def distances(lines):
    """Checks every line each 10 m. Returns positions and distances per line."""
    dense = [shapely.get_coordinates(shapely.segmentize(l, STEP)) for l in lines]; n = np.array([len(d) for d in dense]); P = np.vstack(dense); g = inv(P); sx, sy = square(g[:, 0], g[:, 1]); by = defaultdict(list)
    o = np.lexsort((sy, sx)); k = sx[o] * 1000 + sy[o]; cut = np.flatnonzero(np.diff(k)) + 1
    for part in np.split(o, cut): by[int(sx[part[0]]), int(sy[part[0]])] = part
    net = ROOT / 'public/net'; jobs = []
    # a way just over the edge of a square is only in the next one, so neighbours count when the line comes close to them
    for (x, y), part in by.items():
        want = {(x, y)}
        for dx, dy in ((.003, 0), (-.003, 0), (0, .002), (0, -.002)): a, b = square(g[part, 0] + dx, g[part, 1] + dy); want |= set(zip(a.tolist(), b.tolist()))
        jobs.append(([str(f) for q in want if (f := net / f'{q[0]}-{q[1]}.bin').exists()], P[part]))
    D = np.empty(len(P)); order = sorted(range(len(jobs)), key=lambda i: -sum(Path(f).stat().st_size for f in jobs[i][0])); parts = list(by.values())
    with ProcessPoolExecutor(16) as ex:
        for i, d in zip(order, ex.map(beside, [jobs[i] for i in order])): D[parts[i]] = d
    e = np.cumsum(n); return [(P[b - m:b], D[b - m:b]) for m, b in zip(n, e)]

def runs(c, d, old=False):
    """The stretches of one line with nothing mapped beside them, each reaching back to the mapped way it leaves, with the points where it crosses others.
    Lines from old maps can be well off, so one of those has to be clearly somewhere else."""
    along = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(c, axis=0).T))]); near = d <= NEAR; out = []; i = 0; n = len(d); spans = []
    while i < n:
        if near[i]: i += 1; continue
        j = i
        while j + 1 < n and not near[j + 1]: j += 1
        spans.append([i, j]); i = j + 1
    joined = []
    for a, b in spans:
        if joined and along[a] - along[joined[-1][1]] < 120: joined[-1][2].append((joined[-1][1], a)); joined[-1][1] = b   # it only crosses something
        else: joined.append([a, b, []])
    for a, b, cross in joined:
        lo, hi = max(0, a - 1), min(n - 1, b + 1); top = d[a:b + 1].max(); size = along[hi] - along[lo]
        # the same trail drawn a little differently leaves and comes back without ever getting far
        if top <= FAR or size < SHORT or (top < (250 if old else 100) and near[lo] and near[hi]): continue
        if old and np.median(d[a:b + 1]) < 120: continue
        marks = [x + int(np.argmin(d[x:y + 1])) for x, y in cross]; out.append((c[lo:hi + 1], [c[m] for m in marks]))
    return out
def slim(c, keep):
    """Drops the extra points added for checking, but not the marks."""
    must = {0, len(c) - 1} | {i for i, p in enumerate(c) if (p[0], p[1]) in keep}; cut = sorted(must); out = []
    for a, b in zip(cut, cut[1:]): out += list(shapely.get_coordinates(LineString(c[a:b + 1]).simplify(1)))[:-1]
    return [tuple(p) for p in out] + [tuple(c[-1])]

def distinct(pieces):
    """Where two official lines run together, keeps one."""
    rank = {'pc': 0, 'bc': 1, 'ab': 1, 'hi': 2, 'nr': 3}; pieces.sort(key=lambda p: (rank[p[0]['s']], 'n' not in p[0], -p[1].length)); G = [p[1] for p in pieces]; T = STRtree(G); live = {}; out = []
    for i, (p, g, marks) in enumerate(pieces):
        wide = 60 if p['s'] == 'nr' else MERGE; close = [int(k) for k in T.query(g, predicate='dwithin', distance=wide) if k < i and k in live]; rest = g
        for k in close:
            for other in live[k]:
                same = rest.intersection(other.buffer(wide if p['s'] != pieces[k][0]['s'] else MERGE)); same = [q for q in getattr(same, 'geoms', [same]) if q.length > 80]
                if same: rest = rest.difference(shapely.union_all([q.buffer(.01) for q in same]))
        if rest is not g: rest = linemerge(rest) if rest.geom_type == 'MultiLineString' else rest
        keep = [q for q in getattr(rest, 'geoms', [rest]) if q.geom_type == 'LineString' and q.length > (SHORT if rest is not g else 0)]
        if keep: live[i] = keep; out += [[p, list(q.coords), marks] for q in keep]
    return out
def put(c, q):
    """Adds a point to a line where it belongs."""
    if q in c: return
    P = np.array(c); a, v = P[:-1], np.diff(P, axis=0); t = np.clip(((np.array(q) - a) * v).sum(1) / np.maximum((v * v).sum(1), 1e-9), 0, 1); c.insert(int(np.argmin(np.hypot(*(a + v * t[:, None] - q).T))) + 1, q)
def connect(pieces):
    """Gives official trails a shared point where they meet or cross."""
    G = [LineString(c) for _, c, _ in pieces]; T = STRtree(G); a, b = T.query(G, predicate='dwithin', distance=SNAP); met = 0
    add, moved = defaultdict(list), {}
    for i, k in zip(a.tolist(), b.tolist()):
        if i == k: continue
        for e in (0, -1):
            p = Point(pieces[i][1][e]); d = p.distance(G[k])
            if d > SNAP or (i, e) in moved and moved[i, e][0] <= d: continue
            f = G[k].project(p); q = 0 if f < SNAP else G[k].length if G[k].length - f < SNAP else f; tip = q != f and G[k].interpolate(q).distance(p) <= SNAP * 1.5
            # two loose ends: the later one moves to the earlier
            if tip and k > i: continue
            moved[i, e] = (d, k, tuple(G[k].coords[0 if q == 0 else -1]) if tip else tuple(G[k].interpolate(f).coords[0]))
        if i < k:
            x = G[i].intersection(G[k])
            for q in getattr(x, 'geoms', [x]):
                if q.geom_type == 'Point' and not q.is_empty: add[i].append((q.x, q.y)); add[k].append((q.x, q.y)); met += 1
    # an end that others moved to must stay where it is
    held = {m[2] for m in moved.values()}
    for (i, e), (_, k, q) in moved.items():
        c = pieces[i][1]
        if q == c[e]: met += 1; continue
        if c[e] in held: c.insert(0, q) if e == 0 else c.append(q)
        else: c[e] = q
        add[k].append(q); met += 1
    for k, l in add.items():
        for q in l: put(pieces[k][1], q)
    return met
def encode(c):
    """The same as encodeLine in src/geo.ts."""
    out, px, py = [], 0, 0
    def one(v):
        v = -v * 2 - 1 if v < 0 else v * 2
        while v >= 32: out.append(chr((32 | v & 31) + 63)); v >>= 5
        out.append(chr(v + 63))
    for x, y in c: one(x - px); one(y - py); px, py = x, y
    return ''.join(out)

def main():
    t0 = time.time(); say = lambda *a: print(*a, f'({time.time() - t0:.0f} s)', flush=True); cache = Path(sys.argv[1]) / 'official-raw.json' if len(sys.argv) > 1 else None
    if cache and cache.exists(): raw = json.loads(cache.read_text(encoding='utf8'))
    else:
        with ThreadPoolExecutor(3) as ex: raw = dict(ex.map(fetch, SOURCES.items()))
        raw['date'] = time.strftime('%Y-%m-%d')
    if 'nr' not in raw:
        raw |= in_parks()
        if cache: cache.write_text(json.dumps(raw), encoding='utf8')
    say('fetched', {s: len(raw[s]) for s in ORDER}); P, L = [], []
    for s in ORDER:
        for a, paths in raw[s]:
            p = props(s, a)
            if p: L += [LineString(fwd(c)) for c in paths if len(c) > 1]; P += [p] * sum(len(c) > 1 for c in paths)
    # many short lines of one trail: join them first, or each would be too short to matter
    by = defaultdict(list); [by[json.dumps(p, sort_keys=True)].append(l) for p, l in zip(P, L)]; P, L = [], []
    for k, l in by.items():
        m = linemerge(MultiLineString(l)) if len(l) > 1 else l[0]
        for g in getattr(m, 'geoms', [m]):
            if g.length: P.append(json.loads(k)); L.append(g)
    say('lines', len(L), f'{sum(l.length for l in L) / 1000:.0f} km'); pieces = []
    for p, (c, d) in zip(P, distances(L)):
        for q, marks in runs(c, d, p['s'] == 'nr'): m = {tuple(x) for x in marks}; pieces.append((p, LineString(slim(q, m)), m))
    say('missing pieces', len(pieces), f'{sum(p[1].length for p in pieces) / 1000:.0f} km')
    pieces = distinct(pieces); say('without repeats', len(pieces), f'{sum(LineString(p[1]).length for p in pieces) / 1000:.0f} km'); say('meeting points', connect(pieces))
    feats, km = [], Counter()
    for p, c, marks in pieces:
        r = np.round(inv(c) * 1e5).astype(int).tolist(); out, j = [], []
        for v, q in zip(r, c):
            if not out or v != out[-1]: out.append(v)
            if tuple(q) in marks and 0 < len(out) - 1: j.append(len(out) - 1)
        if len(out) < 2: continue
        j = sorted({x for x in j if x < len(out) - 1}); km[p['s'], p.get('u', '')] += LineString(c).length / 1000; feats.append({'p': {**p, **({'j': j} if j else {})}, 't': 'LineString', 'c': encode(out)})
    total = sum(km.values())
    if not 7000 < total < 16000: raise RuntimeError(f'{total:.0f} km is not what these sources normally add')
    text = json.dumps({'date': raw['date'], 'features': feats}, ensure_ascii=False, separators=(',', ':')); (ROOT / 'public/data/official.json').write_text(text, encoding='utf8')
    say(len(feats), 'trails', f'{total:.0f} km, {len(text.encode()) / 1e6:.2f} MB', {f'{s} {u}'.strip(): round(v) for (s, u), v in sorted(km.items())})

if __name__ == '__main__': main()
