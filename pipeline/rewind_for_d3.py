"""D3 draws a polygon whose outer ring runs counter-clockwise as "the whole world minus this shape"
(a giant filled rectangle). GeoJSON from the portal/mapshaper uses counter-clockwise outer rings,
so flip rings here: outer rings clockwise, holes counter-clockwise.
Usage: python3 pipeline/rewind_for_d3.py data/areas_geo.json"""
import json, sys

def signed_area(ring):  # > 0 means counter-clockwise (x = lon, y = lat)
    return sum(x1 * y2 - x2 * y1 for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1])) / 2

def fix(poly):
    out = []
    for i, ring in enumerate(poly):
        ccw = signed_area(ring) > 0
        want_ccw = i > 0          # holes CCW, outer ring CW
        out.append(ring[::-1] if ccw != want_ccw else ring)
    return out

path = sys.argv[1]
d = json.load(open(path))
for f in d["features"]:
    g = f["geometry"]
    if g["type"] == "Polygon":
        g["coordinates"] = fix(g["coordinates"])
    elif g["type"] == "MultiPolygon":
        g["coordinates"] = [fix(p) for p in g["coordinates"]]
json.dump(d, open(path, "w"), separators=(",", ":"))
