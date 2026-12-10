"""
"Along the way": what a trip passes through, by L, by bus and by car.

Output: data/along.json (compact), read by the site's trip story.
  l[from_station][to_station] = {lines, via, transfers, ride_min, risk, n_ranked, train_incidents_yr}
      via   = every station the train stops at, both ends included (ids = map_id in data/stations.json)
      risk  = mean of "reported incidents per 100,000 entries" over the via stations that are ranked
              (10+ incidents); n_ranked says how many that was
      train_incidents_yr = CTA TRAIN incidents a year reported on the track sections you ride
  bus[route] = {name, incidents, per_yr, miles, per_mile_yr, per_100k_rides, rides}
  car["from-to"] (community areas) = {miles, severe, deaths, per_mile_yr, per_100m_vmt}
      severe       = fatal or incapacitating-injury crashes within 30 m of the fastest route
      per_100m_vmt = the areas' own "severe crashes per 100 million miles driven", weighted by the
                     miles this route spends in each area (so busy roads don't look worse just for being busy)
  l_city / bus_city / car_city = medians and quartiles, for "compared with the city"

Run (needs `pip install r5py geopandas networkx` and Java 21 for the car part):
  python3 pipeline/build_along.py google_transit.zip chicago.osm.pbf origins.geojson
  python3 pipeline/build_along.py google_transit.zip --skip-car      # L and bus only, no Java needed
  add --car-routes car_routes.gpkg to reuse routes saved by an earlier run (routing takes ~6 minutes)
origins.geojson = the population-weighted area centres made by pipeline/build_od.py.
"""
import sys, json, heapq, zipfile, io, datetime, os, tempfile
import numpy as np, pandas as pd, geopandas as gpd
from shapely.geometry import LineString
from shapely.strtree import STRtree

GTFS = sys.argv[1]
SKIP_CAR = "--skip-car" in sys.argv
YEARS = 3.0                     # incident window Dec 2023 - Nov 2026 (same as the other cards)
TRANSFER_MIN = 5.0              # assumed minutes to change trains (walk between platforms + wait)
UTM = 26916                     # metres, for buffers and distances
q = lambda a: {"median": round(float(np.median(a)), 2), "q1": round(float(np.percentile(a, 25)), 2),
               "q3": round(float(np.percentile(a, 75)), 2)}
out = {"meta": {"window": "2023-12-01..2026-11-30", "notes": {}, "sources": {}}}

# ---------------------------------------------------------------- L
# 1. Build the L network from the CTA timetable: one edge per pair of consecutive stops on a rail
#    trip, weighted by the median running time on a weekday (Tue 2026-12-15).
z = zipfile.ZipFile(GTFS)
read = lambda n, **k: pd.read_csv(io.BytesIO(z.read(n)), **k)
routes = read("routes.txt"); rail = set(routes[routes.route_type == 1].route_id)
cal = read("calendar.txt")
svc = set(cal[(cal.tuesday == 1) & (cal.start_date <= 20261215) & (cal.end_date >= 20261215)].service_id)
trips = read("trips.txt", usecols=["route_id", "service_id", "trip_id"])
trips = trips[trips.route_id.isin(rail) & trips.service_id.isin(svc)]
parent = dict(read("stops.txt", usecols=["stop_id", "parent_station"]).values)
keep = set(trips.trip_id)
st = pd.concat(ch[ch.trip_id.isin(keep)] for ch in pd.read_csv(
    io.BytesIO(z.read("stop_times.txt")), chunksize=2_000_000,
    usecols=["trip_id", "arrival_time", "departure_time", "stop_id", "stop_sequence"]))
st = st.merge(trips[["trip_id", "route_id"]], on="trip_id").sort_values(["trip_id", "stop_sequence"])
secs = lambda t: sum(int(x) * m for x, m in zip(t.split(":"), (3600, 60, 1)))
st["sta"] = st.stop_id.map(parent); st["dep"] = st.departure_time.map(secs); st["arr"] = st.arrival_time.map(secs)
nx = st.groupby("trip_id").shift(-1)
e = pd.DataFrame({"line": st.route_id, "a": st.sta, "b": nx.sta, "run": nx.arr - st.dep}).dropna()
e = e[e.a != e.b].groupby(["line", "a", "b"]).run.median().reset_index()
NAMES = {"Red": "Red", "Blue": "Blue", "Brn": "Brown", "G": "Green", "Org": "Orange",
         "Pink": "Pink", "P": "Purple", "Y": "Yellow"}            # GTFS route_id -> name on the card
edges = [(NAMES[l], int(a), int(b), r / 60) for l, a, b, r in e.values]

# 2. Shortest trip between every pair of stations. A node is (station, line), so changing lines
#    costs TRANSFER_MIN and the route knows which lines it uses.
adj, lines_at = {}, {}
for l, a, b, m in edges:
    adj.setdefault((a, l), []).append(((b, l), m))
    lines_at.setdefault(a, set()).add(l); lines_at.setdefault(b, set()).add(l)

def dijkstra(src):
    dist, prev, pq = {}, {}, []
    for l in lines_at[src]:
        dist[(src, l)] = 0; heapq.heappush(pq, (0, (src, l)))
    while pq:
        d, u = heapq.heappop(pq)
        if d > dist[u]: continue
        steps = adj.get(u, []) + [((u[0], l2), TRANSFER_MIN) for l2 in lines_at[u[0]] if l2 != u[1]]
        for v, w in steps:
            if d + w < dist.get(v, 1e9):
                dist[v] = d + w; prev[v] = u; heapq.heappush(pq, (d + w, v))
    return dist, prev

# 3. Train incidents -> the track section (between two consecutive stations) they were reported nearest to.
S = {s["id"]: s for s in json.load(open("data/stations.json"))}
to_utm = lambda pts: gpd.GeoSeries(gpd.points_from_xy(*zip(*pts)), crs=4326).to_crs(UTM)
xy = dict(zip(S, to_utm([S[i]["lonlat"] for i in S])))
segs = sorted({tuple(sorted((a, b))) for _, a, b, _ in edges if a in xy and b in xy})
seg_geom = [LineString([xy[a], xy[b]]) for a, b in segs]
tree = STRtree(seg_geom)
crimes = gpd.read_file("data-raw/cta_crimes_36mo.geojson")
crimes = crimes[crimes.geometry.notna()].to_crs(UTM)
train = crimes[crimes.location_description.isin(["CTA TRAIN", 'CTA "L" TRAIN'])]
seg_n = np.zeros(len(segs))
for p in train.geometry:
    k = tree.nearest(p)
    if seg_geom[k].distance(p) <= 300: seg_n[k] += 1        # within 300 m of the track
seg_idx = {s: i for i, s in enumerate(segs)}

def ranked_rate(i):   # per-entry rate, only for stations with 10+ incidents (see build_cards.py)
    f = S[i]["safety"]
    return f.get("per_100k_entries") if f.get("city_percentile") is not None else None

L, risks, trains = {}, [], []
ids = sorted(i for i in S if i in lines_at)          # State/Lake is closed, so it has no trains
for o in ids:
    dist, prev = dijkstra(o); row = {}
    for d in ids:
        if d == o: continue
        cands = [(dist[(d, l)], (d, l)) for l in lines_at[d] if (d, l) in dist]
        if not cands: continue
        minutes, node = min(cands)
        path = [node]
        while path[-1] in prev: path.append(prev[path[-1]])
        via, lines = [], []
        for s_, l in reversed(path):
            if not via or via[-1] != s_: via.append(s_)
            if not lines or lines[-1] != l: lines.append(l)
        rs = [ranked_rate(s_) for s_ in via if ranked_rate(s_) is not None]
        tinc = sum(seg_n[seg_idx[k]] for k in (tuple(sorted(p)) for p in zip(via, via[1:])) if k in seg_idx) / YEARS
        risk = round(float(np.mean(rs)), 2) if rs else None
        row[str(d)] = {"lines": lines, "via": via, "transfers": len(lines) - 1, "ride_min": round(minutes),
                       "risk": risk, "n_ranked": len(rs), "train_incidents_yr": round(float(tinc), 1)}
        if risk is not None: risks.append(risk)
        trains.append(tinc)
    L[str(o)] = row
c = q(risks)
out["l"] = L
out["l_city"] = {"median_risk": c["median"], "q1": c["q1"], "q3": c["q3"], "train_incidents_yr": q(trains)}
out["meta"]["notes"]["l"] = (
    "Route = fastest L trip on the weekday timetable, with 5 minutes for each change of line. "
    "risk = average reported incidents per 100,000 entries at the stations the train stops at (stations with "
    "10+ incidents only). train_incidents_yr = incidents reported on trains, placed on the nearest track section "
    "within 300 m, per year, summed over the sections you ride; it is a count, not per rider. "
    "State/Lake is closed for rebuilding, so it has no trips.")
out["meta"]["sources"]["l"] = "CTA GTFS 2026-11-06; Chicago Police crimes (ijzp-q8t2); CTA L station entries (5neh-572f)"
print("L:", len(ids), "stations,", sum(len(v) for v in L.values()), "pairs", out["l_city"])

# ---------------------------------------------------------------- bus
sh = gpd.read_file("data-raw/bus_routes_shapes_2022.geojson").to_crs(UTM)
names = sh.groupby("route_id").route_long_name.first()
miles = sh.assign(mi=sh.length / 1609.344).groupby("route_id").mi.mean()    # average of the directions
rbuf = sh.dissolve(by="route_id").reset_index()[["route_id", "geometry"]]
rbuf["geometry"] = rbuf.buffer(60)       # police locations are block-level: allow about half a block
bus_inc = crimes[crimes.location_description.isin(["CTA BUS", "CTA BUS STOP"])]
rides = pd.read_csv("data-raw/cta_bus_rides_daily_2023_2026.csv", dtype={"route": str})
rides = rides[(rides.date >= "2023-12-01") & (rides.date < "2026-10-01")].groupby("route").rides.sum()
j = gpd.sjoin(bus_inc[["id", "date", "geometry"]], rbuf, predicate="within")
# An incident on a street served by several routes is shared between them by ridership.
j["r"] = j.route_id.map(rides).fillna(0) + 1
j["w"] = j.r / j.groupby("id").r.transform("sum")
j["d"] = pd.to_datetime(j.date, format="%m/%d/%Y %I:%M:%S %p")
inc_all = j.groupby("route_id").w.sum()
inc_ride = j[j.d < "2026-10-01"].groupby("route_id").w.sum()   # ridership ends Sep 30, 2026
BUS = {}
for r in rbuf.route_id:
    n, mi = float(inc_all.get(r, 0)), float(miles[r])
    per_ride = (round(float(inc_ride.get(r, 0)) / rides[r] * 1e5, 2)
                if n >= 10 and r in rides.index and rides[r] > 0 else None)
    BUS[r] = {"name": names[r], "incidents": round(n, 1), "per_yr": round(n / YEARS, 1), "miles": round(mi, 1),
              "per_mile_yr": round(n / YEARS / mi, 2) if n >= 10 and mi > 0 else None,
              "per_100k_rides": per_ride, "rides": int(rides.get(r, 0))}
pm = [v["per_mile_yr"] for v in BUS.values() if v["per_mile_yr"] is not None]
pr = [v["per_100k_rides"] for v in BUS.values() if v["per_100k_rides"] is not None]
c1, c2 = q(pm), q(pr)
out["bus"] = BUS
out["bus_city"] = {"median_per_mile_yr": c1["median"], "q1": c1["q1"], "q3": c1["q3"],
                   "median_per_100k_rides": c2["median"], "q1_rides": c2["q1"], "q3_rides": c2["q3"],
                   "ranked_routes": len(pr), "unmatched_incidents": int(len(bus_inc) - j.id.nunique())}
out["meta"]["notes"]["bus"] = (
    "CTA BUS and BUS STOP incidents within 60 m of a route (2022 route shapes). Where routes share a street, "
    "each incident is split between them by ridership. per_100k_rides uses Dec 2023-Sep 2026 on both sides "
    "because ridership ends Sep 30, 2026. Routes with fewer than 10 incidents are not rated.")
out["meta"]["sources"]["bus"] = "Chicago Police crimes (ijzp-q8t2); CTA bus ridership by route (jyb9-n7fm); CTA route shapes"
print("bus:", len(BUS), "routes", out["bus_city"])

# ---------------------------------------------------------------- car
CACHE = sys.argv[sys.argv.index("--car-routes") + 1] if "--car-routes" in sys.argv else None
if not SKIP_CAR and CACHE and os.path.exists(CACHE):
    car_routes = gpd.read_file(CACHE)
elif not SKIP_CAR:
    import r5py
    OSM, ORIG = sys.argv[2], sys.argv[3]
    pts = gpd.read_file(ORIG)[["id", "geometry"]]
    pairs = pts.merge(pts, how="cross", suffixes=("_o", "_d"))
    pairs = pairs[pairs.id_o != pairs.id_d].reset_index(drop=True); pairs["pid"] = range(len(pairs))
    tmp = os.path.join(tempfile.mkdtemp(), "gtfs.zip")       # R5 rejects CTA's empty frequencies.txt
    with zipfile.ZipFile(tmp, "w") as dst:
        for n in z.namelist():
            if n.endswith(".txt") and n != "frequencies.txt": dst.writestr(n, z.read(n))
    net = r5py.TransportNetwork(OSM, [tmp])
    it = r5py.DetailedItineraries(
        net, departure=datetime.datetime(2026, 12, 15, 8, 0), transport_modes=[r5py.TransportMode.CAR],
        origins=gpd.GeoDataFrame({"id": pairs.pid}, geometry=pairs.geometry_o, crs=4326),
        destinations=gpd.GeoDataFrame({"id": pairs.pid}, geometry=pairs.geometry_d, crs=4326))
    best = it.groupby(["from_id", "option"]).travel_time.sum().reset_index().sort_values("travel_time").drop_duplicates("from_id")
    it = gpd.GeoDataFrame(it.merge(best[["from_id", "option"]], on=["from_id", "option"]), geometry="geometry", crs=4326)
    it = it[it.transport_mode.astype(str).str.contains("CAR")]
    car_routes = it.dissolve(by="from_id").reset_index()[["from_id", "geometry"]].merge(
        pairs[["pid", "id_o", "id_d"]], left_on="from_id", right_on="pid")
    if CACHE: gpd.GeoDataFrame(car_routes, geometry="geometry", crs=4326).to_file(CACHE, driver="GPKG")
if not SKIP_CAR:
    sys.path.insert(0, os.path.dirname(__file__))
    from along_car import car_part
    res = car_part(gpd.GeoDataFrame(car_routes, geometry="geometry", crs=4326))
    out["meta"]["notes"]["car"] = res.pop("_car_note")
    out["meta"]["sources"]["car"] = "Chicago Traffic Crashes (85ca-t3if); CMAP VMT; OpenStreetMap via r5py"
    out.update(res)

with open("data/along.json", "w") as f:
    json.dump(out, f, separators=(",", ":"))
print("wrote data/along.json", round(os.path.getsize("data/along.json") / 1e6, 1), "MB")
