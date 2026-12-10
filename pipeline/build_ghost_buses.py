"""
Ghost buses: how many scheduled CTA bus trips never showed up, per community area.

Source : Chi Hack Night "Ghost Buses" project (github.com/chihacknight/chn-ghost-buses).
         They compared CTA Bus Tracker realtime data with the GTFS schedule and counted,
         for every route and day, trips scheduled vs trips that actually ran.
         The project stopped in Sep 2024, so this is a 2024 SNAPSHOT, not the 36-month window.
Input  : data-raw/ghost_buses_route_day.csv      date, route_id, trip_count_sched, trip_count_rt
                                                   (Dec 2023 - Sep 2024 rows of their
                                                   schedule_vs_realtime_all_day_types_routes.json)
         data-raw/bus_routes_shapes_2022.geojson  one LineString per route pattern (their GTFS shapes)
         data-raw/community_areas.geojson         77 community areas
Output : data/ghost_buses.json

Method : 1. Per route: ghost % = 1 - (trips that ran / trips scheduled), summed over all days.
         2. A route "serves" an area if its line passes through the area polygon.
         3. Per area: add up the trips of every route serving it (so busy routes count more),
            ghost % = 1 - ran / scheduled.

Run from the project root:  python3 pipeline/build_ghost_buses.py
"""
import csv, json, collections

SAMPLE_M = 100          # check a point along each route line about every 100 m


# --- 1. per-route totals ---------------------------------------------------------
ran, sched, days = collections.Counter(), collections.Counter(), collections.defaultdict(set)
for row in csv.DictReader(open("data-raw/ghost_buses_route_day.csv")):
    r = row["route_id"]
    sched[r] += int(row["trip_count_sched"])
    ran[r] += min(int(row["trip_count_rt"]), int(row["trip_count_sched"]))  # never count more than 100 %
    days[r].add(row["date"])
all_dates = sorted({d for s in days.values() for d in s})


def ghost(r_ids):
    """share of scheduled trips (on these routes) that never ran"""
    s = sum(sched[r] for r in r_ids)
    return round(1 - sum(ran[r] for r in r_ids) / s, 4) if s else None


# --- 2. which routes pass through which area --------------------------------------
def inside(pt, ring):
    """ray-casting point-in-polygon test for one ring of [lon, lat] points"""
    x, y, hit = pt[0], pt[1], False
    for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1]):
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            hit = not hit
    return hit


def in_area(pt, polys):  # polys = list of polygons, each = [outer ring, hole, hole...]
    return any(inside(pt, p[0]) and not any(inside(pt, h) for h in p[1:]) for p in polys)


def densify(coords):
    """add points along each segment so a short pass through an area is not missed"""
    out = [coords[0]]
    for a, b in zip(coords, coords[1:]):
        n = max(1, int(((b[0] - a[0]) * 83000) ** 2 + ((b[1] - a[1]) * 111000) ** 2) ** 0.5 // SAMPLE_M)
        out += [[a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n] for i in range(1, int(n) + 1)]
    return out


areas = []
for f in json.load(open("data-raw/community_areas.geojson"))["features"]:
    g = f["geometry"]
    polys = g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]]
    xs = [p[0] for poly in polys for p in poly[0]]
    ys = [p[1] for poly in polys for p in poly[0]]
    areas.append({"id": int(f["properties"]["area_numbe"]), "polys": polys,
                  "bbox": (min(xs), min(ys), max(xs), max(ys))})

route_name, route_pts = {}, collections.defaultdict(list)
for f in json.load(open("data-raw/bus_routes_shapes_2022.geojson"))["features"]:
    p = f["properties"]
    route_name[p["route_id"]] = p["route_long_name"]
    route_pts[p["route_id"]] += densify(f["geometry"]["coordinates"])

area_routes = collections.defaultdict(set)
for r, pts in route_pts.items():
    if r not in sched:            # shuttles / routes with no realtime data
        continue
    for a in areas:
        x0, y0, x1, y1 = a["bbox"]
        if any(x0 <= x <= x1 and y0 <= y <= y1 and in_area((x, y), a["polys"]) for x, y in pts):
            area_routes[a["id"]].add(r)


# --- 3. write ------------------------------------------------------------------------
city = ghost(list(sched))
out = {
    "window": [all_dates[0], all_dates[-1]],
    "city_ghost_pct": city,
    "routes": {r: {"name": route_name.get(r, r), "ghost_pct": ghost([r]),
                   "sched_per_day": round(sched[r] / len(days[r]))}
               for r in sorted(sched, key=lambda r: (len(r), r))},
    "areas": {},
}
for a in sorted(areas, key=lambda a: a["id"]):
    rs = sorted(area_routes[a["id"]], key=lambda r: (len(r), r))
    out["areas"][a["id"]] = {
        "ghost_pct": ghost(rs),
        "n_routes": len(rs),
        "routes": rs,
        # worst 3 routes in this area (only routes with at least 20 scheduled trips a day)
        "worst": sorted([r for r in rs if out["routes"][r]["sched_per_day"] >= 20],
                        key=lambda r: -out["routes"][r]["ghost_pct"])[:3],
    }

json.dump(out, open("data/ghost_buses.json", "w"), separators=(",", ":"))
vals = sorted((v["ghost_pct"], k) for k, v in out["areas"].items() if v["ghost_pct"] is not None)
print(f"{out['window']}  city ghost {city:.1%}  routes {len(sched)}  "
      f"areas with buses {len(vals)}/77  best {vals[0]}  worst {vals[-1]}")
