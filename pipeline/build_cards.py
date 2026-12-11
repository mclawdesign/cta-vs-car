"""
Build precomputed card data for the CTA vs car simulator.

Input  : data-raw/stations.geojson, data-raw/cta_crimes_36mo.geojson
         (optional) CTA "L" Station Entries Daily Totals CSV  -> data portal id 5neh-572f
Output : data/stations.json  (one record per L station, keyed by MAP_ID)
         data/areas.json     (one record per community area 1-77)
         data/meta.json      (citywide baselines, method notes, data sources)

Run from the project root:
  python3 pipeline/build_cards.py [path/to/ridership.csv]
"""
import csv, json, math, re, sys, collections
from datetime import date, datetime

SNAP_M = 250            # platform/station incidents within this distance snap to a station
NIGHT = set(range(20, 24)) | set(range(0, 6))
PERSON = {"BATTERY", "ASSAULT", "ROBBERY", "CRIMINAL SEXUAL ASSAULT", "SEX OFFENSE",
          "HOMICIDE", "KIDNAPPING", "HUMAN TRAFFICKING", "INTIMIDATION", "STALKING"}
STATION_LOCS = {"CTA PLATFORM", "CTA STATION", 'CTA "L" PLATFORM', "CTA SUBWAY STATION"}
LINES = {"RED": "Red", "BLUE": "Blue", "G": "Green", "BRN": "Brown", "P": "Purple",
         "Y": "Yellow", "Pnk": "Pink", "O": "Orange"}
# ONE time window for every dataset (crimes, crashes, ridership) so the rates line up.
# To include 2026, set END to the last date ALL sources cover (e.g. ridership currently ends 2026-09-30)
# and re-export crimes/crashes for the same span.
# Roger (2026-12-07): latest 36 months, Dec 2023 - Nov 2026.
START, END = date(2023, 12, 1), date(2026, 11, 30)
SPAN_YEARS = 3                                          # 36 months -> divide by 3 for annual rates
# three 12-month periods for the "by year" mini-chart: Dec 2023-Nov 2024, Dec 2024-Nov 2025, Dec 2025-Nov 2026
PERIODS = [(date(START.year + i, 12, 1), date(START.year + i + 1, 11, 30)) for i in range(3)]
period_label = lambda a, b: f"{a:%b %y}–{b:%b %y}"

def to_date(s):
    return datetime.strptime(s[:10], "%m/%d/%Y").date()

def in_window(s, end=None):  # s like "12/31/2025 11:20:00 PM" or "12/31/2025"
    return START <= to_date(s) <= (end or END)

def dist_m(a, b):
    lat = math.radians((a[1] + b[1]) / 2)
    dx = (a[0] - b[0]) * 111320 * math.cos(lat)
    dy = (a[1] - b[1]) * 110540
    return math.hypot(dx, dy)

def in_ring(pt, ring):
    # ray casting: count how many polygon edges a horizontal ray from pt crosses
    x, y, inside = pt[0], pt[1], False
    for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1]):
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            inside = not inside
    return inside

def area_of(pt, polys):
    # polys: list of (area_id, [polygon, ...]) where polygon = [outer ring, holes...]
    for aid, parts in polys:
        for poly in parts:
            if in_ring(pt, poly[0]) and not any(in_ring(pt, h) for h in poly[1:]):
                return aid
    return None

def summarize(incs):
    n = len(incs)
    types = collections.Counter(i["primary_type"] for i in incs)
    hours = [datetime.strptime(i["date"], "%m/%d/%Y %I:%M:%S %p").hour for i in incs]
    return {
        "incidents": n,
        "per_year": {period_label(a, b): sum(1 for i in incs if a <= to_date(i["date"]) <= b) for a, b in PERIODS},
        "top_types": [{"type": t, "n": c} for t, c in types.most_common(5)],
        "person_share": round(sum(c for t, c in types.items() if t in PERSON) / n, 3) if n else None,
        "night_share": round(sum(1 for h in hours if h in NIGHT) / n, 3) if n else None,
        "confidence": "low" if n < 10 else "medium" if n < 30 else "ok",
    }

def pct_rank(values, v):
    # share of the OTHER stations with a strictly lower value (0 = lowest, 1 = highest)
    vals = [x for x in values if x is not None]
    return None if v is None else round(sum(1 for x in vals if x < v) / (len(vals) - 1), 3)

def load_ridership(path):
    # returns (entries per station inside the window, last date the CSV covers)
    rides, last = collections.Counter(), START
    with open(path, newline="") as f:
        for r in csv.DictReader(f):
            last = max(last, to_date(r["date"]))
            if in_window(r["date"]):
                rides[int(r["station_id"])] += int(float(r["rides"].replace(",", "")))
    return rides, last

def main():
    st = json.load(open("data-raw/stations.geojson"))["features"]
    cr = [f for f in json.load(open("data-raw/cta_crimes_36mo.geojson"))["features"]
          if f["geometry"] and f["geometry"]["coordinates"] and in_window(f["properties"]["date"])]
    rides, ride_end = load_ridership(sys.argv[1]) if len(sys.argv) > 1 else (None, END)
    # the per-entry rate must use the same days on both sides: if ridership stops early, so do the crimes we divide
    rate_end = min(END, ride_end)
    polys = []
    for f in json.load(open("data-raw/community_areas.geojson"))["features"]:
        g = f["geometry"]
        polys.append((int(f["properties"]["area_numbe"]),
                      [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]))

    # 1. stations: snap only location-reliable incidents
    by_station = collections.defaultdict(list)
    unsnapped = 0
    for f in cr:
        p = f["properties"]
        if p["location_description"] not in STATION_LOCS:
            continue
        c = f["geometry"]["coordinates"]
        best = min(st, key=lambda s: dist_m(c, s["geometry"]["coordinates"]))
        if dist_m(c, best["geometry"]["coordinates"]) <= SNAP_M:
            by_station[best["properties"]["MAP_ID"]].append(p)
        else:
            unsnapped += 1

    stations = {}
    for s in st:
        p = s["properties"]; sid = p["MAP_ID"]; incs = by_station[sid]
        rec = {
            "id": sid,
            "name": p["STATION_NAME"],
            "lines": [v for k, v in LINES.items() if p.get(k) == "true"],
            "ada": p["ADA"] == "true",
            "lonlat": s["geometry"]["coordinates"],
            "community_area": area_of(s["geometry"]["coordinates"], polys),
            "safety": summarize(incs),
        }
        if rides is not None:
            e = rides.get(sid, 0)
            n = sum(1 for i in incs if in_window(i["date"], rate_end))
            rec["safety"]["entries"] = e
            rec["safety"]["rate_incidents"] = n
            rec["safety"]["per_100k_entries"] = round(n / e * 1e5, 2) if e else None
        stations[sid] = rec

    key = "per_100k_entries" if rides is not None else "incidents"
    # rank only stations with enough incidents; rates from <10 incidents swing too much to compare
    allv = [r["safety"].get(key) for r in stations.values() if r["safety"]["confidence"] != "low"]
    for r in stations.values():
        ranked = r["safety"]["confidence"] != "low"
        r["safety"]["city_percentile"] = pct_rank(allv, r["safety"].get(key)) if ranked else None
        r["safety"]["percentile_basis"] = key

    # 2. community areas: every CTA incident (bus, train, stop, platform) by reported area
    by_area = collections.defaultdict(list)
    for f in cr:
        a = f["properties"]["community_area"]
        if a:
            by_area[int(a)].append(f["properties"])
    # CMAP community-area profile (population, transit commuters...), from the data-sources thread
    cmap = {}
    try:
        with open("data-raw/cmap_areas.csv", newline="") as f:
            cmap = {int(r["area_num"]): r for r in csv.DictReader(f)}
    except FileNotFoundError:
        pass

    # severe traffic crashes (fatal or incapacitating injury), already tagged with area_num by the data thread
    crashes = collections.defaultdict(list)
    try:
        for f in json.load(open("data-raw/severe_crashes_36mo.geojson"))["features"]:
            if f["properties"].get("area_num") and in_window(f["properties"]["date"]):
                crashes[int(f["properties"]["area_num"])].append(f["properties"])
    except FileNotFoundError:
        pass

    areas = {}
    for a in range(1, 78):
        incs = by_area[a]
        c = cmap.get(a, {})
        rec = {"id": a, "name": c.get("area_name"), "safety": summarize(incs)}
        if c:
            rec["profile"] = {k: float(c[k]) if "." in c[k] else int(c[k]) for k in
                              ("tot_pop", "tot_hh", "no_veh_pct", "transit_commuters", "transit_pct", "avg_vmt_per_hh")}
        # bus risk: bus + bus-stop incidents per year per 1,000 transit commuters living in the area
        bus = sum(1 for i in incs if i["location_description"] in ("CTA BUS", "CTA BUS STOP"))
        tc = int(c["transit_commuters"]) if c else 0
        rec["safety"]["bus_incidents"] = bus
        rec["safety"]["bus_per_1k_transit_commuters_yr"] = round(bus / SPAN_YEARS / tc * 1000, 2) if tc else None
        # driving: severe crashes per 100 million vehicle-miles driven by the area's households (CMAP total_vmt_est)
        cr = crashes[a]
        vmt = float(c["total_vmt_est"]) if c else 0
        rec["driving"] = {
            "severe_crashes": len(cr),
            "deaths": sum(x["injuries_fatal"] for x in cr),
            "per_100m_vmt": round(len(cr) / SPAN_YEARS / vmt * 1e8, 2) if vmt else None,
            "deaths_per_100m_vmt": round(sum(x["injuries_fatal"] for x in cr) / SPAN_YEARS / vmt * 1e8, 2) if vmt else None,
            # share of severe crashes where the person hit was walking or cycling: the risk driving puts on others
            "ped_bike_share": round(sum(1 for x in cr if x["crash_type"] in ("PEDESTRIAN", "PEDALCYCLIST")) / len(cr), 3) if cr else None,
        }
        rec["safety"]["by_setting"] = dict(collections.Counter(
            i["location_description"].replace('"L" ', "") for i in incs).most_common())
        rec["stations"] = [r["id"] for r in stations.values() if r["community_area"] == a]
        # cost: CNT H+T Index 2022, modeled for the region's typical household (not observed spending)
        num = lambda k: float(c[k]) if c.get(k) not in (None, "") else None
        rec["cost"] = {
            "transport_yr": num("ht_transport_cost_yr"),
            "auto_ownership_yr": num("ht_auto_ownership_cost_yr"),
            "driving_yr": num("ht_vmt_cost_yr"),
            "transit_yr": num("ht_transit_cost_yr"),
            "transport_pct_income": num("ht_transport_pct_income"),
            "ht_pct_income": num("ht_housing_transport_pct_income"),
            "autos_per_hh": num("ht_autos_per_hh"),
        } if c.get("ht_transport_cost_yr") else None
        rec["time"] = None      # e.g. median commute by mode (ACS B08134/B08136)
        areas[a] = rec

    busv = [r["safety"]["bus_per_1k_transit_commuters_yr"] for r in areas.values() if r["safety"]["bus_incidents"] >= 10]
    for r in areas.values():
        ok = r["safety"]["bus_incidents"] >= 10
        r["safety"]["bus_city_percentile"] = pct_rank(busv, r["safety"]["bus_per_1k_transit_commuters_yr"]) if ok else None

    drv = [r["driving"]["per_100m_vmt"] for r in areas.values() if r["driving"]["per_100m_vmt"] is not None and r["driving"]["severe_crashes"] >= 10]
    for r in areas.values():
        ok = r["driving"]["per_100m_vmt"] is not None and r["driving"]["severe_crashes"] >= 10
        r["driving"]["city_percentile"] = pct_rank(drv, r["driving"]["per_100m_vmt"]) if ok else None

    med = lambda k: sorted(r["cost"][k] for r in areas.values() if r["cost"] and r["cost"][k] is not None)
    cost_median = {k: (lambda v: v[len(v) // 2] if v else None)(med(k)) for k in
                   ("transport_yr", "auto_ownership_yr", "driving_yr", "transit_yr", "transport_pct_income", "ht_pct_income")}

    # citywide car vs CTA prices (AAA 2026 + CTA fares), packaged by the cost thread in data-raw/costs.csv
    prices = {}
    try:
        with open("data-raw/costs.csv", newline="") as f:
            # ranges like "9-15" are notes for people, not numbers, so they are skipped here
            prices = {r["item"]: float(r["value"]) for r in csv.DictReader(f)
                      if re.fullmatch(r"[0-9.]+", r["value"] or "")}
    except FileNotFoundError:
        pass

    meta = {
        "window": f"{START}..{END}",
        "window_label": f"{START:%b %Y}–{END:%b %Y}",
        "rate_window_label": f"{START:%b %Y}–{rate_end:%b %Y}",
        "span_years": SPAN_YEARS,
        "source": "Chicago Police Dept. Crimes 2001-Present (ijzp-q8t2), CTA location descriptions only",
        "station_rate_note": "" if rate_end == END else f"Ridership data ends {rate_end:%b %-d, %Y}, so the per-entry rate uses incidents and entries from {START:%b %Y} to {rate_end:%b %Y} only.",
        "station_method": f"CTA PLATFORM/STATION incidents snapped to nearest L station within {SNAP_M} m; "
                          f"train/bus incidents excluded because the coordinate is where it was reported, not where it happened.",
        "area_method": "All CTA incidents grouped by the Community Area field in the police record. Bus rate = CTA BUS + CTA BUS STOP incidents per year per 1,000 transit commuters living in the area (CMAP community data snapshot); areas with <10 bus incidents are not ranked.",
        "area_bus_median": sorted(busv)[len(busv) // 2],
        "cost_median": cost_median,
        "prices": {k: prices.get(k) for k in ("total_annual_cost", "ownership_subtotal", "operating_subtotal",
                                              "pass_30day_full", "pass_30day_x12", "L_train_full", "bus_full",
                                              "fuel_per_mile", "maintenance_repair_tires_per_mile", "pass_7day",
                                              "insurance_full_coverage", "insurance_full_coverage_chicago",
                                              "city_sticker_passenger", "ownership_chicago",
                                              "keeping_chicago", "license_registration_taxes")},
        "prices_source": "AAA Your Driving Costs 2026 (15,000 mi/yr; purchase price and loan interest left out, parking not included), with Chicago's average full-coverage insurance (NerdWallet, Dec 2026) in place of AAA's national figure, plus the Chicago City Sticker ($105.18, City Clerk 2026); CTA fares page, 2026 (no fare change in 2026).",
        "cost_method": "CNT Housing + Transportation (H+T) Index 2022: modeled yearly costs for the Chicago region's typical household living in each block group, averaged over the community area by households. A model of typical costs, not what residents actually spend.",
        "area_driving_median": sorted(drv)[len(drv) // 2] if drv else None,
        # whole city: all traffic deaths in areas / all resident miles, against the US rate
        "city_deaths_per_100m_vmt": round(sum(r["driving"]["deaths"] for r in areas.values()) / SPAN_YEARS
                                          / sum(float(c["total_vmt_est"]) for c in cmap.values()) * 1e8, 2) if cmap else None,
        "us_deaths_per_100m_vmt": 1.20,
        "us_deaths_source": "NHTSA, 2024 traffic fatalities: 1.20 deaths per 100 million vehicle miles traveled (https://www.nhtsa.gov/press-releases/nhtsa-estimates-39345-traffic-fatalities-2024)",
        "driving_method": "Severe crashes (fatal or incapacitating injury, Chicago Traffic Crashes) located in the area, per year, per 100 million vehicle-miles driven by households living there (CMAP). Areas with <10 severe crashes are not ranked.",
        "normalized": rides is not None,
        "unsnapped_station_incidents": unsnapped,
        "city_station_median": sorted(x for x in allv if x is not None)[len(allv) // 2],  # among ranked stations
        "ranked_stations": len(allv),
        "caveats": [
            "Reported incidents, not risk: reporting and policing intensity differ by station and area.",
            "Counts without ridership make busy stations look dangerous, so stations are compared per 100,000 entries (turnstile entries over the same window).",
            "Stations with confidence 'low' (<10 incidents in the window) should not be ranked.",
            "Bus rates divide by transit commuters who LIVE in the area, not everyone riding buses through it; areas with few transit commuters (often places with poorer service) get inflated rates.",
            "Driving rates divide crashes that happen in an area by miles driven by people who live there; areas people drive through (the Loop, expressway corridors) look worse than their residents' own risk.",
            "Per-entry (L), per-commuter (bus) and per-mile (car) rates use different units, so compare each mode with the city median, not with each other.",
            "High-rate areas are mostly on the South and West Sides; show this with context on policing and disinvestment, not as a label on a neighborhood.",
        ],
    }
    # trip-time matrix from the trip thread (pipeline there: build_od.py); passed through, plus the
    # citywide median of CTA time / car time, the benchmark the Time card compares each trip with
    try:
        with open("data-raw/od_times.json") as f:
            od = json.load(f)
        ratios = sorted(od["transit"][i][j] / od["car"][i][j] for i in range(len(od["ids"])) for j in range(len(od["ids"]))
                        if i != j and od["transit"][i][j] and od["car"][i][j])
        meta["od_median_ratio"] = round(ratios[len(ratios) // 2], 2)
        meta["od_ratio_q1"], meta["od_ratio_q3"] = round(ratios[len(ratios) // 4], 2), round(ratios[3 * len(ratios) // 4], 2)
        json.dump(od, open("data/od.json", "w"), separators=(",", ":"))
    except FileNotFoundError:
        print("no data-raw/od_times.json: Time card will be empty")
    json.dump(list(stations.values()), open("data/stations.json", "w"), separators=(",", ":"))
    json.dump(list(areas.values()), open("data/areas.json", "w"), separators=(",", ":"))
    json.dump(meta, open("data/meta.json", "w"), indent=2)
    print(f"stations {len(stations)}, snapped {sum(len(v) for v in by_station.values())}, "
          f"unsnapped {unsnapped}, normalized={rides is not None}")

if __name__ == "__main__":
    main()
