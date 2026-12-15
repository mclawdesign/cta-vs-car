"""build_intro.py: the numbers for the 3 intro pages (Roger, 2026-12-11).

Reads CMAP Community Data Snapshots (2026 release, ACS 2020-2024 5-year) for Chicago's 77 community areas
and writes data/intro.json:
  areas[id] = {name, no_car (% households with no vehicle), car_commute (% commuters who drive alone or carpool),
               green_commute (% commuters by transit, walking or bike)}
  city      = the same, summed over the 77 areas.
Commuters = TOT_COMM, which already leaves out people who work from home.
Run:  python3 pipeline/build_intro.py
"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
src = json.loads((ROOT / "data-raw/cmap_cca_2026_full.geojson").read_text())
rows = [f["properties"] for f in src["features"]]

def shares(p):
    comm = p["TOT_COMM"]
    return {
        "no_car": round(p["NO_VEH"] / p["TOT_HH"] * 100, 1),
        "car_commute": round((p["DROVE_AL"] + p["CARPOOL"]) / comm * 100, 1),
        "green_commute": round((p["TRANSIT"] + p["WALK_BIKE"]) / comm * 100, 1),
    }

areas = {str(int(p["GEOID"])): {"name": p["GEOG"], **shares(p)} for p in rows}
total = {k: sum(p[k] or 0 for p in rows) for k in ["NO_VEH", "TOT_HH", "TOT_COMM", "DROVE_AL", "CARPOOL", "TRANSIT", "WALK_BIKE"]}
city = shares(total)
city["households_no_car"] = round(total["NO_VEH"])
city["car_commuters"] = round(total["DROVE_AL"] + total["CARPOOL"])

out = {"source": "CMAP Community Data Snapshots 2026 (ACS 2020-2024 5-year), 77 community areas",
       "city": city, "areas": areas}
(ROOT / "data/intro.json").write_text(json.dumps(out, separators=(",", ":")))
print(city)
