# Car or CTA? — Chicago commute simulator

Page-by-page data story (plain HTML + D3, Back/Next deck) for JS for Visualization, Fall 2026.
A newcomer to Chicago picks one trip; the story compares the CTA and a car on safety, time and money, then gives a verdict weighted by what the reader cares about.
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
| `index.html` | The page: eight full-screen story pages (cover → trip → about you → safety → time → money → verdict → what the data can't see), then the explore map and method, hidden until the story ends or the Menu opens them. |
| `css/style.css` | Look: black theme, CTA line colours, one colour per way of travelling. |
| `js/main.js` | Data loading, map drawing (D3), every card and the verdict. |
| `js/pages.js` | The deck: shows one page at a time, Back/Next, progress dashes, moves the story map onto the trip page. |
| `js/picker.js` | The From / To picker: address, L line → station, bus route → stop. |
| `js/vendor/` | d3 7.9.0, served locally (fonts still come from Google Fonts). |
| `data/` | Precomputed JSON the site loads: `stations.json` (key MAP_ID), `areas.json` (key 1–77), `meta.json`, `od.json` (trip times), plus the simplified base map `areas_geo.json` and `lines_geo.json` (from `pipeline/simplify_basemap.sh`). |
| `data-raw/od_times.json` | 77×77 trip-time matrix (CTA vs car, area centre to area centre), made by `pipeline/build_od.py`. Copied to `data/od.json`. |
| `data-raw/` | Source files under 100 MB. The full CPD crimes CSV (262 MB), CTA GTFS (51 MB) and the OSM road network (96 MB, cut to Chicago) are **not** stored here; they are in the project files. |
| `pipeline/` | Scripts that turn raw data into card data. `pipeline/README.md` has the method. |

## Adding data
Drop new raw files in `data-raw/`, extend a script in `pipeline/`, and write the output into the existing `cost` / `time` slots of `areas.json` so every card keeps the same shape. Then add or extend the card function in `js/main.js`.

## To do
- Visual restyle (waiting for Roger's reference sites).
- Rideshare and bike as extra ways of travelling (separate thread).
