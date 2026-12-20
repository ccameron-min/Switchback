"""Builds the road and trail network that ships with the app, from Geofabrik's OpenStreetMap extracts.

  python scripts/network.py FOLDER     FOLDER holds british-columbia.osm.pbf and alberta.osm.pbf. Needs numpy and osmium.

Writes public/net: one gzipped file per zoom 9 square, main.bin with the bigger roads of both provinces, and index.json.
The layout is read by src/routing/pack.ts. Geometry is thinned to 2.5 m, which keeps switchbacks and cuts the size a lot.
"""
import gzip, json, math, re, struct, sys, time
from array import array
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
import numpy as np

KEEP = ['highway', 'ref', 'surface', 'tracktype', 'smoothness', '4wd_only', 'access', 'foot', 'bicycle', 'horse', 'vehicle', 'motor_vehicle', 'motorcar', 'motorcycle', 'atv', 'ohv', 'snowmobile', 'ski',
        'wheelchair', 'oneway', 'oneway:bicycle', 'junction', 'maxspeed', 'sac_scale', 'trail_visibility', 'mtb:scale', 'route', 'piste:type', 'bridge', 'tunnel', 'ford', 'seasonal', 'toll', 'service', 'tidal', 'flood_prone']
NOT_ROADS = re.compile(r'^(proposed|construction|abandoned|razed|platform|raceway|elevator|corridor|bus_stop|rest_area|services|no)$')
MAIN = re.compile(r'^(motorway|trunk|primary|secondary|tertiary)(_link)?$')
GATE, BLOCKS_MOTOR, FORD, LOCKED = 1, 2, 4, 8
Z, TOL, SCALE = 9, 2.5, 1e5

def wanted(t):
    h = t.get('highway', '')
    if h:
        if NOT_ROADS.match(h) or t.get('area') == 'yes': return False
        # Keep parking lots and sidewalks: many trails only meet the road network through them
        if h == 'service' and t.get('service') == 'driveway' and t.get('access') in ('private', 'no'): return False
        return True
    return t.get('route') == 'ferry' or t.get('piste:type') in ('nordic', 'skitour')

def node_flags(t):
    f = 0
    if t.get('ford', 'no') != 'no' or t.get('highway') == 'ford': f |= FORD
    b = t.get('barrier', '')
    if re.search('gate|chain', b): f |= GATE | (LOCKED if t.get('locked') == 'yes' else 0)
    elif re.search('bollard|block|barrier|log|debris|stile', b): f |= BLOCKS_MOTOR
    return f

def read(args):
    src, out = args
    import osmium
    t0 = time.time(); ids, xs, ys, off, wid, wtag = array('q'), array('i'), array('i'), array('q', [0]), array('q'), []
    flags, skipped = {}, 0
    for o in osmium.FileProcessor(str(src)).with_locations().with_filter(osmium.filter.KeyFilter('highway', 'route', 'piste:type', 'barrier', 'ford')):
        if o.is_node():
            f = node_flags(dict(o.tags))
            if f: flags[o.id] = f
        elif o.is_way():
            t = dict(o.tags)
            if not wanted(t): skipped += 1; continue
            n = 0
            for r in o.nodes:
                if not r.location.valid(): continue
                ids.append(r.ref); xs.append(round(r.location.lon * SCALE)); ys.append(round(r.location.lat * SCALE)); n += 1
            if n < 2:
                for a in (ids, xs, ys): del a[len(a) - n:]
                continue
            off.append(len(ids)); wid.append(o.id); wtag.append((t.get('name', ''), tuple((k, t[k]) for k in KEEP if k in t)))
    np.savez(out, ids=np.frombuffer(ids, 'i8'), xs=np.frombuffer(xs, 'i4'), ys=np.frombuffer(ys, 'i4'), off=np.frombuffer(off, 'i8'), wid=np.frombuffer(wid, 'i8'), fid=np.array(list(flags), 'i8'), fv=np.array(list(flags.values()), 'u1'))
    Path(str(out) + '.json').write_text(json.dumps(wtag, ensure_ascii=False), encoding='utf8')
    print(f'{Path(src).name}: {len(wid):,} ways, {len(ids):,} points, {len(flags):,} gates and fords, {skipped:,} left out, {time.time() - t0:.0f} s', flush=True)

def thin(xs, ys, must):
    """Douglas-Peucker on one way, never dropping a point in must."""
    n = len(xs)
    if n < 3: return list(range(n))
    k = math.cos(ys[0] / SCALE * math.pi / 180) * 1.1132; keep = [bool(m) for m in must]; keep[0] = keep[-1] = True
    fixed = [i for i in range(n) if keep[i]]; todo = list(zip(fixed, fixed[1:]))
    while todo:
        a, b = todo.pop()
        if b - a < 2: continue
        ax, ay = xs[a] * k, ys[a] * 1.1132; dx, dy = xs[b] * k - ax, ys[b] * 1.1132 - ay; l = dx * dx + dy * dy; best, at = -1., a
        for i in range(a + 1, b):
            px, py = xs[i] * k - ax, ys[i] * 1.1132 - ay
            t = 0 if not l else max(0, min(1, (px * dx + py * dy) / l)); d = (px - t * dx) ** 2 + (py - t * dy) ** 2
            if d > best: best, at = d, i
        # long straight stretches keep a point every 200 m or so, because climb is measured between points
        if best > TOL * TOL or l > 200 * 200: keep[at] = True; todo += [(a, at), (at, b)]
    return [i for i in range(n) if keep[i]]

def thin_many(job):
    out = []
    for xs, ys, must in job: out.append(thin(xs, ys, must))
    return out

class Out:
    def __init__(self): self.b = bytearray()
    def u(self, v):
        while v > 127: self.b.append(v & 127 | 128); v >>= 7
        self.b.append(v)
    def s(self, v): self.u(v * 2 if v >= 0 else -v * 2 - 1)

def encode(ways):
    """ways: (id, name, tags, node ids, xs, ys, junction or flag per node, flags per node), sorted by id."""
    tags, names, seen, o, pos, real = {}, {}, {}, Out(), {}, 0
    px = py = pid = pw = 0; nodes = 0
    for wid, name, tg, ids, xs, ys, junc, fl in ways:
        o.u(wid - pw); pw = wid; o.u(tags.setdefault(tg, len(tags))); o.u(0 if not name else names.setdefault(name, len(names)) + 1); o.u(len(ids))
        if name and name not in pos: m = len(ids) // 2; pos[name] = [xs[m], ys[m], tags[tg]]
        for i, n in enumerate(ids):
            if n in seen: o.u(nodes - seen[n]); continue   # an earlier point, counted back from here
            seen[n] = nodes; nodes += 1
            o.u(0); o.s(xs[i] - px); o.s(ys[i] - py); px, py = xs[i], ys[i]
            o.u(fl[i] << 1 | junc[i])
            if junc[i]: o.s(n - pid); pid = n              # only points that something else can join need their real id
    head = json.dumps({'ways': len(ways), 'nodes': nodes, 'tags': [dict(t) for t in tags], 'names': [[n, *pos[n]] for n in names]}, ensure_ascii=False, separators=(',', ':')).encode()
    return gzip.compress(struct.pack('<I', len(head)) + head + bytes(o.b), 9, mtime=0), len(ways), nodes

def encode_file(job):
    path, ways = job; data, w, n = encode(ways); Path(path).write_bytes(data); return Path(path).stem, w, n, len(data)

def build(folder, dest):
    t0 = time.time(); parts = []
    for p in ('british-columbia', 'alberta'):
        z = np.load(folder / f'{p}.npz'); parts.append(({k: z[k] for k in z.files}, json.loads((folder / f'{p}.npz.json').read_text(encoding='utf8'))))
    flags, W, seen = {}, [], set()
    for a, tags in parts:
        flags.update(zip(a['fid'].tolist(), a['fv'].tolist())); ids, xs, ys, off = a['ids'].tolist(), a['xs'].tolist(), a['ys'].tolist(), a['off'].tolist()
        for i, wid in enumerate(a['wid'].tolist()):
            if wid in seen: continue
            seen.add(wid); s, e = off[i], off[i + 1]; W.append((wid, tags[i][0], tuple(map(tuple, tags[i][1])), ids[s:e], xs[s:e], ys[s:e]))
    W.sort(key=lambda w: w[0]); use = Counter(); [use.update(w[3]) for w in W]
    print(f'joined: {len(W):,} ways, {len(use):,} points, {time.time() - t0:.0f} s', flush=True)
    must = [[use[n] > 1 or n in flags for n in w[3]] for w in W]
    jobs = [[(W[i][4], W[i][5], must[i]) for i in range(s, min(s + 4000, len(W)))] for s in range(0, len(W), 4000)]
    with ProcessPoolExecutor(10) as ex: kept = [k for part in ex.map(thin_many, jobs) for k in part]
    n = 2 ** Z; tiles, main, pts = defaultdict(list), [], 0
    for w, m, k in zip(W, must, kept):
        last = len(m) - 1; xs, ys = [w[4][i] for i in k], [w[5][i] for i in k]; pts += len(k)
        way = (w[0], w[1], w[2], [w[3][i] for i in k], xs, ys, [int(m[i] or i in (0, last)) for i in k], [flags.get(w[3][i], 0) for i in k])
        # every square it passes through, checking long legs in between points
        sq = set()
        for i, (x, y) in enumerate(zip(xs, ys)):
            a, b = (xs[i - 1], ys[i - 1]) if i else (x, y); st = max(1, math.ceil(max(abs(x - a), abs(y - b)) / 10000))
            for j in range(st + 1):
                lo, la = (a + (x - a) * j / st) / SCALE, math.radians((b + (y - b) * j / st) / SCALE); sq.add((int((lo + 180) / 360 * n), int((1 - math.asinh(math.tan(la)) / math.pi) / 2 * n)))
        for q in sq: tiles[q].append(way)
        t = dict(w[2])
        if MAIN.match(t.get('highway', '')) or t.get('route') == 'ferry': main.append(way)
    print(f'thinned to {pts:,} points in {len(tiles)} squares, {time.time() - t0:.0f} s', flush=True)
    dest.mkdir(parents=True, exist_ok=True); [f.unlink() for f in dest.glob('*')]
    work = [(str(dest / 'main.bin'), main)] + [(str(dest / f'{x}-{y}.bin'), w) for (x, y), w in sorted(tiles.items(), key=lambda q: -len(q[1]))]
    with ProcessPoolExecutor(10) as ex: done = list(ex.map(encode_file, work, chunksize=1))
    info = {k: [b, n, w] for k, w, n, b in done}
    date = sys.argv[2] if len(sys.argv) > 2 else time.strftime('%Y-%m-%d')
    (dest / 'index.json').write_text(json.dumps({'date': date, 'z': Z, 'main': info.pop('main'), 'files': info}, separators=(',', ':')))
    sizes = sorted((b for b, _, _ in info.values()), reverse=True); ns = sorted((n for _, n, _ in info.values()), reverse=True)
    print(f'{len(info)} squares, {sum(sizes) / 1e6:.1f} MB, biggest {sizes[0] / 1e6:.2f} MB, main roads {done[0][3] / 1e6:.2f} MB with {done[0][2]:,} points; points in the biggest squares {ns[:8]}, {time.time() - t0:.0f} s')

if __name__ == '__main__':
    folder = Path(sys.argv[1]); todo = [(folder / f'{p}.osm.pbf', folder / f'{p}.npz') for p in ('british-columbia', 'alberta') if not (folder / f'{p}.npz.json').exists()]
    if todo:
        with ProcessPoolExecutor(2) as ex: list(ex.map(read, todo))
    build(folder, Path('public/net'))
