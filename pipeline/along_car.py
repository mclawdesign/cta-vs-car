"""Car part of pipeline/build_along.py: severe crashes along each area-to-area car route."""
import json
import numpy as np, geopandas as gpd

UTM, YEARS, BUF = 26916, 3.0, 30     # 30 m: crashes on the route's own road, not the next street over


def car_part(routes):
    """routes: GeoDataFrame with id_o, id_d (community areas) and the route line (EPSG:4326)."""
    r = routes.to_crs(UTM).reset_index(drop=True)
    r["miles"] = r.length / 1609.344
    crash = gpd.read_file("data-raw/severe_crashes_36mo.geojson")
    crash = crash[crash.geometry.notna()].to_crs(UTM)
    buf = r[["geometry"]].copy(); buf["geometry"] = r.buffer(BUF)
    j = gpd.sjoin(crash[["injuries_fatal", "geometry"]], buf, predicate="within")
    sev = j.groupby("index_right").size(); dead = j.groupby("index_right").injuries_fatal.sum()
    # Mile-weighted area rate: miles of this route inside each area x that area's
    # severe crashes per 100M vehicle-miles (data/areas.json, from CMAP VMT).
    areas = gpd.read_file("data-raw/community_areas.geojson").to_crs(UTM)
    areas["id"] = areas["area_numbe"].astype(int)
    rate = {a["id"]: (a.get("driving") or {}).get("per_100m_vmt") for a in json.load(open("data/areas.json"))}
    pieces = gpd.overlay(r[["geometry"]].reset_index(), areas[["id", "geometry"]], how="intersection", keep_geom_type=True)
    pieces["mi"] = pieces.length / 1609.344
    pieces["rate"] = pieces.id.map(rate)
    pieces = pieces[pieces.rate.notna()]
    vmt = (pieces.mi * pieces.rate).groupby(pieces["index"]).sum() / pieces.groupby("index").mi.sum()

    car, per_mile, per_vmt = {}, [], []
    for i, row in r.iterrows():
        n = int(sev.get(i, 0)); mi = float(row.miles)
        pm = round(n / YEARS / mi, 2) if mi > 0 else None
        pv = round(float(vmt[i]), 2) if i in vmt.index else None
        car[f"{int(row.id_o)}-{int(row.id_d)}"] = {"miles": round(mi, 1), "severe": n, "deaths": int(dead.get(i, 0)),
                                                  "per_mile_yr": pm, "per_100m_vmt": pv}
        if pm is not None: per_mile.append(pm)
        if pv is not None: per_vmt.append(pv)
    q = lambda a: (round(float(np.median(a)), 2), round(float(np.percentile(a, 25)), 2), round(float(np.percentile(a, 75)), 2))
    m, q1, q3 = q(per_mile); vm, vq1, vq3 = q(per_vmt)
    print("car:", len(car), "routes; median per mile per year", m, "; median per 100M VMT", vm)
    return {"car": car,
            "car_city": {"median_per_mile_yr": m, "q1": q1, "q3": q3,
                         "median_per_100m_vmt": vm, "q1_vmt": vq1, "q3_vmt": vq3},
            "_car_note": ("Fastest car route between area centres (r5py, OpenStreetMap). severe = fatal or "
                          "incapacitating-injury crashes Dec 2023-Nov 2026 within 30 m of the route. per_mile_yr counts "
                          "crashes, not crashes per driver, so busy roads look worse; per_100m_vmt weights each area's "
                          "crashes-per-mile-driven by the miles this route spends there.")}
