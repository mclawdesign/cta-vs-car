"""
The real CTA routes for the drone's ground legs: from a neighborhood to its hub, and from the other hub onward.

Only the legs the drone trips actually use (data/aerial.json "best"): about 200 pairs, not 77 x 77, so this runs
in minutes, not hours. Same method as build_legs.py (r5py DetailedItineraries, one departure at 8:00 am on the
same Tuesday, the monteCarloDraws=1 fix). The neighborhood end is its population centre (data/od.json "origins");
the hub end is the hub's own station or site (data/aerial.json "hubs" ll).

Output: data/aerial_legs.json
  {"depart": "...", "legs": {"a<area>-h<hub index>": [[mode, line, minutes], ...],   # to the hub
                             "h<hub index>-a<area>": [...]}}                          # from the hub
  mode = "walk", "bus", "rail"; line = the CTA route name ("" for walking). The site still uses the trip minutes
  in aerial.json (neighborhood level, 8-9 am median); these legs show which lines you'd ride.

Run from the repo's top folder (needs Java 21 and `pip install r5py`), after build_aerial.py:
  python3 pipeline/build_aerial_legs.py chicago.osm.pbf google_transit.zip --max-memory 8G
"""
import sys, json, zipfile, tempfile, os, datetime, csv, io, warnings
import pandas as pd, geopandas as gpd, r5py
from shapely.geometry import Point

osm, gtfs = sys.argv[1:3]
warnings.filterwarnings("ignore", message="The provided departure time window")
warnings.filterwarnings("ignore", category=RuntimeWarning, module="shapely")
DEPART = datetime.datetime(2026, 12, 15, 8, 0)

# one departure, not 60 (see build_legs.py: 60 draws in a 1-minute window loops forever)
_RegionalTask = r5py.r5.regional_task.RegionalTask
_init = _RegionalTask.__init__
def _one_departure(self, *a, **k):
    _init(self, *a, **k)
    self._regional_task.monteCarloDraws = 1
_RegionalTask.__init__ = _one_departure
r5py.DetailedItineraries.NUM_THREADS = os.cpu_count() or 2

od = json.load(open("data/od.json")); A = json.load(open("data/aerial.json"))
ids, hubs, links = A["ids"], A["hubs"], A["links"]
need_to, need_from = set(), set()      # (area, hub index)
for i, row in enumerate(A["best"]):
    for j, b in enumerate(row):
        if not b:
            continue
        L = links[b[0]]
        fr, to = (L["a"], L["b"]) if b[1] == 0 else (L["b"], L["a"])
        if hubs[fr]["ca"] != ids[i]: need_to.add((ids[i], fr))
        if hubs[to]["ca"] != ids[j]: need_from.add((ids[j], to))

area_pt = lambda a: Point(*od["origins"][str(a)])
hub_pt = lambda h: Point(*hubs[h]["ll"])

tmp = os.path.join(tempfile.mkdtemp(), "gtfs.zip")
with zipfile.ZipFile(gtfs) as src, zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as dst:
    for name in src.namelist():
        if name.endswith(".txt") and name != "frequencies.txt":
            dst.writestr(name, src.read(name))
    routes = {r["route_id"]: (r["route_long_name"] if r["route_type"] == "1" else f"#{r['route_short_name']} {r['route_long_name']}")
              for r in csv.DictReader(io.TextIOWrapper(src.open("routes.txt"), encoding="utf-8-sig"))}

print(f"{len(need_to)} legs to a hub, {len(need_from)} from a hub. Building the network...", flush=True)
net = r5py.TransportNetwork(osm, [tmp])

def route(pairs):
    """pairs: [(key, from point, to point)] -> {key: [[mode, line, minutes], ...]}"""
    o = gpd.GeoDataFrame({"id": [k for k, _, _ in pairs]}, geometry=[p for _, p, _ in pairs], crs=4326)
    d = gpd.GeoDataFrame({"id": [k for k, _, _ in pairs]}, geometry=[q for _, _, q in pairs], crs=4326)
    df = pd.DataFrame(r5py.DetailedItineraries(net, origins=o, destinations=d, departure=DEPART,
                                               departure_time_window=datetime.timedelta(minutes=1),
                                               transport_modes=[r5py.TransportMode.TRANSIT, r5py.TransportMode.WALK],
                                               snap_to_network=True).drop(columns="geometry"))
    res = {}
    for k, g in df.groupby("from_id"):
        g = g[g.to_id == k]
        if g.empty or g.option.isna().all():
            continue
        opt = min(g.groupby("option"), key=lambda kv: (kv[1].travel_time.sum() + kv[1].wait_time.sum()))[1]
        out = []
        for _, r in opt.sort_values("segment").iterrows():
            mode = str(r.transport_mode).split(".")[-1].lower()
            mode = "rail" if mode in ("rail", "subway", "tram") else "bus" if mode == "bus" else "walk"
            m = ((r.travel_time if pd.notna(r.travel_time) else pd.Timedelta(0)) + (r.wait_time if pd.notna(r.wait_time) else pd.Timedelta(0))).total_seconds() / 60
            line = routes.get(str(r.route_id), str(r.route_id)) if mode != "walk" else ""
            if out and out[-1][0] == "walk" and mode == "walk":
                out[-1][2] += m
                continue
            out.append([mode, line, m])
        res[k] = [[a, b, round(c)] for a, b, c in out if round(c) > 0 or a != "walk"]
    return res

legs = {}
legs.update(route([(f"a{a}-h{h}", area_pt(a), hub_pt(h)) for a, h in sorted(need_to)]))
print(f"{len(legs)} done", flush=True)
legs.update(route([(f"h{h}-a{a}", hub_pt(h), area_pt(a)) for a, h in sorted(need_from)]))
with open("data/aerial_legs.json.tmp", "w") as fh:
    json.dump({"depart": DEPART.isoformat(), "legs": legs}, fh, separators=(",", ":"))
os.replace("data/aerial_legs.json.tmp", "data/aerial_legs.json")
print(f"wrote data/aerial_legs.json: {len(legs)} of {len(need_to) + len(need_from)} legs routed", flush=True)
