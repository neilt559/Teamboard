"""World Conquest globe data (2026-12-11), built from Natural Earth 1:50m admin-0 countries (public domain).

Download the source once (not committed), then run from the repo root with the detail used in the app:
  curl -L -o ne_50m.geojson https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_countries.geojson
  CQ_TOL=0.05 python -I scripts/conquest-world.py ne_50m.geojson "app/(app)/culture/challenges/_components/conquest-world.json" lib/conquest-countries.js

Outputs
  world json      {"q": Q, "f": [[code, [polygon, ...]], ...]}: polygon = [ring, ...], ring = flat ints
                  [x0, y0, dx1, dy1, ...] in 1/Q degree, exterior rings clockwise (d3-geo's spherical winding),
                  oriented after rounding so no tiny atoll flips inside out. A place whose outline collapses at this
                  detail has no shape; its dot stands in.
  countries js    lib/conquest-countries.js: the catalog (code, name, continent, label point, dot flag, aliases).
"""
import json
import math
import sys

SRC, OUT_WORLD, OUT_JS = sys.argv[1], sys.argv[2], sys.argv[3]
import os
Q = int(os.environ.get('CQ_Q', '50'))            # 1/Q degree quantization (50: about 2 km)
TOL = float(os.environ.get('CQ_TOL', '0.025'))   # Douglas-Peucker tolerance in degrees
DOT_KM2 = 15000   # smaller than this: drawn as a dot on the globe too, so it can be seen and clicked

NAME_FIX = {
    'US': 'United States', 'CN': 'China', 'CZ': 'Czechia', 'FM': 'Micronesia', 'BS': 'Bahamas', 'GM': 'Gambia',
    'TL': 'Timor-Leste', 'VI': 'U.S. Virgin Islands', 'GS': 'South Georgia', 'MO': 'Macau', 'CV': 'Cape Verde',
    'KR': 'South Korea', 'KP': 'North Korea', 'RU': 'Russia', 'LA': 'Laos', 'SZ': 'Eswatini', 'MK': 'North Macedonia',
    'VA': 'Vatican City', 'CI': 'Ivory Coast', 'TR': 'Turkey', 'PS': 'Palestine', 'BN': 'Brunei', 'SY': 'Syria',
    'IR': 'Iran', 'VN': 'Vietnam', 'MD': 'Moldova', 'TZ': 'Tanzania', 'BO': 'Bolivia', 'VE': 'Venezuela',
    'CG': 'Republic of the Congo', 'CD': 'DR Congo', 'BA': 'Bosnia and Herzegovina', 'AX': 'Åland',
    'PN': 'Pitcairn Islands', 'WF': 'Wallis and Futuna', 'TF': 'French Southern Lands', 'IO': 'British Indian Ocean Territory',
    'HM': 'Heard and McDonald Islands', 'EH': 'Western Sahara', 'FK': 'Falkland Islands',
}
ALIASES = {    # other names a GeoGuessr result (or a person) may use; matching also ignores accents, "the", "and", St/Saint
    'US': 'USA|US|U.S.|U.S.A.|America|United States of America', 'GB': 'UK|Britain|Great Britain|England|Scotland|Wales|Northern Ireland',
    'AE': 'UAE|Emirates', 'NL': 'Holland', 'CZ': 'Czech Republic', 'TR': 'Türkiye|Turkiye', 'MM': 'Burma',
    'SZ': 'Swaziland', 'MK': 'Macedonia', 'CI': "Côte d'Ivoire|Cote d'Ivoire", 'TL': 'East Timor', 'CV': 'Cabo Verde',
    'CD': 'DRC|Democratic Republic of the Congo|Congo-Kinshasa', 'CG': 'Congo|Congo-Brazzaville|Congo Republic', 'KR': 'Korea|Republic of Korea',
    'RU': 'Russian Federation', 'VA': 'Holy See|Vatican', 'BQ': 'Bonaire|Saba|Sint Eustatius', 'CC': 'Keeling Islands|Cocos Islands',
    'FK': 'Malvinas|Falklands', 'MO': 'Macao', 'VI': 'Virgin Islands|US Virgin Islands|United States Virgin Islands|USVI',
    'FO': 'Faeroe Islands', 'KN': 'Saint Kitts', 'VC': 'Saint Vincent', 'ST': 'Sao Tome', 'RE': 'Reunion',
    'AX': 'Aland|Aland Islands|Åland Islands', 'CW': 'Curacao', 'BL': 'Saint Barthelemy|St Barts', 'PM': 'St Pierre', 'HK': 'HK',
    'PS': 'West Bank|Gaza|Palestinian Territories|Palestinian Territory|State of Palestine', 'FM': 'Federated States of Micronesia',
    'GS': 'South Sandwich Islands|South Georgia and the South Sandwich Islands', 'NO': 'Svalbard|Svalbard and Jan Mayen|Jan Mayen',
    'VG': 'BVI', 'KG': 'Kyrgyz Republic', 'LA': 'Lao PDR|Lao', 'VN': 'Viet Nam', 'CY': 'Northern Cyprus|North Cyprus',
    'SO': 'Somaliland', 'BS': 'The Bahamas', 'GM': 'The Gambia', 'PN': 'Pitcairn', 'SK': 'Slovak Republic',
    'TF': 'French Southern Territories|French Southern and Antarctic Lands', 'HM': 'Heard Island and McDonald Islands|Heard Island',
    'SH': 'Saint Helena, Ascension and Tristan da Cunha|Ascension Island|Tristan da Cunha', 'MF': 'Saint-Martin|Saint Martin (French part)',
    'SX': 'Sint Maarten (Dutch part)', 'BA': 'Bosnia|Bosnia-Herzegovina', 'KP': 'DPRK', 'MD': 'Republic of Moldova',
}
# Parts of a bigger Natural Earth country that GeoGuessr treats as their own place: (code, name, continent, bbox).
SPLITS = {
    'FR': [('GF', 'French Guiana', 'South America', (-55, 1, -51, 6.5)),
           ('GP', 'Guadeloupe', 'North America', (-62, 15.8, -60.9, 16.6)),
           ('MQ', 'Martinique', 'North America', (-61.4, 14.3, -60.7, 15)),
           ('RE', 'Réunion', 'Africa', (55, -21.5, 56, -20.8)),
           ('YT', 'Mayotte', 'Africa', (44.9, -13.1, 45.4, -12.5))],
    'NL': [('BQ', 'Caribbean Netherlands', 'North America', (-69, 11.9, -62.8, 18))],
}
SPLIT_IOT = [('CX', 'Christmas Island', 'Asia', (105, -11, 106.5, -10)), ('CC', 'Cocos (Keeling) Islands', 'Asia', (96, -13, 97.5, -11.5))]
MERGE = {'N. Cyprus': 'CY', 'Somaliland': 'SO', 'Ashmore and Cartier Is.': 'AU'}
NEUTRAL = {'Siachen Glacier': '_SIA'}          # drawn as land, never a country in the game
EXTRA_DOTS = [('GI', 'Gibraltar', 'Europe', -5.35, 36.14)]   # not in the 1:50m set: a dot only


def continent(p):
    c = p.get('CONTINENT')
    if c == 'Seven seas (open ocean)':
        sub = p.get('SUBREGION') or ''
        if 'Africa' in sub:
            return 'Africa'
        if 'Asia' in sub:
            return 'Asia'
        code = p.get('ISO_A2_EH')
        return {'IO': 'Asia'}.get(code, 'Antarctica')
    return c


def ring_area(r):            # planar shoelace in degrees (x = lon, y = lat); counterclockwise > 0
    a = 0.0
    for i in range(len(r) - 1):
        a += r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1]
    return a / 2


def ring_km2(r):
    lat = sum(p[1] for p in r) / len(r)
    return abs(ring_area(r)) * (111.32 ** 2) * math.cos(math.radians(lat))


def dp(points, tol):
    if len(points) < 3:
        return points
    keep = [False] * len(points)
    keep[0] = keep[-1] = True
    stack = [(0, len(points) - 1)]
    while stack:
        a, b = stack.pop()
        ax, ay = points[a]
        bx, by = points[b]
        dx, dy = bx - ax, by - ay
        L = math.hypot(dx, dy)
        best, idx = -1.0, -1
        for i in range(a + 1, b):
            px, py = points[i]
            d = abs(dy * px - dx * py + bx * ay - by * ax) / L if L else math.hypot(px - ax, py - ay)
            if d > best:
                best, idx = d, i
        if best > tol and idx > 0:
            keep[idx] = True
            stack.append((a, idx))
            stack.append((idx, b))
    return [p for p, k in zip(points, keep) if k]


def simplify_ring(r):
    # Split the closed ring in two halves so DP has two anchors, then make sure it stays a ring (4+ points).
    pts = r[:-1] if r[0] == r[-1] else r[:]
    if len(pts) < 4:
        return r
    mid = len(pts) // 2
    a = dp(pts[:mid + 1], TOL)
    b = dp(pts[mid:] + [pts[0]], TOL)
    out = a[:-1] + b
    if len(out) < 4:
        step = max(1, len(pts) // 3)
        out = [pts[0], pts[step], pts[min(2 * step, len(pts) - 1)], pts[0]]
    if out[0] != out[-1]:
        out.append(out[0])
    return out


def orient(poly):
    out = []
    for i, r in enumerate(poly):
        a = ring_area(r)
        want_cw = i == 0                     # d3-geo: exterior clockwise, holes counterclockwise
        if (a > 0) == want_cw:
            r = list(reversed(r))
        out.append(r)
    return out


def bbox_in(poly, box):
    xs = [p[0] for p in poly[0]]
    ys = [p[1] for p in poly[0]]
    cx, cy = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
    return box[0] <= cx <= box[2] and box[1] <= cy <= box[3]


def quantize(r):
    out = []
    for x, y in r:
        pt = (round(x * Q) / Q, round(y * Q) / Q)
        if not out or out[-1] != pt:
            out.append(pt)
    if out[0] != out[-1]:
        out.append(out[0])
    return out


def encode_ring(r):
    out = []
    px = py = 0
    for x, y in r:
        qx, qy = round(x * Q), round(y * Q)
        out.append(qx - px)
        out.append(qy - py)
        px, py = qx, qy
    # drop consecutive duplicates created by quantization (keep the closing point)
    flat = [out[0], out[1]]
    for i in range(2, len(out), 2):
        if out[i] == 0 and out[i + 1] == 0 and i < len(out) - 2:
            continue
        flat.append(out[i])
        flat.append(out[i + 1])
    return flat


def centroid(polys):
    best = max((p for p in polys), key=lambda p: abs(ring_area(p[0])))
    r = best[0]
    a = ring_area(r) or 1e-12
    cx = cy = 0.0
    for i in range(len(r) - 1):
        f = r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1]
        cx += (r[i][0] + r[i + 1][0]) * f
        cy += (r[i][1] + r[i + 1][1]) * f
    return round(cx / (6 * a), 2), round(cy / (6 * a), 2)


d = json.load(open(SRC, encoding='utf-8'))
entries = {}          # code -> {name, continent, label, polys, aliases, pickable}


def add(code, name, cont, label, polys, pickable=True):
    e = entries.setdefault(code, {'name': name, 'continent': cont, 'label': label, 'polys': [], 'pickable': pickable})
    if e['name'] is None and name is not None:          # a merged part arrived before its country
        e.update({'name': name, 'continent': cont, 'label': label})
    e['polys'].extend(polys)


for f in d['features']:
    p = f['properties']
    g = f['geometry']
    polys = g['coordinates'] if g['type'] == 'MultiPolygon' else [g['coordinates']]
    name = p['NAME']
    if name in NEUTRAL:
        add(NEUTRAL[name], name, continent(p), (p['LABEL_X'], p['LABEL_Y']), polys, pickable=False)
        continue
    if name in MERGE:
        add(MERGE[name], None, None, None, polys)
        continue
    code = p['ISO_A2_EH']
    if name == 'Indian Ocean Ter.':
        for c2, n2, k2, box in SPLIT_IOT:
            mine = [poly for poly in polys if bbox_in(poly, box)]
            add(c2, n2, k2, None, mine)
        continue
    if code in SPLITS:
        rest = polys
        for c2, n2, k2, box in SPLITS[code]:
            mine = [poly for poly in rest if bbox_in(poly, box)]
            rest = [poly for poly in rest if not bbox_in(poly, box)]
            if mine:
                add(c2, n2, k2, None, mine)
        polys = rest
    nm = NAME_FIX.get(code) or p.get('NAME_EN') or name
    add(code, nm, continent(p), (round(p['LABEL_X'], 2), round(p['LABEL_Y'], 2)), polys)

# Merged parts came in before or after their country: fill the missing fields.
for code, e in entries.items():
    if e['name'] is None:
        raise SystemExit(f'merge target {code} never appeared')

world = []
cat = []
total_pts = 0
for code in sorted(entries):
    e = entries[code]
    km2 = sum(ring_km2(poly[0]) for poly in e['polys'])
    out_polys = []
    largest = max(e['polys'], key=lambda poly: abs(ring_area(poly[0])))
    for poly in e['polys']:
        if poly is not largest and ring_km2(poly[0]) < 4:      # specks under ~4 km2 (the main ring always stays)
            continue
        rings = [simplify_ring(r) for r in poly]
        rings = [r for j, r in enumerate(rings) if j == 0 or ring_km2(r) >= 4]
        rings = [quantize(r) for r in rings]
        if len(rings[0]) < 4 or ring_area(rings[0]) == 0:       # the outline collapsed: the dot stands in for it
            continue
        rings = [r for j, r in enumerate(rings) if j == 0 or (len(r) >= 4 and ring_area(r) != 0)]
        rings = orient(rings)
        enc = [encode_ring(r) for r in rings]
        total_pts += sum(len(x) // 2 for x in enc)
        out_polys.append(enc)
    world.append([code, out_polys])
    label = e['label'] or centroid(e['polys'])
    dot = 1 if km2 < DOT_KM2 else 0
    cat.append((code, e['name'], e['continent'], label[0], label[1], dot, ALIASES.get(code, ''), e['pickable']))

for code, name, cont, x, y in EXTRA_DOTS:
    cat.append((code, name, cont, x, y, 1, ALIASES.get(code, ''), True))
cat.sort(key=lambda r: r[1])

with open(OUT_WORLD, 'w', encoding='utf-8') as fh:
    json.dump({'q': Q, 'f': world}, fh, separators=(',', ':'), ensure_ascii=False)

lines = [
    "// World Conquest countries (generated by scripts/conquest-world.py from Natural Earth 1:50m admin-0 countries, public domain;",
    "// GeoGuessr-style splits: French Guiana, Guadeloupe, Martinique, Réunion, Mayotte, Caribbean Netherlands, Christmas",
    "// Island and Cocos are their own places; Gibraltar is a dot only). Isomorphic and import-free.",
    "// Each row: [code, name, continent, label lon, label lat, dot (small: drawn as a dot on the globe too), aliases].",
    "// Codes are ISO 3166-1 alpha-2 (Kosovo XK). The globe's shapes are in app/(app)/culture/challenges/_components/conquest-world.json.",
    "",
    "export const COUNTRY_ROWS = [",
]
for code, name, cont, x, y, dot, al, pickable in cat:
    if not pickable:
        continue
    lines.append(f"  [{json.dumps(code)}, {json.dumps(name, ensure_ascii=False)}, {json.dumps(cont)}, {x}, {y}, {dot}{', ' + json.dumps(al, ensure_ascii=False) if al else ''}],")
lines.append("];")
lines.append("")
with open(OUT_JS, 'w', encoding='utf-8') as fh:
    fh.write("\n".join(lines))

print('entries', len(world), 'catalog', sum(1 for c in cat if c[7]), 'points', total_pts)
