"""
The CTA route behind each trip time: which bus or L line you ride, and for how long.

Output: data/legs.json, read by the site's trip page ("Your route" strip under From / To).
  {"ids": [...77 area ids...], "depart": "...",
   "legs": {"<from id>-<to id>": [[mode, line, minutes], ...]}}
  mode = "walk", "bus", "rail" (the L); line = the CTA route name ("" for walking);
  minutes = time on that leg, waiting at the stop included in the ride that follows.

Same inputs as build_od.py: the trips start and end at each area's population centre (data/od.json "origins"),
on the same weekday, using R5's DetailedItineraries. One departure (8:00 am) is routed, so these legs show
a real route; the site's door-to-door minutes stay the median over the 8-9 am hour from build_od.py.

Run on a computer with Java 21 and `pip install r5py geopandas`, from the repo's top folder:
  python3 pipeline/build_legs.py chicago.osm.pbf google_transit.zip --max-memory 8G
--max-memory is r5py's own setting for Java's memory (default: 80% of RAM, which can starve the rest of the
computer). 8G suits a 16 GB computer; use 5G on an 8 GB one. If the run stops, run the same command again:
it picks up after the last origin it saved.
"""
import sys, json, zipfile, tempfile, os, datetime, csv, io, time, warnings
import pandas as pd, geopandas as gpd, r5py
from shapely.geometry import Point

osm, gtfs = sys.argv[1:3]
# keep the progress lines readable: these two warnings are expected here and harmless
warnings.filterwarnings("ignore", message="The provided departure time window")   # we want one departure
warnings.filterwarnings("ignore", category=RuntimeWarning, module="shapely")      # r5py drawing very short legs
DEPART = datetime.datetime(2026, 12, 15, 8, 0)   # same Tuesday as build_od.py
WINDOW = datetime.timedelta(minutes=1)

# R5 samples `monteCarloDraws` departure times inside the window (r5py sets 60). Two problems with 60 here:
# 1. With a 1-minute window the step between samples is 60 s / 60 = 1 s, which R5 rounds down to 0 s, so it
#    adds 8:00 to its list forever until Java runs out of memory ("OutOfMemoryError: Java heap space"
#    in generateDepartureTimesToSample). That was the crash, not the size of Chicago.
# 2. Each extra sample is another full route search: 60 of them made one origin take over 20 minutes.
# We want one route leaving at 8:00, so ask for 1 sample. r5py has no setting for it, so we wrap the
# class that builds the request and change that one number after r5py has filled in the rest.
_RegionalTask = r5py.r5.regional_task.RegionalTask
_original_init = _RegionalTask.__init__
def _one_departure(self, *args, **kwargs):
    _original_init(self, *args, **kwargs)
    self._regional_task.monteCarloDraws = 1
_RegionalTask.__init__ = _one_departure

# route as many trips at once as the computer has CPU cores (r5py's default is half of them)
r5py.DetailedItineraries.NUM_THREADS = os.cpu_count() or 2

od = json.load(open("data/od.json"))
ids = od["ids"]
pts = gpd.GeoDataFrame({"id": ids}, geometry=[Point(*od["origins"][str(i)]) for i in ids], crs=4326)

# CTA's GTFS ships an empty frequencies.txt, which R5 refuses: copy the feed without it (as in build_od.py)
tmp = os.path.join(tempfile.mkdtemp(), "gtfs.zip")
with zipfile.ZipFile(gtfs) as src, zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as dst:
    for name in src.namelist():
        if name.endswith(".txt") and name != "frequencies.txt":
            dst.writestr(name, src.read(name))
    # route id -> the name riders know: "Blue" for the L, "#66 Chicago" for a bus
    routes = {r["route_id"]: (r["route_long_name"] if r["route_type"] == "1" else f"#{r['route_short_name']} {r['route_long_name']}")
              for r in csv.DictReader(io.TextIOWrapper(src.open("routes.txt"), encoding="utf-8-sig"))}

print("Building the street + transit network (takes a few minutes)...", flush=True)
net = r5py.TransportNetwork(osm, [tmp])
start = time.time()
OUT = "data/legs.json"
# one origin at a time (77 small batches): progress shows, and a stopped run carries on where it left off
legs = json.load(open(OUT))["legs"] if os.path.exists(OUT) else {}
for k, (_, o) in enumerate(pts.iterrows()):
    if all(f"{o.id}-{d}" in legs or d == o.id for d in ids):
        continue
    # this origin to the other 76 areas in one go (r5py routes several pairs at once, one per 2 CPU cores)
    df = pd.DataFrame(r5py.DetailedItineraries(net, origins=pts[pts.id == o.id], destinations=pts[pts.id != o.id],
                                               departure=DEPART, departure_time_window=WINDOW,
                                               transport_modes=[r5py.TransportMode.TRANSIT, r5py.TransportMode.WALK],
                                               snap_to_network=True).drop(columns="geometry"))
    for (f, t), g in df.groupby(["from_id", "to_id"]):
        # R5 can return several options; keep the quickest one
        opt = min(g.groupby("option"), key=lambda kv: (kv[1].travel_time.sum() + kv[1].wait_time.sum()))[1]
        out = []
        for _, r in opt.sort_values("segment").iterrows():
            mode = str(r.transport_mode).split(".")[-1].lower()
            mode = "rail" if mode in ("rail", "subway", "tram") else "bus" if mode == "bus" else "walk"
            m = ((r.travel_time if pd.notna(r.travel_time) else pd.Timedelta(0)) + (r.wait_time if pd.notna(r.wait_time) else pd.Timedelta(0))).total_seconds() / 60
            line = routes.get(str(r.route_id), str(r.route_id)) if mode != "walk" else ""
            if out and out[-1][0] == "walk" and mode == "walk":      # merge back-to-back walks
                out[-1][2] += m
                continue
            out.append([mode, line, m])
        legs[f"{f}-{t}"] = [[a, b, round(c)] for a, b, c in out if round(c) > 0 or a != "walk"]
    # write to a temporary file first, so a run stopped mid-save never leaves a broken legs.json
    with open(OUT + ".tmp", "w") as fh:
        json.dump({"ids": ids, "depart": DEPART.isoformat(), "legs": legs}, fh, separators=(",", ":"))
    os.replace(OUT + ".tmp", OUT)
    print(f"{k + 1}/77 origins, {len(legs)} pairs, {(time.time() - start) / 60:.0f} min so far", flush=True)
