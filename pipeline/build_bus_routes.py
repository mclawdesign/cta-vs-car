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
