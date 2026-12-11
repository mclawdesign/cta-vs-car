"""Rideshare (Uber, Lyft and others) between Chicago's 77 community areas: average time and price of real trips.

Input : a CSV from the City of Chicago "Transportation Network Providers - Trips (2025-)" dataset (6dvr-xwnh),
        already averaged per pickup x dropoff community area by the portal (SoQL $group), with columns
        pickup_community_area, dropoff_community_area, n, sec, miles, fare, tip, extra, total
Output: data/rideshare.json with ids (same order as od_times.json) and 77 x 77 tables:
        minutes, total (fare + tip + fees, the rider's whole bill), fare, tip, n (trips averaged),
        estimated (1 where fewer than MIN_TRIPS trips: price and time then come from a city-wide line by miles)
Run   : python3 pipeline/build_rideshare.py tnp_area_pairs.csv "Oct 2026, weekdays 7-10 am"
"""
import sys, json, csv
import numpy as np

src, window = sys.argv[1], sys.argv[2]
MIN_TRIPS = 10
od = json.load(open("data-raw/od_times.json"))
ids = od["ids"]; ix = {a: i for i, a in enumerate(ids)}
N = len(ids)
blank = lambda: [[None] * N for _ in range(N)]
M = {k: blank() for k in ("minutes", "total", "fare", "tip", "n", "estimated")}

rows = []
for r in csv.DictReader(open(src)):
    try:
        o, d = int(float(r["pickup_community_area"])), int(float(r["dropoff_community_area"]))
    except (ValueError, KeyError):
        continue
    if o == d or o not in ix or d not in ix:
        continue
    n = int(float(r["n"]))
    rows.append((o, d, n, float(r["sec"]) / 60, float(r["miles"] or 0), float(r["fare"] or 0), float(r["tip"] or 0), float(r["total"] or 0)))

# city-wide lines (by road miles from od_times.json) for area pairs with too few trips to average
good = [(r, od["car_miles"][ix[r[0]]][ix[r[1]]]) for r in rows if r[2] >= MIN_TRIPS]
good = [(r, m) for r, m in good if m]
x = np.array([m for _, m in good]); w = np.array([r[2] for r, _ in good])
fit = lambda y: np.polyfit(x, y, 1, w=np.sqrt(w))
k_total, k_min, k_fare, k_tip = (fit(np.array([r[c] for r, _ in good])) for c in (7, 3, 5, 6))

for o, d, n, mn, mi, fare, tip, total in rows:
    i, j = ix[o], ix[d]
    M["n"][i][j] = n
    if n >= MIN_TRIPS:
        M["minutes"][i][j], M["total"][i][j], M["fare"][i][j], M["tip"][i][j] = round(mn), round(total, 2), round(fare, 2), round(tip, 2)
for i, a in enumerate(ids):
    for j, b in enumerate(ids):
        m = od["car_miles"][i][j]
        if a == b or M["total"][i][j] is not None or not m:
            continue
        M["minutes"][i][j] = round(float(np.polyval(k_min, m)))
        M["total"][i][j] = round(float(np.polyval(k_total, m)), 2)
        M["fare"][i][j] = round(float(np.polyval(k_fare, m)), 2)
        M["tip"][i][j] = round(float(np.polyval(k_tip, m)), 2)
        M["estimated"][i][j] = 1

real = sum(1 for r in rows if r[2] >= MIN_TRIPS)
out = {"ids": ids, **M, "meta": {
    "window": window, "trips": int(sum(r[2] for r in rows)), "pairs_real": real, "min_trips": MIN_TRIPS,
    "per_mile_total": round(float(k_total[0]), 2), "base_total": round(float(k_total[1]), 2),
    "method": ("Average of real rideshare trips between the two community areas, weekday mornings. total = fare + tip + "
               "additional charges (taxes, the City's ground transportation tax, airport fees). Pairs with fewer than "
               f"{MIN_TRIPS} trips use a city-wide line: total = {k_total[1]:.2f} + {k_total[0]:.2f} x road miles."),
    "caveats": "The City rounds fares to the nearest $2.50, tips to $1 and times to 15 minutes. Waiting for a pickup is not recorded.",
    "source": "City of Chicago, Transportation Network Providers - Trips (2025-): https://data.cityofchicago.org/d/6dvr-xwnh"}}
json.dump(out, open("data/rideshare.json", "w"), separators=(",", ":"))
print(f"wrote data/rideshare.json: {real} area pairs from real trips, total = {k_total[1]:.2f} + {k_total[0]:.2f}/mile")
