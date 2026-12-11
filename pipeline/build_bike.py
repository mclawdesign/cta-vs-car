"""Bike trips between Chicago's 77 community areas: how long, how far, and how many cyclist crashes along the way.

Output: data/bike.json (read by the site), with
  ids               = area numbers, same order as od_times.json
  bike[i][j]        = minutes riding from area ids[i] to ids[j] (r5py, OpenStreetMap)
  bike_miles[i][j]  = length of that route in miles
  along["o-d"]      = {severe, injury, severe_per_mile_yr}: bicycle crashes Dec 2023 - Nov 2026 within 30 m of the route
                      severe = fatal or incapacitating injury (same rule as the car card)
  city              = medians and quartiles, for "compared with the city"

Run (Java 21, `pip install r5py geopandas`), from the repo root:
  python3 pipeline/build_bike.py chicago.osm.pbf community_areas.geojson cb_2022_17_bg_500k.zip htaindex2022_blkgrps_IL.csv
Routing all 5,852 pairs takes a few minutes; add --routes bike_routes.gpkg to reuse saved routes.
"""
import sys, json, datetime
import numpy as np, pandas as pd, geopandas as gpd

osm, ca_path, bg_path, ht_path = sys.argv[1:5]
ROUTES = sys.argv[sys.argv.index("--routes") + 1] if "--routes" in sys.argv else None
UTM, YEARS, BUF = 26916, 3.0, 30
SPEED_KMH = 12.0      # r5py's default cycling speed (about 7.5 mph): an everyday rider, not a racer
# Real Divvy riders are faster than that. Divvy trip data, Oct 2026, members on classic bikes, weekdays 7-10 am,
# trips of 1 km+ between two different docks (12,745 trips): median 11.2 km/h in a straight line. Our bike routes
# are 1.27x the straight line (median), so along a route that is 11.2 x 1.27 = 14.3 km/h. We route at 12 km/h
# (r5py's default) and then scale the minutes to 14.3 km/h.
REAL_KMH = 14.3
STRESS = 3            # r5py default: avoid roads rated "level of traffic stress" 4 (fast, no bike lane)
DEPART = datetime.datetime(2026, 12, 15, 8, 0)

# 1. Same start points as the CTA and car times: each area's population-weighted centre (2022 block groups)
ca = gpd.read_file(ca_path).to_crs(UTM)
ca["id"] = ca["area_numbe"].astype(int)
bg = gpd.read_file(bg_path).to_crs(UTM)
ht = pd.read_csv(ht_path, usecols=["blkgrp", "population"])
ht["GEOID"] = ht["blkgrp"].astype(str).str.strip('"')
bg = bg.merge(ht[["GEOID", "population"]], on="GEOID")
bg["geometry"] = bg.representative_point()
j = gpd.sjoin(bg, ca[["id", "geometry"]], predicate="within")
j["wx"], j["wy"] = j.geometry.x * j.population, j.geometry.y * j.population
g = j.groupby("id").agg(wx=("wx", "sum"), wy=("wy", "sum"), pop=("population", "sum")).reset_index()
pts = gpd.GeoDataFrame(g[["id"]], geometry=gpd.points_from_xy(g.wx / g["pop"], g.wy / g["pop"]), crs=UTM).to_crs(4326)
ids = sorted(pts["id"].tolist())

# 2. Route every pair by bike (one-to-one, so list the pairs) and keep the line, minutes and metres
if ROUTES:
    routes = gpd.read_file(ROUTES)
else:
    import r5py
    net = r5py.TransportNetwork(osm)
    pairs = pts.merge(pts, how="cross", suffixes=("_o", "_d"))
    pairs = pairs[pairs.id_o != pairs.id_d].reset_index(drop=True)
    pairs["pid"] = range(len(pairs))
    # Route in chunks of 400 pairs and save each one, so a crash halfway doesn't lose 20 minutes of routing.
    import os
    os.makedirs("bike_chunks", exist_ok=True)
    keep = ["from_id", "option", "distance", "travel_time", "geometry"]
    def route(sub):
        return r5py.DetailedItineraries(
            net, departure=DEPART, transport_modes=[r5py.TransportMode.BICYCLE],
            speed_cycling=SPEED_KMH, max_bicycle_traffic_stress=STRESS,
            origins=gpd.GeoDataFrame({"id": sub.pid}, geometry=sub.geometry_o.values, crs=4326),
            destinations=gpd.GeoDataFrame({"id": sub.pid}, geometry=sub.geometry_d.values, crs=4326))[keep]
    parts = []
    for k in range(0, len(pairs), 400):
        f = f"bike_chunks/{k}.parquet"
        if not os.path.exists(f):
            sub = pairs.iloc[k:k + 400]
            try:
                route(sub).to_parquet(f)
            except ValueError:          # r5py fails a whole batch if one pair has no route: do that batch one by one
                ok = []
                for _, one in sub.iterrows():
                    try: ok.append(route(sub.loc[[one.name]]))
                    except ValueError: print("no bike route for", one.id_o, "->", one.id_d)
                pd.concat(ok).pipe(gpd.GeoDataFrame, crs=4326).to_parquet(f)
        parts.append(gpd.read_parquet(f)); print("routed", min(k + 400, len(pairs)), "of", len(pairs), flush=True)
    it = gpd.GeoDataFrame(pd.concat(parts), crs=4326)
    it = it[it.geometry.notna()]
    it["t"] = it.travel_time.dt.total_seconds() / 60
    best = it.groupby(["from_id", "option"]).t.sum().reset_index().sort_values("t").drop_duplicates("from_id")
    it = it.merge(best[["from_id", "option"]], on=["from_id", "option"])
    routes = it.dissolve(by="from_id", aggfunc={"t": "sum", "distance": "sum"}).reset_index()
    routes = routes.merge(pairs[["pid", "id_o", "id_d"]], left_on="from_id", right_on="pid")[["id_o", "id_d", "t", "distance", "geometry"]]
    routes.to_file("bike_routes.gpkg")
print("bike routes:", len(routes))

# 3. Cyclist crashes within 30 m of each route
r = routes.to_crs(UTM).reset_index(drop=True)
cr = pd.read_csv("data-raw/bike_crashes_36mo.csv")
cr = gpd.GeoDataFrame(cr, geometry=gpd.points_from_xy(cr.lon, cr.lat), crs=4326).to_crs(UTM)
buf = r[["geometry"]].copy(); buf["geometry"] = r.buffer(BUF)
hit = gpd.sjoin(cr[["severity", "geometry"]], buf, predicate="within")
cnt = hit.groupby(["index_right", "severity"]).size().unstack(fill_value=0)

T = {(a, a): 0 for a in ids}; M = {(a, a): 0.0 for a in ids}; along = {}
for i, row in r.iterrows():
    o, d = int(row.id_o), int(row.id_d)
    mi = float(row.distance) / 1609.344
    T[(o, d)], M[(o, d)] = round(float(row.t) * SPEED_KMH / REAL_KMH), round(mi, 1)
    c = cnt.loc[i] if i in cnt.index else {}
    sev, inj = int(c.get("severe", 0)), int(c.get("injury", 0))
    along[f"{o}-{d}"] = {"severe": sev, "injury": inj,
                         "severe_per_mile_yr": round(sev / YEARS / mi, 3) if mi > 0 else None}

q = lambda a: {"median": round(float(np.median(a)), 3), "q1": round(float(np.percentile(a, 25)), 3), "q3": round(float(np.percentile(a, 75)), 3)}
out = {
    "ids": ids,
    "bike": [[T.get((a, b)) for b in ids] for a in ids],
    "bike_miles": [[M.get((a, b)) for b in ids] for a in ids],
    "along": along,
    "city": {"severe_per_mile_yr": q([v["severe_per_mile_yr"] for v in along.values() if v["severe_per_mile_yr"] is not None]),
             "minutes": q([v for (a, b), v in T.items() if a != b and v is not None]),
             "crashes_total": int(len(cr)), "severe_total": int((cr.severity == "severe").sum())},
    "meta": {
        "speed_kmh": REAL_KMH,
        "speed_source": "Median Divvy member on a classic bike, weekdays 7-10 am, Oct 2026 (divvy-tripdata.s3.amazonaws.com), straight-line speed x 1.27 route detour",
        "method": (f"Bike route between the same area centres as the CTA and car times (r5py on OpenStreetMap), at {REAL_KMH:g} km/h "
                   f"(the median Divvy member's speed), avoiding the most stressful roads (traffic stress {STRESS + 1}). "
                   "Riding only: no time to find a Divvy dock or lock up."),
        "crashes": ("City of Chicago Traffic Crashes, FIRST_CRASH_TYPE = PEDALCYCLIST, Dec 2023 - Nov 2026, within 30 m of the route. "
                    "These are police-reported crashes with a vehicle, so falls and near misses are missing. It is a count, not a "
                    "rate per rider: Chicago has no city-wide count of miles cycled."),
        "sources": {"crashes": "https://data.cityofchicago.org/d/85ca-t3if", "routing": "https://r5py.readthedocs.io/"},
    },
}
json.dump(out, open("data/bike.json", "w"), separators=(",", ":"))
print("wrote data/bike.json; median minutes", out["city"]["minutes"]["median"], "; median severe/mile/yr", out["city"]["severe_per_mile_yr"]["median"])
