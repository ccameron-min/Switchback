"""Builds BC's no-hunting and no-shooting layers into public/data.

BC does not publish these as map data. Exact shapes come from three official places: the province's georeferenced map
PDFs, roads named in the rules (Digital Road Atlas, widened by the distance the rule gives), and land closed outright.
Everything else is only a sketch in the rulebook, so it gets a pin instead of an outline (see closures.json).

Run with: python scripts/closures.py WORK_FOLDER   (needs pymupdf, numpy, shapely, pyproj)
"""
import concurrent.futures, datetime, json, os, re, sys, urllib.parse, urllib.request
import numpy as np
import pymupdf
from pyproj import Transformer
from shapely.geometry import LineString, MultiPolygon, Point, Polygon, box, shape
from shapely.ops import linemerge, transform, unary_union

work = sys.argv[1]; os.makedirs(work, exist_ok=True)
to_m, to_ll = (Transformer.from_crs(a, b, always_xy=True).transform for a, b in ((4326, 3005), (3005, 4326)))
R = 'https://www2.gov.bc.ca/assets/gov/sports-recreation-arts-and-culture/outdoor-recreation/'
H, M = R + 'fishing-and-hunting/hunting/regulations/', R + 'motor-vehicle-prohibitions/firearms-restrictions-closed-areas/'
WHSE = 'https://maps.gov.bc.ca/arcgis/rest/services/whse/'
SYN = H + 'hunting-trapping-synopsis.pdf'


def get(url, data=None):
    for a in range(4):
        try:
            return urllib.request.urlopen(urllib.request.Request(url, data, {'User-Agent': 'switchback-maps-build/1.0'}), timeout=120).read()
        except Exception:
            if a == 3: raise


def query(layer, where, fields=''):
    out = []
    while True:
        q = urllib.parse.urlencode(dict(where=where, outFields=fields, outSR=4326, f='geojson', resultOffset=len(out), resultRecordCount=1000)).encode()
        j = json.loads(get((layer if layer.startswith('https') else WHSE + layer) + '/query', q))
        if 'features' not in j: raise RuntimeError(f'{layer} {where}: {str(j)[:200]}')
        out += j['features']
        if len(j['features']) < 1000: return out


# The app's compact line format, as in src/geo.ts
def decode(s):
    out, i, x, y = [], 0, 0, 0
    def num():
        nonlocal i
        r = sh = 0
        while True:
            b = ord(s[i]) - 63; i += 1; r |= (b & 31) << sh; sh += 5
            if b < 32: return ~(r >> 1) if r & 1 else r >> 1
    while i < len(s):
        x += num(); y += num(); out.append((x / 1e5, y / 1e5))
    return out


def encode(c):
    out, px, py = [], 0, 0
    def put(v):
        n = ~(v << 1) if v < 0 else v << 1
        while n >= 32:
            out.append(chr((32 | (n & 31)) + 63)); n >>= 5
        out.append(chr(n + 63))
    for p in c:
        x, y = round(p[0] * 1e5), round(p[1] * 1e5); put(x - px); put(y - py); px, py = x, y
    return ''.join(out)


def bundled(name, key):
    out = {}
    for f in json.load(open(f'public/data/{name}.json', encoding='utf8'))['features']:
        polys = [f['c']] if f['t'] == 'Polygon' else f['c']
        g = unary_union([Polygon(decode(p[0]), [decode(h) for h in p[1:]]).buffer(0) for p in polys]); k = f['p'][key]
        out[k] = out[k].union(g) if k in out else g
    return out


feats = []
def add(kind, name, g, why, link, tol=8, season=None, quiet=False):
    """g is in metres (BC Albers)."""
    ll = transform(to_ll, g.simplify(tol).buffer(0)); polys = [p for p in (ll.geoms if isinstance(ll, MultiPolygon) else [ll]) if p.area > 1e-9]
    assert polys, f'{name} is empty'
    feats.append(dict(p={k: v for k, v in dict(kind=kind, name=name, why=why, link=link, season=season).items() if v}, t='MultiPolygon', c=[[encode(r.coords) for r in (p.exterior, *p.interiors)] for p in polys]))
    if not quiet:
        c = ll.centroid; print(f'{kind:5} {name[:60]:60} {g.area / 1e6:9.1f} km2  {c.x:.3f},{c.y:.3f}')


# ---------- 1. georeferenced map PDFs ----------
def curve(a, b, c, d, n=8):
    return [tuple((1 - t) ** 3 * a[k] + 3 * (1 - t) ** 2 * t * b[k] + 3 * (1 - t) * t * t * c[k] + t ** 3 * d[k] for k in (0, 1)) for t in (i / n for i in range(1, n + 1))]


def affine(doc, page):
    vp, h, best = doc.xref_get_key(page.xref, 'VP')[1], page.rect.height, None
    for part in re.split(r'/Type\s*/Viewport', vp):
        found = [re.search(rf'/{k}\s*\[([^\]]*)\]', part) for k in ('BBox', 'GPTS', 'LPTS')]
        if not all(found): continue
        b, g, l = ([float(x) for x in m.group(1).split()] for m in found); size = abs((b[2] - b[0]) * (b[3] - b[1]))
        if best is None or size > best[0]: best = (size, b, g, l) # the main map, not the small locator
    _, b, g, l = best
    pdf = np.array([[b[0] + l[i] * (b[2] - b[0]), b[1] + l[i + 1] * (b[3] - b[1]), 1] for i in range(0, len(l), 2)])
    alb = np.array([to_m(g[i + 1], g[i]) for i in range(0, len(g), 2)])
    k, *_ = np.linalg.lstsq(pdf, alb, rcond=None); err = np.abs(pdf @ k - alb).max(); assert err < 30, f'bad georeference: {err:.0f} m'
    frame = box(min(b[0], b[2]), min(b[1], b[3]), max(b[0], b[2]), max(b[1], b[3]))
    return (lambda x, y: tuple(np.array([x, h - y, 1]) @ k)), (lambda x, y: frame.contains(Point(x, h - y)))


def page_of(url):
    f = os.path.join(work, url.split('/')[-1])
    if not os.path.exists(f):
        body = get(url); open(f, 'wb').write(body)
    doc = pymupdf.open(f); return doc, doc[0]


def strokes(url, test):
    """Lines drawn in a colour, in metres."""
    doc, page = page_of(url); geo, inside = affine(doc, page); lines = []
    for d in page.get_drawings():
        c = d.get('color')
        if not c or len(c) != 3 or not test(*c) or (d.get('width') or 0) < 1.5: continue
        path = []
        def flush():
            if len(path) > 1 and inside(*path[0]) and inside(*path[len(path) // 2]): lines.append([geo(*p) for p in path])
            path.clear()
        for it in d['items']:
            if it[0] in 'lc':
                if path and (abs(path[-1][0] - it[1].x) > .01 or abs(path[-1][1] - it[1].y) > .01): flush()
                if not path: path.append((it[1].x, it[1].y))
                path.extend([(it[2].x, it[2].y)] if it[0] == 'l' else curve(*((p.x, p.y) for p in it[1:5])))
            elif it[0] == 're':
                flush(); r = it[1]; path.extend([(r.x0, r.y0), (r.x1, r.y0), (r.x1, r.y1), (r.x0, r.y1), (r.x0, r.y0)]); flush()
        if path and d.get('closePath'): path.append(path[0])
        flush()
    assert lines, f'nothing found in {url}'
    return lines


def near(*want): return lambda *c: max(abs(a - b) for a, b in zip(c, want)) < .04
def area(url):
    g = Polygon()
    for l in strokes(url, near(.9, 0, 0)):
        if len(l) > 3: g = g.symmetric_difference(Polygon(l).buffer(0))
    return g
def lines_of(url, test): return unary_union([LineString(l) for l in strokes(url, test)])
def merged(g): m = linemerge(g) if g.geom_type == 'MultiLineString' else g; return list(m.geoms) if hasattr(m, 'geoms') else [m]


def lopsided(lines, west, east):
    """A strip wider on one side. Each line is turned to run north to south, which puts west on its right."""
    out = [unary_union(lines).buffer(min(west, east))]
    for l in lines:
        c = list(l.simplify(15).coords); c = c if c[0][1] > c[-1][1] else c[::-1]
        if l.length > 60: out.append(LineString(c).buffer(-west if west > east else east, single_sided=True))
    return unary_union(out)


for kind, name, url, season in [
    ('hunt', 'Woodhus Slough', M + 'closed_area_7-45_22.pdf', None),
    ('both', 'Shaman Island', H + 'closed_areas_reg_3-67_26.pdf', None),
    ('both', 'Lower Burnt River', H + 'closed_areas_reg_3-68_26.pdf', None),
    ('hunt', 'Fontas', H + 'maps/fontas_no_hunting_area_mu_7-47__7-48_and_7-56.pdf', None),
    ('hunt', 'Kwaal and Kitkiata watersheds', H + 'maps/nha_8_5_20.pdf', 'January 1 to October 31'),
    ('shoot', 'Hudson Bay Mountain and Smithers Community Forest', H + 'maps/nsa_5_139.pdf', None),
    ('both', 'Kalamalka Lake Park', M + 'nsha_kalamalka_lake_park.pdf', None),
    ('both', 'Marble Canyon Park', M + 'nsha_marble_canyon_park.pdf', None),
]: add(kind, name, area(url), 'Boundary from the official map', url, 4, season)

YELLOW, RED = near(1, 1, 0), near(1, 0, 0)
for kind, name, url, colour in [
    ('hunt', 'Highway 3, Loop Bridge to Alexander Bridge', M + 'closed_area_7-53_22.pdf', YELLOW),
    ('shoot', 'Chehalis and Fleetwood', M + 'closed_area_51-14_22.pdf', YELLOW),
    ('hunt', 'Elkin Creek and Lord River forest road', H + 'maps/no_hunting_area_-_400m_elkin_creek-lord_river_fsr_mu_5-4.pdf', YELLOW),
    ('hunt', 'Chilko-Newton Road', H + 'maps/no_hunting_area_-_400m_chilko-newton_road_mu_5-4_and_5-5.pdf', YELLOW),
    ('both', "Highway 113, Nisga'a Highway", H + 'closed_areas_reg_3-69_26.pdf', YELLOW),
    ('shot', 'Highway 113, Terrace to Sterling Mountain', H + 'closed_areas_reg_9-22u_26.pdf', RED),
]: add(kind, name, lines_of(url, colour).buffer(400), 'Within 400 m of the road or stream on the official map', url)

U = M + 'closed_area_51-13_22.pdf'
add('shoot', 'Squamish River valley roads', unary_union([
    lines_of(U, lambda r, g, b: r > .85 and g < .2 and b < .2).buffer(400),
    lines_of(U, lambda r, g, b: .5 < r < .9 and g < .3 and b > .8).buffer(600),
    lopsided(merged(lines_of(U, lambda r, g, b: r > .85 and .4 < g < .8 and b < .2)), 800, 400),
]), 'Within 400 to 800 m of the road, depending on the stretch. Shooting while lawfully hunting is allowed', U)

# ---------- 2. strips along named highways ----------
muni = bundled('bc_muni', 'ADMIN_AREA_NAME')
def town(*names):
    out = []
    for n in names:
        hit = [g for k, g in muni.items() if re.search(rf'(^|\b(of|municipality) ){n}$', k, re.I)]; assert hit, f'no municipality called {n}: {[k for k in muni if n.split()[0].lower() in k.lower()]}'
        out += hit
    return transform(to_m, unary_union(out))


hwy = lambda n: f"HIGHWAY_ROUTE_NUMBER='{n}'"
CALLAGHAN = "ROAD_NAME_FULL LIKE 'Callaghan%'"
STRIPS = [
    ('shoot', 'Highway 99, West Vancouver to Squamish', hwy('99'), (-123.4, 49.36, -123.0, 49.72), ('West Vancouver', 'Squamish')),
    ('both', 'Highway 99, Squamish to Whistler', hwy('99'), (-123.3, 49.75, -122.95, 50.12), ('Squamish', 'Whistler')),
    ('both', 'Highway 3, Hope to Princeton', hwy('3'), (-121.5, 49.0, -120.515, 49.5), ('Hope', 'Princeton')),
    ('both', 'Highway 97C, Peachland to Aspen Grove', hwy('97C'), (-120.63, 49.7, -119.6, 50.05), ()),
    ('both', 'Callaghan Road', CALLAGHAN, (-123.3, 50.0, -122.9, 50.2), ('Whistler',)),
    ('shoot', 'Highway 118, Topley to Granisle', hwy('118'), None, ()),
    ('shot', 'Highway 5, Hope to Kamloops', hwy('5'), (-121.6, 49.3, -120.1, 50.67), ('Hope',)),
    ('shot', 'Highway 16, Prince Rupert to Alberta', hwy('16'), (-130.6, 52, -118, 56), ('Prince Rupert',)),
    ('shot', 'Highway 27, Vanderhoof to Fort St. James', hwy('27'), None, ()),
    ('shot', 'Highway 29, Chetwynd to Charlie Lake', hwy('29'), (-123, 55.69, -120, 57), ()),
    ('shot', 'Highway 35, Burns Lake to Francois Lake', hwy('35'), (-126.5, 54.04, -125, 54.4), ()),
    ('shot', 'Highway 37, Highway 16 to Kitimat', hwy('37'), (-129, 53.9, -128, 54.6), ('Kitimat',)),
    ('shot', 'Highway 37, Kitwanga to Yukon', hwy('37'), (-132, 55.0, -127, 60.1), ()),
    ('shot', 'Highway 37A, Meziadin to Stewart', hwy('37A'), None, ('Stewart',)),
    ('shot', 'Highway 39, Highway 97 to Mackenzie', hwy('39'), None, ('Mackenzie',)),
    ('shot', 'Highway 97, Cottonwood River to Lower Post', hwy('97'), (-131, 53.15, -119, 60.1), ('Prince George', 'Dawson Creek')),
]
RULE, ALLOW = f'{SYN}#page=12', 415 # measured from the road allowance, which starts about 15 m from the centre
with concurrent.futures.ThreadPoolExecutor(4) as pool:
    wheres = sorted({s[2] for s in STRIPS}); roads = dict(zip(wheres, pool.map(lambda w: query('bcgw_pub_whse_basemapping/MapServer/68', w), wheres)))
for kind, name, where, keep, cut in STRIPS:
    g = unary_union([shape(f['geometry']) for f in roads[where] if f['geometry']]); g = g.intersection(box(*keep)) if keep else g
    g = transform(to_m, g); g = g.difference(town(*cut)) if cut else g; assert not g.is_empty, f'no road found for {name}'
    if name.startswith('Highway 99, West'): add(kind, name, lopsided(merged(g), 415, 1015), 'Within 400 m west and 1 km east of the highway, from page 10 of the synopsis', RULE, 15)
    else: add(kind, name, g.buffer(ALLOW, quad_segs=3), 'Within 400 m of the road, from page 10 of the synopsis', RULE, 25)

# ---------- 3. closed outright ----------
units = bundled('bc_wmu', 'WILDLIFE_MGMT_UNIT_ID')
add('both', 'Management Unit 3-45, Wells Gray Park', transform(to_m, units['3-45']), 'The whole unit is closed', f'{SYN}#page=35', 20)
PARKS = 'https://services6.arcgis.com/ubm4tcTYICKBpist/arcgis/rest/services/British_Columbia_Provincial_Parks_Eco_Reserves_and_Protected_Areas_-_View/FeatureServer'
layer = json.loads(get(PARKS + '?f=json'))['layers'][0]['id']
res = query(f'{PARKS}/{layer}', "PROTECTED_LANDS_DESIGNATION LIKE '%ECOLOGICAL%'", 'PROTECTED_LANDS_NAME'); assert len(res) > 120, len(res)
for f in res: add('both', f['properties']['PROTECTED_LANDS_NAME'].title().split(' [')[0].replace("'S ", "'s "), transform(to_m, shape(f['geometry']).buffer(0)), 'Ecological reserve. Hunting and shooting are not allowed', f'{SYN}#page=11', 10, quiet=True)
print('ecological reserves', len(res))

# ---------- 4. pins for what is only sketched ----------
def place(row):
    name, kind, sheet, page, mu, at, km, *note = row; unit = units[mu]
    if re.match(r'-?\d+\.', at): pt, off = Point(*map(float, at.split(','))), None
    else:
        j = json.loads(get('https://apps.gov.bc.ca/pub/bcgnws/names/search?' + urllib.parse.urlencode(dict(name=at, outputFormat='json', outputSRS=4326, itemsPerPage=100))))
        hits = [Point(f['geometry']['coordinates'][:2]) for f in j.get('features', []) if f.get('geometry') and f['properties']['name'].lower() == at.lower()]
        pt = min(hits, key=unit.distance, default=None)
    if pt is None or unit.distance(pt) > .12: return None, (name, at, mu, round(unit.distance(pt), 2) if pt else 'name not found')
    return dict(p={k: v for k, v in dict(kind=kind, name=name, map=sheet, page=page, mu=mu, km=km, note=note[0] if note else None).items() if v}, t='Point', c=[round(pt.x, 4), round(pt.y, 4)]), None


with concurrent.futures.ThreadPoolExecutor(4) as pool: placed = list(pool.map(place, json.load(open('scripts/closures.json', encoding='utf8'))['pins']))
pins, bad = [a for a, _ in placed if a], [b for _, b in placed if b]
print(len(pins), 'pins;', len(bad), 'not placed')
for b in bad: print('  ', b)
if bad: sys.exit('Fix those in closures.json, then run this again.')

for f, x in (('bc_noshoot', feats), ('bc_noshoot_pins', pins)):
    t = json.dumps(dict(date=datetime.date.today().isoformat(), features=x), ensure_ascii=False, separators=(',', ':'))
    open(f'public/data/{f}.json', 'w', encoding='utf8').write(t); print(f, len(x), f'{len(t) / 1e6:.2f} MB')
