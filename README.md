# Car or CTA? — Chicago commute simulator

Scroll-driven data story (plain HTML + D3 + Scrollama) for JS for Visualization, Fall 2026.
No build step: the site is the files in this folder.

## Run it
```bash
python3 -m http.server 8000     # then open http://localhost:8000
python3 pipeline/build_cards.py # rebuild data/*.json from data-raw/ (add a ridership CSV path to normalize)
```
Deploy: GitHub Pages from the `main` branch root (Settings → Pages). Pages on a private repo needs GitHub Pro, which is free with the GitHub Student Developer Pack; otherwise make the repo public when you hand it in.

## Where things live
| Path | What |
|---|---|
| `index.html` | The page: hero → story (sticky map + scroll cards) → explore map → method. |
| `css/style.css` | Look, same black scroll as the CSI site. |
| `js/main.js` | Map drawing, cards, Scrollama steps, explore toggle. |
| `js/vendor/` | d3 7.9.0 and scrollama 3.2.0, served locally so the site works offline. |
| `data/` | Precomputed JSON the site loads: `stations.json` (key MAP_ID), `areas.json` (key 1–77), `meta.json`. |
| `data-raw/` | Source files under 100 MB. The full CPD crimes CSV (262 MB) is **not** stored here. |
| `pipeline/` | Scripts that turn raw data into card data. `pipeline/README.md` has the method. |

## Adding data
Drop new raw files in `data-raw/`, extend a script in `pipeline/`, and write the output into the existing `cost` / `time` / `climate` slots of `areas.json` so every card keeps the same shape. Then replace the matching `pendingCard(...)` call in `js/main.js`.

## To do
- Ridership normalization: download CTA "L" Station Entries Daily Totals (Data Portal `5neh-572f`) and run `python3 pipeline/build_cards.py path/to/ridership.csv`.
- Add `community_areas.geojson` and L line geometry from the base map to `data/` and draw them under the station dots.
- Cost (CNT H+T), time, climate datasets; trade-off summary step.
