"""Rideshare between Chicago's 77 community areas, PRICED FROM LYFT'S PUBLISHED CHICAGO RATE CARD.

Used because the City's TNP trip data (data.cityofchicago.org/d/6dvr-xwnh) would not download (Dec 2026).
If a TNP CSV arrives later, pipeline/build_rideshare.py replaces this file with averages of real trips.

  minutes = the car's rush-hour driving time from od_times.json (car_drive: no parking search, you get dropped off)
  price   = base + per mile x road miles + per minute x minutes + service fee + City fee
Lyft standard, Chicago (lyft.com/pricing/CHI, checked 2026-12-11): base $1.77, $0.81/mile, $0.29/minute,
service fee $2.65, minimum $2.85, City & Accessibility Fee $0.65. Not included: surge ("Prime Time"), tips,
airport or McCormick Place / Navy Pier surcharges, waiting for the pickup.
Output: data/rideshare.json (same shape as build_rideshare.py, estimated = 1 everywhere)
"""
import json
BASE, MILE, MINUTE, SERVICE, MINIMUM, CITY = 1.77, 0.81, 0.29, 2.65, 2.85, 0.65
od = json.load(open("data-raw/od_times.json"))
ids = od["ids"]
mins = [[None if i == j or v is None else v for j, v in enumerate(r)] for i, r in enumerate(od["car_drive"])]
def price(mi, mn):
    if mi is None or mn is None: return None
    return round(max(MINIMUM, BASE + MILE * mi + MINUTE * mn) + SERVICE + CITY, 2)
total = [[price(mi, mn) for mi, mn in zip(rm, rt)] for rm, rt in zip(od["car_miles"], mins)]
out = {"ids": ids, "minutes": mins, "total": total,
       "estimated": [[None if v is None else 1 for v in r] for r in total],
       "meta": {"formula": True,
                "window": "Lyft's Chicago rate card, Dec 2026",
                "method": "Lyft standard Chicago rate card applied to each route: $1.77 + $0.81/mile + $0.29/minute + $2.65 service fee + $0.65 City fee; minutes = car rush-hour driving time.",
                "caveats": "Surge pricing, tips, airport and venue surcharges, and waiting for a pickup are not included, so real trips often cost more.",
                "source": "https://www.lyft.com/pricing/CHI (checked 2026-12-11)"}}
json.dump(out, open("data/rideshare.json", "w"), separators=(",", ":"))
vals = sorted(v for r in total for v in r if v)
print("wrote data/rideshare.json from the rate card; median price", vals[len(vals) // 2])
