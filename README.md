# Car or CTA? — Chicago commute simulator

Scroll-driven data story (plain HTML + D3 + Scrollama) for JS for Visualization, Fall 2026.
No build step: the site is the files in this folder.

## Run it
```bash
python3 -m http.server 8000     # then open http://localhost:8000
python3 pipeline/build_cards.py data-raw/cta_L_entries_daily_2023_2026.csv   # rebuild data/*.json (window: Dec 2023–Nov 2026, set in START/END)
python3 pipeline/build_od.py chicago.osm.pbf google_transit.zip data-raw/community_areas.geojson cb_2022_17_bg_500k.shp htaindex2022_blkgrps_IL.csv   # trip times, needs Java 21 + r5py (see the script's header)
```
Deploy: GitHub Pages from the `main` branch root (Settings → Pages). Pages on a private repo needs GitHub Pro, which is free with the GitHub Student Developer Pack; otherwise make the repo public when you hand it in.

## Where things live
| Path | What |
|---|---|
| `index.html` | The page: hero → story (sticky map + scroll cards) → explore map → method. |
| `css/style.css` | Look, same black scroll as the CSI site. |
| `js/main.js` | Map drawing, cards, Scrollama steps, explore toggle. |
| `js/vendor/` | d3 7.9.0 and scrollama 3.2.0, served locally so the site works offline. |
| `data/` | Precomputed JSON the site loads: `stations.json` (key MAP_ID), `areas.json` (key 1–77), `meta.json`, `od.json` (trip times), plus the simplified base map `areas_geo.json` and `lines_geo.json` (from `pipeline/simplify_basemap.sh`). |
| `data-raw/od_times.json` | 77×77 trip-time matrix (CTA vs car, area centre to area centre), made by `pipeline/build_od.py`. Copied to `data/od.json`. |
| `data-raw/` | Source files under 100 MB. The full CPD crimes CSV (262 MB), CTA GTFS (51 MB) and the OSM road network (96 MB, cut to Chicago) are **not** stored here; they are in the project files. |
| `pipeline/` | Scripts that turn raw data into card data. `pipeline/README.md` has the method. |

## Adding data
Drop new raw files in `data-raw/`, extend a script in `pipeline/`, and write the output into the existing `cost` / `time` slots of `areas.json` so every card keeps the same shape. Then replace the matching `pendingCard(...)` call in `js/main.js`.

## To do
- Trip picker by station (not just area) for the destination. Climate card dropped (Roger, 2026-12-10).
