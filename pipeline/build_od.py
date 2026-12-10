"""
Trip times between Chicago's 77 community areas: CTA (walk + train/bus) vs car.

Output: data/od_times.json, read by the site as a 77 x 77 lookup.
  transit[i][j]  = median minutes from area ids[i] to area ids[j] on CTA, leaving at any
                   minute between 8 and 9 am on a weekday (so waiting at the stop is included)
  transit_lo/hi  = 25th / 75th percentile over that hour (lucky vs unlucky with the timetable)
  car[i][j]      = minutes by car at the speed limit (NO traffic, NO parking search)

Run on a computer with Java 21 and `pip install r5py geopandas`:
  python3 pipeline/build_od.py chicago.osm.pbf google_transit.zip \
      data-raw/community_areas.geojson cb_2022_17_bg_500k.shp htaindex2022_blkgrps_IL.csv
chicago.osm.pbf = Geofabrik's Illinois extract cut to Chicago (keeps R5 fast):
  osmium extract -b -88.0,41.60,-87.50,42.07 illinois-latest.osm.pbf -o chicago.osm.pbf -s complete_ways
"""
import sys, json, zipfile, datetime, tempfile, os
import pandas as pd, geopandas as gpd, r5py

osm, gtfs, ca_path, bg_path, ht_path = sys.argv[1:6]
DEPART = datetime.datetime(2026, 12, 15, 8, 0)   # a Tuesday inside the GTFS calendar
WINDOW = datetime.timedelta(hours=1)

# 1. Where does each area "start"? The population-weighted centre of its 2022 block groups,
#    so a trip starts where people actually live, not in a park or a rail yard.
ca = gpd.read_file(ca_path).to_crs(26916)          # UTM 16N: metres, so averaging x/y is fair
ca["id"] = ca["area_numbe"].astype(int)
bg = gpd.read_file(bg_path).to_crs(26916)
ht = pd.read_csv(ht_path, usecols=["blkgrp", "population"])
ht["GEOID"] = ht["blkgrp"].astype(str).str.strip('"')
bg = bg.merge(ht[["GEOID", "population"]], on="GEOID")
bg["geometry"] = bg.representative_point()
j = gpd.sjoin(bg, ca[["id", "geometry"]], predicate="within")
j["wx"], j["wy"] = j.geometry.x * j.population, j.geometry.y * j.population
g = j.groupby("id").agg(wx=("wx", "sum"), wy=("wy", "sum"), pop=("population", "sum")).reset_index()
pts = gpd.GeoDataFrame(g[["id"]], geometry=gpd.points_from_xy(g.wx / g["pop"], g.wy / g["pop"]),
                       crs=26916).to_crs(4326)

# 2. CTA's GTFS ships an empty frequencies.txt, which R5 refuses: copy the feed without it.
tmp = os.path.join(tempfile.mkdtemp(), "gtfs.zip")
with zipfile.ZipFile(gtfs) as src, zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as dst:
    for name in src.namelist():
        if name.endswith(".txt") and name != "frequencies.txt":
            dst.writestr(name, src.read(name))

# 3. Route every pair, both modes, with R5 (the routing engine behind Conveyal).
net = r5py.TransportNetwork(osm, [tmp])
common = dict(origins=pts, destinations=pts, departure=DEPART, max_time=datetime.timedelta(hours=3))
tr = r5py.TravelTimeMatrix(net, transport_modes=[r5py.TransportMode.TRANSIT, r5py.TransportMode.WALK],
                           departure_time_window=WINDOW, percentiles=[25, 50, 75], **common)
car = r5py.TravelTimeMatrix(net, transport_modes=[r5py.TransportMode.CAR], **common)

# 4. Reshape to square tables (row = from, column = to); null = no trip under 3 hours.
ids = sorted(pts["id"].tolist())
def square(df, col):
    t = df.pivot(index="from_id", columns="to_id", values=col).reindex(index=ids, columns=ids)
    return [[None if pd.isna(v) else int(v) for v in row] for row in t.values]

out = {
    "ids": ids,
    "origins": {int(r.id): [round(r.geometry.x, 5), round(r.geometry.y, 5)] for r in pts.itertuples()},
    "transit": square(tr, "travel_time_p50"),
    "transit_lo": square(tr, "travel_time_p25"),
    "transit_hi": square(tr, "travel_time_p75"),
    "car": square(car, "travel_time"),
    "meta": {
        "departure": "Weekday, leaving between 8 and 9 am (" + DEPART.date().isoformat() + ")",
        "gtfs": "CTA GTFS published 2026-11-06 (timetable, not actual service)",
        "osm": "OpenStreetMap Illinois extract (Geofabrik, 2026-12-08)",
        "transit_method": "Door to door: walk to the stop, wait, ride, transfer, walk. Median over every departure minute in the hour; lo/hi = 25th/75th percentile.",
        "car_method": "Fastest route at OSM speed limits. Leaves out traffic, walking to and from the car and looking for parking, so it is a best case for driving.",
        "origin_method": "Each area starts and ends at its population-weighted centre (2022 block groups), not at a specific address.",
    },
}
with open("data/od_times.json", "w") as f:
    json.dump(out, f, separators=(",", ":"))
print("wrote data/od_times.json:", len(ids), "areas")
