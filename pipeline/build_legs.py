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

Run on a computer with Java 21 and `pip install r5py geopandas`:
  python3 pipeline/build_legs.py chicago.osm.pbf google_transit.zip
"""
import sys, json, zipfile, tempfile, os, datetime, csv, io
import pandas as pd, geopandas as gpd, r5py
from shapely.geometry import Point

osm, gtfs = sys.argv[1:3]
DEPART = datetime.datetime(2026, 12, 15, 8, 0)   # same Tuesday as build_od.py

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

net = r5py.TransportNetwork(osm, [tmp])
OUT = "data/legs.json"
# one origin at a time (77 small batches): progress shows, and a stopped run carries on where it left off
legs = json.load(open(OUT))["legs"] if os.path.exists(OUT) else {}
for k, (_, o) in enumerate(pts.iterrows()):
    if all(f"{o.id}-{d}" in legs or d == o.id for d in ids):
        continue
    # destinations in groups of 3: routing many at once runs out of Java memory
    dests = pts[pts.id != o.id]
    parts = [r5py.DetailedItineraries(net, origins=pts[pts.id == o.id], destinations=dests.iloc[i:i + 3],
                                      departure=DEPART, departure_time_window=datetime.timedelta(minutes=1),
                                      transport_modes=[r5py.TransportMode.TRANSIT, r5py.TransportMode.WALK],
                                      snap_to_network=True).drop(columns="geometry")
             for i in range(0, len(dests), 3)]
    df = pd.DataFrame(pd.concat(parts))
    for (f, t), g in df.groupby(["from_id", "to_id"]):
        # R5 can return several options; keep the quickest one
        opt = min(g.groupby("option"), key=lambda kv: (kv[1].travel_time.sum() + kv[1].wait_time.sum()))[1]
        out = []
        for _, r in opt.sort_values("segment").iterrows():
            mode = str(r.transport_mode).split(".")[-1].lower()
            mode = "rail" if mode in ("rail", "subway", "tram") else "bus" if mode == "bus" else "walk"
            m = ((r.travel_time if pd.notna(r.travel_time) else pd.Timedelta(0)) + (r.wait_time if pd.notna(r.wait_time) else pd.Timedelta(0))).total_seconds() / 60
            line = routes.get(str(r.route), str(r.route)) if mode != "walk" else ""
            if out and out[-1][0] == "walk" and mode == "walk":      # merge back-to-back walks
                out[-1][2] += m
                continue
            out.append([mode, line, m])
        legs[f"{f}-{t}"] = [[a, b, round(c)] for a, b, c in out if round(c) > 0 or a != "walk"]
    json.dump({"ids": ids, "depart": DEPART.isoformat(), "legs": legs}, open(OUT, "w"), separators=(",", ":"))
    print(f"{k + 1}/77 origins, {len(legs)} pairs", flush=True)
