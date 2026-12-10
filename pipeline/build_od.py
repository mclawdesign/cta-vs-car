"""
Trip times between Chicago's 77 community areas: CTA (walk + train/bus) vs car.

Output: data-raw/od_times.json (build_cards.py copies it to data/od.json for the site), a 77 x 77 lookup.
  transit[i][j]  = median minutes from area ids[i] to area ids[j] on CTA, leaving at any
                   minute between 8 and 9 am on a weekday (so waiting at the stop is included)
  transit_lo/hi  = 25th / 75th percentile over that hour (lucky vs unlucky with the timetable)
  car_freeflow   = minutes by car at the speed limit (no traffic)
  car_drive      = car_freeflow x 1.589: TomTom 2025 says Chicago's morning rush takes 58.9% longer than free flow
  car            = car_drive + 9 min looking for a space (INRIX: Chicago drivers spend 9 min a trip on street parking)
  car_miles      = road distance of the fastest car route (for fuel + upkeep cost per trip)
  parking        = meter rate where the trip ends, by City of Chicago meter zone (ParkChicago)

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

# Real-world adjustments for driving (each one sourced; see meta.sources below)
RUSH_FACTOR = 1.589        # TomTom Traffic Index 2025, Chicago: morning rush congestion level 58.9%
PARK_SEARCH_MIN = 9        # INRIX "Parking Pain" study (2017): 9 min a trip looking for street parking in Chicago
# ParkChicago meter zones (official rates, 8 am-9/10 pm). Areas not listed = neighborhood meters ($2.50/hr);
# many side streets there are free, so the site should say "up to".
METER_ZONE = {32: ("Loop", 7.00),                    # Wacker - Congress - lake
              8: ("Central Business District", 4.75),  # Near North: lake - North Ave - Halsted - Roosevelt
              28: ("West Loop", 4.75)}                 # Near West: Grand - I-290 - Ashland - Halsted
NEIGHBORHOOD_METER = ("Neighborhood meters", 2.50)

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

# 3b. Road distance of each car route (the matrix gives minutes only). DetailedItineraries routes
#     pairs one-to-one, so list every (from, to) pair explicitly. Takes ~6 minutes.
pairs = pts.merge(pts, how="cross", suffixes=("_o", "_d"))
pairs = pairs[pairs.id_o != pairs.id_d].reset_index(drop=True)
pairs["pid"] = range(len(pairs))
it = r5py.DetailedItineraries(
    net, departure=DEPART, transport_modes=[r5py.TransportMode.CAR],
    origins=gpd.GeoDataFrame({"id": pairs.pid}, geometry=pairs.geometry_o, crs=4326),
    destinations=gpd.GeoDataFrame({"id": pairs.pid}, geometry=pairs.geometry_d, crs=4326))
legs = it.groupby(["from_id", "option"]).agg(m=("distance", "sum"), t=("travel_time", "sum")).reset_index()
best = legs.sort_values("t").drop_duplicates("from_id").merge(pairs[["pid", "id_o", "id_d"]], left_on="from_id", right_on="pid")
dist = best.drop(columns=["from_id"]).rename(columns={"id_o": "from_id", "id_d": "to_id"})
dist["miles"] = dist["m"] / 1609.344

# 4. Reshape to square tables (row = from, column = to); null = no trip under 3 hours.
ids = sorted(pts["id"].tolist())
def square(df, col):
    t = df.pivot(index="from_id", columns="to_id", values=col).reindex(index=ids, columns=ids)
    return [[None if pd.isna(v) else int(v) for v in row] for row in t.values]

def adjust(rows, f):
    return [[None if v is None else f(v) for v in row] for row in rows]
free = square(car, "travel_time")
drive = adjust(free, lambda v: round(v * RUSH_FACTOR))
md = dist.pivot(index="from_id", columns="to_id", values="miles").reindex(index=ids, columns=ids)
miles = [[0.0 if a == b else (None if pd.isna(v) else round(float(v), 1)) for b, v in zip(ids, row)] for a, row in zip(ids, md.values)]

out = {
    "ids": ids,
    "origins": {int(r.id): [round(r.geometry.x, 5), round(r.geometry.y, 5)] for r in pts.itertuples()},
    "transit": square(tr, "travel_time_p50"),
    "transit_lo": square(tr, "travel_time_p25"),
    "transit_hi": square(tr, "travel_time_p75"),
    "car_freeflow": free,
    "car_drive": drive,
    "car": [[0 if i == j else (None if v is None else v + PARK_SEARCH_MIN) for j, v in enumerate(row)] for i, row in enumerate(drive)],
    "car_miles": miles,
    "parking": {i: {"zone": METER_ZONE.get(i, NEIGHBORHOOD_METER)[0], "meter_usd_hr": METER_ZONE.get(i, NEIGHBORHOOD_METER)[1],
                    "free_side_streets_likely": i not in METER_ZONE} for i in ids},
    "meta": {
        "departure": "Weekday, leaving between 8 and 9 am (" + DEPART.date().isoformat() + ")",
        "gtfs": "CTA GTFS published 2026-11-06 (timetable, not actual service)",
        "osm": "OpenStreetMap Illinois extract (Geofabrik, 2026-12-08)",
        "transit_method": "Door to door: walk to the stop, wait, ride, transfer, walk. Median over every departure minute in the hour; lo/hi = 25th/75th percentile.",
        "car_method": "Fastest route at OSM speed limits, x1.589 for Chicago's morning rush (TomTom 2025), + 9 minutes looking for parking (INRIX). Walking from the parking spot is not included.",
        "parking_method": "Meter rate in the destination's City of Chicago meter zone. Outside downtown, many side streets are free, so treat $2.50/hr as an upper bound.",
        "sources": {
            "congestion": "TomTom Traffic Index 2025, Chicago: https://www.tomtom.com/traffic-index/chicago-traffic/",
            "parking_search": "INRIX Parking Pain study (2017), Chicago 9 min/trip on-street, via DNAinfo: https://www.dnainfo.com/chicago/20170712/downtown/chicago-parking-most-expensive-in-us",
            "meter_rates": "ParkChicago rates and hours: https://parkchicago.com/rates-hours",
        },
        "origin_method": "Each area starts and ends at its population-weighted centre (2022 block groups), not at a specific address.",
    },
}
with open("data-raw/od_times.json", "w") as f:
    json.dump(out, f, separators=(",", ":"))
print("wrote data-raw/od_times.json:", len(ids), "areas")
