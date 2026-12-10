"""
Shrink CTA bus route shapes for the site: data-raw/bus_routes_shapes_2022.geojson -> data/bus_routes.json

The site uses these lines for one thing: finding the bus routes that run near a point the user picked
(their address or a tap on the map). So we keep one direction per route, drop every other vertex that is
closer than ~30 m to the last one kept, and round coordinates to 4 decimals (~10 m).

Output: {"<route>": {"name": "Halsted", "line": [[lon, lat], ...]}, ...}
Route ids match data/ghost_buses.json ("8", "49B", ...).

Run: python3 pipeline/build_bus_routes.py
"""
import json, math

src = json.load(open("data-raw/bus_routes_shapes_2022.geojson"))
out = {}
for f in src["features"]:
    p = f["properties"]
    rid = p["route_id"]
    if rid in out or rid.startswith("GLS"):        # one direction is enough; skip the temporary shuttle
        continue
    kept = []
    for lon, lat in f["geometry"]["coordinates"]:
        if kept:
            dx = (lon - kept[-1][0]) * 111320 * math.cos(math.radians(lat))
            dy = (lat - kept[-1][1]) * 110540
            if dx * dx + dy * dy < 30 * 30:
                continue
        kept.append([round(lon, 4), round(lat, 4)])
    out[rid] = {"name": p["route_long_name"], "line": kept}

json.dump(out, open("data/bus_routes.json", "w"), separators=(",", ":"))
print(len(out), "routes")

# ---- bus stops: data-raw/gtfs/stops.txt (CTA GTFS, Nov 2026) -> data/bus_stops.json ----
# GTFS has bus stops and L platforms in one file: bus stops have ids below 30000 and location_type 0.
# GTFS doesn't say which routes stop where without the 1 GB stop_times file, so a route counts as
# serving a stop when its line passes within 40 m of it.
# Output: [[stop_id, "name", lon, lat, ["8", "49B"]], ...]
import csv

def dist_to_line(p, line):
    k = 111320 * math.cos(math.radians(p[1]))
    best = 1e9
    for (ax, ay), (bx, by) in zip(line, line[1:]):
        ax, ay, bx, by = (ax - p[0]) * k, (ay - p[1]) * 110540, (bx - p[0]) * k, (by - p[1]) * 110540
        dx, dy = bx - ax, by - ay
        L = dx * dx + dy * dy
        t = max(0, min(1, -(ax * dx + ay * dy) / L)) if L else 0
        best = min(best, math.hypot(ax + t * dx, ay + t * dy))
    return best

# a bounding box per route makes the 10,000 x 125 check fast
boxes = {rid: (min(x for x, _ in r["line"]) - .001, max(x for x, _ in r["line"]) + .001,
               min(y for _, y in r["line"]) - .001, max(y for _, y in r["line"]) + .001) for rid, r in out.items()}
stops = []
for s in csv.DictReader(open("data-raw/gtfs/stops.txt")):
    if s["location_type"] != "0" or int(s["stop_id"]) >= 30000:
        continue
    p = (float(s["stop_lon"]), float(s["stop_lat"]))
    routes = [rid for rid, (x0, x1, y0, y1) in boxes.items()
              if x0 <= p[0] <= x1 and y0 <= p[1] <= y1 and dist_to_line(p, out[rid]["line"]) <= 40]
    stops.append([int(s["stop_id"]), s["stop_name"], round(p[0], 5), round(p[1], 5), sorted(routes)])
json.dump(stops, open("data/bus_stops.json", "w"), separators=(",", ":"))
print(len(stops), "bus stops,", sum(1 for s in stops if not s[4]), "matched to no route")
