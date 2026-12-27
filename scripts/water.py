"""Builds the paddling network that ships with the app: rivers, lines across lakes, and the trails that carry between them.

  python scripts/water.py FOLDER     FOLDER holds british-columbia.osm.pbf and alberta.osm.pbf from Geofabrik, or, for a
                                     test, Overpass answers (`out body geom`) named area-*.json. Run scripts/network.py first,
                                     because portages follow the trails in public/net. Needs numpy, scipy, shapely and osmium.

Writes public/water: one gzipped file per zoom 7 square, laid out like the trail network (src/routing/pack.ts), and index.json.
Rivers are cut into calm water and hazards. Lakes get lines along the shore and across, marked with how far out they go.
A portage is the shortest walk between two stretches of water that calm paddling doesn't already join.
"""
import glob, gzip, json, math, re, struct, sys, time
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
import numpy as np
import shapely
from shapely.geometry import LineString, MultiPolygon, Point, Polygon
from shapely.ops import polygonize, unary_union
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import dijkstra
from scipy.spatial import Delaunay, QhullError
sys.path.insert(0, str(Path(__file__).parent))
from network import SCALE, encode, thin

Z, REACH, CARRY, ROAD_CARRY = 7, 100, 5000, 2500           # metres from trail to water, longest carry, longest mostly on roads
ZONE = {'falls': 80, 'dam': 90, 'weir': 60, 'tunnel': 40, 'rapids': 35}   # how close to a hazard calm water stops
RANK = {'': 0, 'rapids': 1, 'tunnel': 2, 'weir': 3, 'dam': 4, 'falls': 5}
OPEN = [(150, ''), (300, '300'), (600, '600'), (1300, '1300')]            # farthest from shore on a lake crossing
CLOSED = re.compile(r'^(no|private)$')

# Lambert conformal conic in metres. Distances are right to within 1% over BC and Alberta.
_p1, _p2, _l0, _R = math.radians(50), math.radians(58.5), math.radians(-123), 6371008.8
_t = lambda p: np.tan(np.pi / 4 + p / 2)
_n = math.log(math.cos(_p1) / math.cos(_p2)) / math.log(_t(_p2) / _t(_p1)); _F = math.cos(_p1) * _t(_p1) ** _n / _n * _R; _r0 = _F / _t(math.radians(54)) ** _n
def fwd(ll):
    ll = np.asarray(ll, float); r = _F / _t(np.radians(ll[:, 1])) ** _n; a = _n * (np.radians(ll[:, 0]) - _l0); return np.column_stack([r * np.sin(a), _r0 - r * np.cos(a)])
def inv(xy):
    xy = np.asarray(xy, float); r = np.hypot(xy[:, 0], _r0 - xy[:, 1]); a = np.arctan2(xy[:, 0], _r0 - xy[:, 1]); return np.column_stack([np.degrees(a / _n + _l0), np.degrees(2 * np.arctan((_F / r) ** (1 / _n)) - np.pi / 2)])

# ---------- reading ----------
def hazard_kind(t):
    w = t.get('waterway', '')
    if t.get('natural') == 'beaver_dam' or re.search('beaver dam', t.get('name', ''), re.I): return None
    return 'falls' if w == 'waterfall' or t.get('natural') == 'waterfall' else 'dam' if w in ('dam', 'lock_gate') else w if w in ('rapids', 'weir') else None
def is_river(t, route=False):
    ok = any(re.match('^(yes|designated|permissive|put_in|portage)$', t.get(k, '')) for k in ('canoe', 'boat', 'kayak')) or route; w = t.get('waterway')
    if CLOSED.match(t.get('canoe', t.get('boat', t.get('access', '')))): return False
    return w == 'river' or (w in ('stream', 'canal', 'fairway', 'tidal_channel', 'link', 'flowline') and ok)
def is_carry(t): return t.get('portage', 'no') != 'no' or t.get('canoe') == 'portage' or ('highway' in t and re.search('portage', t.get('name', ''), re.I) is not None)
def grade(t): return next((g for g in (t.get('whitewater:rapid_grade'), t.get('whitewater:section_grade'), t.get('rapids')) if g and re.match(r'^[1-6IV][\dIV+\-; ]*$', g)), '')

class Raw:
    def __init__(self): self.rivers, self.lakes, self.hazards, self.carries, self.seen = [], [], [], set(), set()
    def way(self, i, t, ids, ll):
        if ('w', i) in self.seen: return
        self.seen.add(('w', i))
        if is_carry(t): self.carries.add(i)
        if len(ll) > 1 and is_river(t, i in self.carries): self.rivers.append((i, t, ids, fwd(ll)))
        k = hazard_kind(t)
        if k and ll: xy = fwd(ll); m = (xy.min(0) + xy.max(0)) / 2; self.hazards.append((k, *(LineString(xy).interpolate(.5, normalized=True).coords[0] if len(xy) > 1 and tuple(xy[0]) != tuple(xy[-1]) else m), float(np.hypot(*(xy.max(0) - xy.min(0)))) / 2, t.get('name', ''), grade(t)))
        if t.get('natural') == 'water' and len(ll) > 3 and ll[0] == ll[-1]: self.lake(i, t, [Polygon(fwd(ll))])
    def node(self, i, t, ll):
        k = hazard_kind(t)
        if k and ('n', i) not in self.seen: self.seen.add(('n', i)); self.hazards.append((k, *fwd([ll])[0], 0, t.get('name', ''), grade(t)))
    def lake(self, i, t, polys):
        if CLOSED.match(t.get('boat', t.get('canoe', t.get('access', '')))) or t.get('water') in ('wastewater', 'basin', 'pool', 'fountain', 'reflecting_pool', 'moat') or t.get('intermittent') == 'yes': return
        for p in polys:
            p = p if p.is_valid else shapely.make_valid(p)
            for q in getattr(p, 'geoms', [p]):
                if q.geom_type == 'Polygon' and q.area > 2e4: self.lakes.append((t.get('name', ''), t.get('water', ''), Polygon(q.exterior, [r for r in q.interiors if Polygon(r).area > 1e4])))

def read_json(files):
    r = Raw(); docs = [json.loads(Path(f).read_text(encoding='utf8'))['elements'] for f in files]
    for d in docs: r.carries.update(m['ref'] for e in d if e.get('tags', {}).get('route') == 'canoe' for m in e.get('members', []) if m['type'] == 'way')
    for d in docs:
        for e in d:
            t = e.get('tags', {})
            if e['type'] == 'node': r.node(e['id'], t, (e['lon'], e['lat']))
            elif e['type'] == 'way': r.way(e['id'], t, e['nodes'], [(p['lon'], p['lat']) for p in e['geometry']])
            elif t.get('natural') == 'water' and ('r', e['id']) not in r.seen:
                r.seen.add(('r', e['id'])); ring = {'outer': [], 'inner': []}
                for m in e['members']:
                    if m['type'] == 'way' and len(m.get('geometry') or []) > 1 and all(m['geometry']): ring['inner' if m['role'] == 'inner' else 'outer'].append(LineString(fwd([(p['lon'], p['lat']) for p in m['geometry']])))
                out, hole = (unary_union(list(polygonize(unary_union(ring[k])))) if ring[k] else Polygon() for k in ('outer', 'inner')); r.lake(e['id'], t, [out.difference(hole)])
    return r

def read_pbf(src):
    import osmium
    r = Raw(); src = str(src)
    for o in osmium.FileProcessor(src, osmium.osm.RELATION).with_filter(osmium.filter.TagFilter(('route', 'canoe'))): r.carries.update(m.ref for m in o.members if m.type == 'w')   # their creeks count as paddled
    for o in osmium.FileProcessor(src).with_locations().with_areas().with_filter(osmium.filter.KeyFilter('waterway', 'natural', 'portage', 'canoe', 'route', 'name')):
        t = {k: o.tags.get(k) for k in ('waterway', 'natural', 'water', 'name', 'highway', 'portage', 'canoe', 'boat', 'kayak', 'access', 'rapids', 'whitewater:rapid_grade', 'whitewater:section_grade', 'intermittent', 'tunnel', 'route') if k in o.tags}
        if o.is_node(): r.node(o.id, t, (o.location.lon, o.location.lat)) if hazard_kind(t) else None
        elif o.is_way():
            if not (is_carry(t) or is_river(t, o.id in r.carries) or hazard_kind(t)): continue
            pts = [(n.ref, n.location.lon, n.location.lat) for n in o.nodes if n.location.valid()]; r.way(o.id, {k: v for k, v in t.items() if k != 'natural'}, [p[0] for p in pts], [p[1:] for p in pts])
        elif o.is_area() and t.get('natural') == 'water':
            polys = []
            for ring in o.outer_rings():
                a = [(n.location.lon, n.location.lat) for n in ring if n.location.valid()]
                if len(a) > 3 and (max(p[0] for p in a) - min(p[0] for p in a) > .0015 or max(p[1] for p in a) - min(p[1] for p in a) > .001): polys.append(Polygon(fwd(a), [fwd(b) for b in ([(n.location.lon, n.location.lat) for n in h if n.location.valid()] for h in o.inner_rings(ring)) if len(b) > 3]))
            r.lake(o.id, t, polys)
    r.seen = set(); return r

# ---------- lakes ----------
def lake_lines(job):
    """Points and lines for paddling one lake: along the shore, and across where it isn't too far from land."""
    key, poly, ports = job; tol = min(60, max(12, math.sqrt(poly.area) / 60)); q = poly.simplify(tol)
    if q.geom_type != 'Polygon' or q.is_empty or not q.is_valid: q = poly
    pts, edges, slack = [], [], q.buffer(2); shapely.prepare(slack); step = 400 if poly.area < 5e7 else 800
    for ring in [q.exterior, *q.interiors]:
        r = shapely.segmentize(LineString(ring.coords), step); raw = np.array(r.coords)[:-1]; n = len(raw)
        if n < 3: continue
        d = np.roll(raw, -1, 0) - np.roll(raw, 1, 0); d /= np.maximum(np.hypot(*d.T), 1e-9)[:, None]; side = np.column_stack([-d[:, 1], d[:, 0]]); moved, todo = raw.copy(), np.ones(n, bool)
        for off in (35, 20, 10, 5):   # a little off the shore, where there is room for it
            for s in (1, -1):
                c = raw + side * off * s; good = todo & shapely.contains_xy(q, c) & (shapely.distance(q.boundary, shapely.points(c)) > off * .6) & shapely.covers(slack, shapely.linestrings(np.stack([raw, c], 1))); moved[good] = c[good]; todo &= ~good
        base = len(pts); pts += moved.tolist(); nxt = (np.arange(n) + 1) % n; ok = shapely.covers(slack, shapely.linestrings(np.stack([moved, moved[nxt]], 1)))
        for i in range(n):
            j = int(nxt[i])
            if ok[i]: edges.append((base + i, base + j))
            else: k = len(pts); pts += [raw[i].tolist(), raw[j].tolist()]; edges += [(base + i, k), (k, k + 1), (k + 1, base + j)]   # follow the shore itself
    m = len(pts)
    if m < 3: return key, None
    P = np.array(pts); shore = set(map(lambda e: (min(e), max(e)), edges))
    try: tri = Delaunay(P, qhull_options='QJ Qbb Qc').simplices; cand = np.unique(np.sort(np.vstack([tri[:, [0, 1]], tri[:, [1, 2]], tri[:, [0, 2]]]), 1), axis=0)
    except QhullError: cand = np.zeros((0, 2), int)
    cand = cand[np.hypot(*(P[cand[:, 0]] - P[cand[:, 1]]).T) < 6000]; cand = np.array([c for c in cand.tolist() if tuple(c) not in shore] or np.zeros((0, 2), int))
    if len(cand): cand = cand[shapely.covers(slack, shapely.linestrings(P[cand]))]
    allE = np.array([e for e in shore] + cand.tolist()); A, B = P[allE[:, 0]], P[allE[:, 1]]; line = shapely.boundary(q); shapely.prepare(line)
    far = np.max([shapely.distance(line, shapely.points(A + (B - A) * f)) for f in (.25, .5, .75)], axis=0); out = []
    for (a, b), f, is_shore in zip(allE.tolist(), far, [True] * len(shore) + [False] * len(cand)):
        o = next((k for lim, k in OPEN if f <= lim), None)
        if o is None and is_shore: o = '1300'
        if o is not None: out.append((a, b, o))
    wide = poly.buffer(tol + 5); shapely.prepare(wide); ends = []
    for p in ports:
        d = np.hypot(*(P - p).T); near = np.argsort(d)[:12]; see = [int(i) for i in near if shapely.covers(wide, LineString([p, P[i]]))][:3] or [int(near[0])]; k = len(pts); pts.append(list(p)); ends.append(k); out += [(k, i, '') for i in see]
    return key, (pts, out, ends)

# ---------- trails ----------
def unpack(path):
    """Reads one file of the trail network. Returns ways as (id, tags, points as whole numbers)."""
    d = gzip.decompress(Path(path).read_bytes()); hn = struct.unpack_from('<I', d)[0]; head = json.loads(d[4:4 + hn]); v = np.frombuffer(d, 'u1', offset=4 + hn); end = np.flatnonzero(v < 128); start = np.r_[0, end[:-1] + 1]
    size = end - start; val = np.zeros(len(end), 'i8')
    for k in range(int(size.max()) + 1): m = size >= k; val[m] |= (v[start[m] + k].astype('i8') & 127) << (7 * k)
    val = val.tolist(); at = 0; xs, ys, ways, wid, x, y = [], [], [], 0, 0, 0; z = lambda n: -(n + 1) // 2 if n & 1 else n // 2
    for _ in range(head['ways']):
        wid += val[at]; t, nm, c = val[at + 1:at + 4]; at += 4; p = []
        for _ in range(c):
            b = val[at]; at += 1
            if b: i = len(xs) - b; p.append((xs[i], ys[i])); continue
            x += z(val[at]); y += z(val[at + 1]); f = val[at + 2]; at += 3 + (f & 1); xs.append(x); ys.append(y); p.append((x, y))
        t = head['tags'][t]; ways.append((wid, {**t, 'name': head['names'][nm - 1][0]} if nm else t, p))
    return ways
def walk_factor(t):
    h = t.get('highway', '')
    if not h or re.match('motorway|trunk|via_ferrata', h) or CLOSED.match(t.get('foot', t.get('access', ''))): return 0
    if t.get('sac_scale', 'hiking') not in ('hiking', 'mountain_hiking'): return 0
    return 1 if re.match('path|footway|track|steps|bridleway|cycleway|pedestrian', h) else 1.4
def near_trails(job):
    """Trails in one square that pass close to water, or are mapped as portages."""
    path, carries, wkb = job; tree = shapely.STRtree(shapely.from_wkb(wkb)); keep = []
    for w in unpack(path):
        if walk_factor(w[1]) or w[0] in carries: keep.append(w)
    if not keep: return []
    keep = [w for w in keep if len(w[2]) > 1]; b = shapely.linestrings(fwd(np.array([q for w in keep for q in w[2]]) / SCALE), indices=np.repeat(np.arange(len(keep)), [len(w[2]) for w in keep])); hit = np.unique(tree.query(b, 'dwithin', distance=CARRY / 2 + 200)[0]); return [keep[i] for i in hit]

class UF(dict):
    def find(self, a):
        self.setdefault(a, a)
        while self[a] != a: self[a] = self[self[a]]; a = self[a]
        return a
    def join(self, a, b): self[self.find(a)] = self.find(b)

def cut_rivers(raw):
    """Rivers as pieces of calm water and pieces inside a hazard. Each is [tags, node keys, points]."""
    H = raw.hazards; pieces = []
    if not raw.rivers: return pieces
    lines = [LineString(r[3]) for r in raw.rivers]; tree = shapely.STRtree(lines); hits = defaultdict(list)
    if H:
        pt = shapely.points([(h[1], h[2]) for h in H]); hi, off = tree.query_nearest(pt, max_distance=90, all_matches=False, return_distance=True)
        for k, o in zip(hi[0].tolist(), off.tolist()):
            h = H[k]; R = max(ZONE[h[0]] + min(h[3], 1500), o + 30)
            for li in tree.query(pt[k], 'dwithin', distance=R).tolist(): hits[li].append((h[0], h[1], h[2], R, h[4], h[5]))
    for li, (wid, t, ids, xy) in enumerate(raw.rivers):
        base = {'water': 'river', **({'name': t['name']} if t.get('name') else {}), **({'intermittent': 'yes'} if t.get('intermittent') == 'yes' else {})}; hs = hits.get(li, [])
        if t.get('tunnel', 'no') != 'no': pieces.append([{**base, 'hz': 'tunnel'}, ids, xy]); continue
        if not hs: pieces.append([base, ids, xy]); continue
        seg = np.hypot(*np.diff(xy, axis=0).T); cum = np.r_[0, np.cumsum(seg)]; ss = np.unique(np.r_[np.arange(0, cum[-1], 10), cum]); sx = np.column_stack([np.interp(ss, cum, xy[:, 0]), np.interp(ss, cum, xy[:, 1])]); kind = np.zeros(len(ss), int); info = {}
        for hz, x, y, R, nm, g in hs:
            m = np.hypot(sx[:, 0] - x, sx[:, 1] - y) <= R; kind[m] = np.maximum(kind[m], RANK[hz]); info.setdefault((RANK[hz], nm, g), m)
        on = {round(float(s), 6): i for i, s in enumerate(cum)}; names = {v: k for k, v in RANK.items()}; a = 0
        for b in range(1, len(ss) + 1):
            if b < len(ss) and kind[b] == kind[a]: continue
            e = min(b, len(ss) - 1); k = names[int(kind[a])]; extra = {}
            if k:
                extra['hz'] = k
                for (rk, nm, g), m in info.items():
                    if RANK[k] == rk and m[a:b].any():
                        if nm: extra.setdefault('hzname', nm)
                        if g: extra.setdefault('grade', g)
            if e > a:
                q = [i for i in range(a, e + 1) if i in (a, e) or round(float(ss[i]), 6) in on]; pieces.append([{**base, **extra}, [ids[on[round(float(ss[i]), 6)]] if round(float(ss[i]), 6) in on else ('cut', wid, i) for i in q], sx[q]])
            a = e
            if b >= len(ss): break
    return pieces

def split_lakes(raw, pieces):
    """Decides which water is a lake, and cuts rivers off at its shore. Returns the lakes and, for each, where rivers reach it."""
    lakes, ports = [], []; haz = shapely.STRtree(shapely.points([(h[1], h[2]) for h in raw.hazards])) if raw.hazards else None; seen = set()
    lines = [LineString(p[2]) for p in pieces]; tree = shapely.STRtree(lines) if lines else None
    for name, kind, g in raw.lakes:
        k = (round(g.centroid.x), round(g.centroid.y), round(g.area))
        if k in seen: continue
        seen.add(k); inside = tree.query(g, 'intersects').tolist() if tree else []; run = sum(shapely.length(shapely.intersection(lines[i], g)) for i in inside); width, per = 2 * g.area / g.length, g.length
        riverish = kind in ('river', 'stream', 'canal', 'stream_pool', 'rapids') or (kind == '' and re.search(r'\b(River|Creek|Brook|Slough)\b', name) is not None)
        if run > .25 * per and (riverish or (kind not in ('lake', 'reservoir', 'pond', 'oxbow') and width < 250)): continue   # the river line already covers it
        parts = [g]
        for h in haz.query(g, 'dwithin', distance=30).tolist() if haz else []:
            H = raw.hazards[h]; R = ZONE[H[0]] + min(H[3], 1500); parts = [q for p in parts for q in getattr(p.difference(Point(H[1], H[2]).buffer(R)), 'geoms', [p.difference(Point(H[1], H[2]).buffer(R))]) if q.geom_type == 'Polygon' and q.area > 2e4]
        lakes += [(name, p) for p in parts]
    if not lakes: return lakes, [], pieces
    ltree = shapely.STRtree([l[1] for l in lakes]); ports = [[] for _ in lakes]; out = []
    for pi, (t, ids, xy) in enumerate(pieces):
        L = LineString(xy); todo = [(L, None, None)]; hit = ltree.query(L, 'intersects').tolist()
        if not hit: out.append([t, ids, xy]); continue
        # Break the line wherever it meets a shore, then drop the parts under a lake
        cuts = {0., L.length}
        for li in hit:
            x = shapely.intersection(L, lakes[li][1].boundary); cuts |= {L.project(Point(c)) for c in shapely.get_coordinates(x).tolist()}
        cuts = sorted(c for i, c in enumerate(sorted(cuts))); cum = np.r_[0, np.cumsum(np.hypot(*np.diff(xy, axis=0).T))]
        for a, b in zip(cuts, cuts[1:]):
            if b - a < 1: continue
            mid = L.interpolate((a + b) / 2)
            if any(lakes[li][1].contains(mid) for li in hit): continue
            idx = [i for i in range(len(cum)) if a + .5 < cum[i] < b - .5]; A, B = L.interpolate(a).coords[0], L.interpolate(b).coords[0]
            ka = ids[0] if a <= .01 else ('shore', pi, round(a, 1)); kb = ids[-1] if b >= L.length - .01 else ('shore', pi, round(b, 1))
            out.append([t, [ka, *[ids[i] for i in idx], kb], np.array([A, *[xy[i] for i in idx], B])])
            for key, p in ((ka, A), (kb, B)):
                for li in hit:
                    if lakes[li][1].distance(Point(p)) < 3: ports[li].append((key, p))
    ends = [(p[1][i], p[2][i]) for p in out for i in (0, -1)]   # rivers that stop just short of a lake
    for (key, p), li in ((ends[i], int(l)) for i, l in zip(*ltree.query(shapely.points([e[1] for e in ends]), 'dwithin', distance=60).tolist())) if ends else []: ports[li].append((key, tuple(p)))
    gs = [l[1] for l in lakes]   # big lakes are often drawn as several shapes that touch
    for i, j in zip(*ltree.query(gs, 'dwithin', distance=3).tolist()):
        if i >= j: continue
        edge = shapely.intersection(gs[i].buffer(4), gs[j].boundary); edge = shapely.line_merge(edge) if edge.geom_type == 'MultiLineString' else edge
        for n, g in enumerate(getattr(edge, 'geoms', [edge])):
            if g.length < 2: continue
            for m, at in enumerate(np.linspace(0, g.length, max(1, int(g.length // 300)) + 2)[1:-1]): p = g.interpolate(at).coords[0]; k = ('join', i, j, n, m); ports[i].append((k, p)); ports[j].append((k, p))
    return lakes, [list({k: (k, tuple(p)) for k, p in l}.values()) for l in ports], out

def build(raw, dest, net=Path('public/net')):
    t0 = time.time(); say = lambda *a: print(*a, f'{time.time() - t0:.0f} s', flush=True); use = defaultdict(int)
    pieces = cut_rivers(raw); lakes, ports, pieces = split_lakes(raw, pieces); say(f'{len(pieces):,} river pieces, {len(lakes):,} lakes, {len(raw.hazards):,} hazards,')
    uf, calm = UF(), [p for p in pieces if 'hz' not in p[0]]
    for t, ids, xy in calm: uf.join(ids[0], ids[-1]); [uf.join(ids[0], i) for i in ids[1:-1]]
    calm_nodes = {i for p in calm for i in p[1]}
    for li, l in enumerate(ports): uf.find(('L', li)); [uf.join(k, ('L', li)) for k, _ in l if k in calm_nodes or (isinstance(k, tuple) and k[0] == 'join')]
    water = [LineString(p[2]) for p in calm] + [l[1] for l in lakes]; label = [uf.find(p[1][0]) for p in calm] + [uf.find(('L', i)) for i in range(len(lakes))]; size = defaultdict(float)
    for g, l in zip(water, label): size[l] += g.length / (2 if g.geom_type == 'Polygon' else 1)
    comp = {l: i for i, l in enumerate(dict.fromkeys(label))}; lab = np.array([comp[l] for l in label]); say(f'{len(comp):,} separate waters,')
    # ---------- the walks between them
    tree = shapely.STRtree(water); simple = [g.simplify(20).wkb for g in water]; boxes = shapely.bounds(water); jobs = []; n9 = 2 ** 9
    for f in sorted(net.glob('*-*.bin')):
        x, y = map(int, f.stem.split('-')); lo = [x / n9 * 360 - 180, (x + 1) / n9 * 360 - 180]; la = [math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * v / n9)))) for v in (y + 1, y)]; c = fwd([(a, b) for a in lo for b in la]); lo2, hi2 = c.min(0) - 6000, c.max(0) + 6000
        hit = np.flatnonzero((boxes[:, 0] < hi2[0]) & (boxes[:, 2] > lo2[0]) & (boxes[:, 1] < hi2[1]) & (boxes[:, 3] > lo2[1]))
        if len(hit): jobs.append((str(f), raw.carries, [simple[i] for i in hit]))
    trails = {}
    with ProcessPoolExecutor(12) as ex:
        for part in ex.map(near_trails, jobs): trails.update((w[0], w) for w in part)
    trails = [trails[k] for k in sorted(trails)]; say(f'{len(trails):,} trails and roads near water,'); walks = []
    if trails:
        idx = {}; E = []; far = set()
        for wi, (wid, t, p) in enumerate(trails):
            n = [idx.setdefault(q, len(idx)) for q in p]; E += [(a, b, wi) for a, b in zip(n, n[1:]) if a != b]
            if wid in raw.carries: far |= {n[0], n[-1]}
        E = np.array(E); node = np.array(list(idx)); xy = fwd(node / SCALE); ln = np.hypot(*(xy[E[:, 0]] - xy[E[:, 1]]).T)
        fac = np.array([.5 if w[0] in raw.carries else walk_factor(w[1]) or 9 for w in trails])[E[:, 2]]; road = np.array([w[0] not in raw.carries and walk_factor(w[1]) > 1 for w in trails])[E[:, 2]]; cost = np.maximum(ln * fac, .1)
        q = tree.query(shapely.points(xy), 'dwithin', distance=REACH); fl = np.array(sorted(far), int); land = defaultdict(set)
        if len(fl): q2 = tree.query(shapely.points(xy[fl]), 'dwithin', distance=250); q = np.hstack([q, np.vstack([fl[q2[0]], q2[1]])])
        dd = shapely.distance(shapely.points(xy[q[0]]), np.array(water, object)[q[1]]); order = np.argsort(dd); first, both = {}, defaultdict(dict)
        for i in order.tolist(): a, w = int(q[0][i]), int(q[1][i]); first.setdefault(a, w); both[a].setdefault(int(lab[w]), w)
        # where the same two nodes are joined twice, the shorter wins
        o = np.argsort(cost); k = np.unique(np.sort(E[o][:, :2], 1), axis=0, return_index=True)[1]; e = o[k]; best = {(min(a, b), max(a, b)): int(i) for (a, b), i in zip(E[e][:, :2].tolist(), e)}
        G = coo_matrix((cost[e], (E[e, 0], E[e, 1])), shape=(len(node),) * 2).tocsr(); src = np.array(sorted(first), int)
        d, pred, origin = dijkstra(G, directed=False, indices=src, limit=CARRY, min_only=True, return_predecessors=True); own = np.full(len(node), -1); ok = np.isfinite(d) & (origin >= 0); own[ok] = [lab[first[int(s)]] for s in origin[ok]]
        found = defaultdict(list)
        for a, m in both.items():
            c = sorted(m)
            for i in range(len(c)):
                for j in range(i): found[c[j], c[i]].append((0., a, a, -1))
        A, B = E[e, 0], E[e, 1]; m = (own[A] >= 0) & (own[B] >= 0) & (own[A] != own[B])
        for i, a, b in zip(e[m].tolist(), A[m].tolist(), B[m].tolist()):
            if own[a] > own[b]: a, b = b, a
            c = d[a] + cost[i] + d[b]
            if c <= CARRY: found[int(own[a]), int(own[b])].append((c, a, b, i))
        used, links = set(), {}
        def back(a):
            out = []
            while pred[a] >= 0: out.append(best[min(a, pred[a]), max(a, pred[a])]); a = int(pred[a])
            return out, a
        for (c1, c2), l in found.items():
            kept = []
            for c, a, b, i in sorted(l):
                pa, ea = back(a); pb, eb = back(b); path = pa + pb + ([i] if i >= 0 else [])
                if any(np.hypot(*(xy[ea] - xy[z])) < 1500 for z in kept): continue
                if ln[path].sum() > ROAD_CARRY and ln[path][road[path]].sum() > ln[path].sum() / 2: continue
                kept.append(ea); used.update(path); links.setdefault((ea, both[ea].get(c1, first.get(ea))), 1); links.setdefault((eb, both[eb].get(c2, first.get(eb))), 1)
                if len(kept) == 3: break
        # a trail that passes a short piece of water between two hazards carries straight on
        lens = np.array([size[l] for l in comp]); small = lambda n: n in first and lens[lab[first[n]]] < 1500; touched = {int(v) for i in used for v in E[i, :2]}; grow = True
        while grow:
            more = [i for i in e.tolist() if i not in used and small(int(E[i, 0])) and small(int(E[i, 1])) and (int(E[i, 0]) in touched or int(E[i, 1]) in touched)]; grow = bool(more); used.update(more); touched |= {int(v) for i in more for v in E[i, :2]}
        byway = defaultdict(list)
        for i in used: byway[int(E[i, 2])].append(i)
        for wi, l in sorted(byway.items()):
            wid, t, _ = trails[wi]; tags = {'highway': t['highway'], 'portage': 'yes' if wid in raw.carries else 'maybe', **{k: t[k] for k in ('name', 'surface', 'sac_scale', 'access') if k in t}}; run = []
            for i in sorted(l):
                a, b = int(E[i, 0]), int(E[i, 1])
                if run and run[-1] == a: run.append(b)
                else:
                    if run: walks.append((tags, run))
                    run = [a, b]
            walks.append((tags, run))
        say(f'{len(found):,} pairs of waters within a carry, {len(walks):,} pieces of trail, {len(links):,} landings,')
    # ---------- joining it all up
    ways = [[t, list(ids), [tuple(p) for p in xy]] for t, ids, xy in pieces]; river_of = [i for i, p in enumerate(pieces) if 'hz' not in p[0]]; ins = defaultdict(list)
    if trails:
        for t, run in walks: ways.append([t, [('t', *node[i].tolist()) for i in run], [tuple(xy[i]) for i in run]])
        for a, w in links:
            p = Point(xy[a]); g = water[w]; key = ('land', w, a)
            if w < len(calm): s = g.project(p); at = g.interpolate(s).coords[0]; ins[river_of[w]].append((s, key, at))
            else: at = shapely.shortest_line(g.exterior, p).coords[0]; ports[w - len(calm)].append((key, at))
            ways.append([{'highway': 'path', 'portage': 'link'}, [('t', *node[a].tolist()), key], [tuple(xy[a]), at]])
    for i, l in ins.items():
        t, ids, pts = ways[i]; cum = np.r_[0, np.cumsum(np.hypot(*np.diff(np.array(pts), axis=0).T))]; m = sorted([*((s, 1, k, p) for s, k, p in l), *((s, 0, k, p) for s, k, p in zip(cum.tolist(), ids, pts))], key=lambda z: z[:2]); ways[i] = [t, [z[2] for z in m], [z[3] for z in m]]
    jobs = [(i, l[1], [p for _, p in ports[i]]) for i, l in enumerate(lakes) if ports[i] or l[1].area > 5e5]; jobs.sort(key=lambda j: -len(j[1].exterior.coords))
    with ProcessPoolExecutor(12) as ex: made = [r for r in ex.map(lake_lines, jobs, chunksize=1 if len(jobs) < 200 else 4) if r[1]]
    never = [(h[1], h[2]) for h in raw.hazards if h[0] != 'rapids']; never = shapely.STRtree(shapely.points(never)) if never else None
    for li, (pts, edges, ends) in made:
        if never and edges:   # a simplified shore can cut back into the gap left around a dam or fall
            q = np.array(pts); e = np.array([x[:2] for x in edges]); bad = set(never.query(shapely.linestrings(q[e]), 'dwithin', distance=40)[0].tolist()); edges = [x for i, x in enumerate(edges) if i not in bad]
        keys = [('l', li, i) for i in range(len(pts))]; nm = {'name': lakes[li][0]} if lakes[li][0] else {}
        for (k, _), i in zip(ports[li], ends): keys[i] = k
        chain = []
        for a, b, o in edges:
            if chain and chain[-1][1][-1] == a and chain[-1][2] == o and len(chain[-1][1]) < 60: chain[-1][1].append(b)
            else: chain.append([0, [a, b], o])
        for _, c, o in chain: ways.append([{'water': 'lake', **nm, **({'open': o} if o else {})}, [keys[i] for i in c], [tuple(pts[i]) for i in c]])
    say(f'{len(made):,} lakes drawn, {len(ways):,} lines,')
    # ---------- thinned and written
    for _, ids, _ in ways:
        for k in {*ids}: use[k] += 1
        use[ids[0]] += 1; use[ids[-1]] += 1
    num, tiles, n7 = {}, defaultdict(list), 2 ** Z
    for wid, (t, ids, pts) in enumerate(ways, 1):
        ll = inv(np.array(pts)); X, Y = np.rint(ll * SCALE).astype(int).T.tolist(); must = [use[k] > 1 for k in ids]; k = thin(X, Y, must); X, Y, must = [X[i] for i in k], [Y[i] for i in k], [must[i] for i in k]; nid = [num.setdefault(ids[i], len(num) + 1) for i in k]; nm = t.pop('name', '')
        way = (wid, nm, tuple(sorted(t.items())), nid, X, Y, [int(v) for v in must], [0] * len(k)); lon, lat = np.array(X) / SCALE, np.radians(np.array(Y) / SCALE)
        tx = np.floor((lon + 180) / 360 * n7).astype(int); ty = np.floor((1 - np.arcsinh(np.tan(lat)) / np.pi) / 2 * n7).astype(int)
        for q in {(a, b) for a in range(tx.min(), tx.max() + 1) for b in range(ty.min(), ty.max() + 1)}: tiles[q].append(way)
    dest.mkdir(parents=True, exist_ok=True); [f.unlink() for f in dest.glob('*')]; files = {}
    with ProcessPoolExecutor(12) as ex:
        for (q, _), (data, w, n) in zip(tiles.items(), ex.map(encode, tiles.values())): (dest / f'{q[0]}-{q[1]}.pack').write_bytes(data); files[f'{q[0]}-{q[1]}'] = [len(data), n, w]
    (dest / 'index.json').write_text(json.dumps({'date': time.strftime('%Y-%m-%d'), 'z': Z, 'files': files}, separators=(',', ':'))); say(f'{len(files)} squares, {sum(f[0] for f in files.values()) / 1e6:.2f} MB, {sum(f[1] for f in files.values()):,} points,')

if __name__ == '__main__':
    folder = Path(sys.argv[1]); dest = Path(sys.argv[2] if len(sys.argv) > 2 else 'public/water'); test = sorted(glob.glob(str(folder / 'area-*.json')))
    if test: raw = read_json(test)
    else:
        with ProcessPoolExecutor(2) as ex: raws = list(ex.map(read_pbf, [folder / 'british-columbia.osm.pbf', folder / 'alberta.osm.pbf']))
        raw = raws[0]; have = {r[0] for r in raw.rivers}; raw.rivers += [r for r in raws[1].rivers if r[0] not in have]; raw.lakes += raws[1].lakes; raw.hazards += raws[1].hazards; raw.carries |= raws[1].carries
    build(raw, dest)
