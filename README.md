# Car or CTA? — Chicago commute simulator

Interactive story (Observable Framework + D3/Plot) for JS for Visualization, Fall 2026.

## Run it
```bash
npm install
npm run dev        # http://127.0.0.1:3000
npm run data       # rebuild src/data/*.json from data-raw/ (Python 3, no extra packages)
npm run build      # static site in dist/ → GitHub Pages
```

## Where things live
| Folder | What |
|---|---|
| `data-raw/` | Source files that fit in git (< 100 MB each). The full CPD crimes CSV (262 MB) is **not** stored here. |
| `pipeline/` | Scripts that turn raw data into card data. See `pipeline/README.md` for method and site design. |
| `src/data/` | Precomputed JSON the site loads: `stations.json` (key MAP_ID), `areas.json` (key 1–77), `meta.json`. |
| `src/index.md` | The story: pick a station → cost, time, safety, climate cards. |
| `src/explore.md` | Free-explore map, shown after the story. |
| `src/components/` | Card and map components. |

## Adding data
Drop new raw files in `data-raw/`, add or extend a script in `pipeline/`, and write the output into the existing `cost` / `time` / `climate` slots of `areas.json` so every card keeps the same shape.

## To do
- Ridership normalization: download CTA "L" Station Entries Daily Totals (Data Portal `5neh-572f`) and run `python3 pipeline/build_cards.py path/to/ridership.csv`.
- Add `community_areas.geojson` and L lines from the base map to `src/data/` and draw them in both pages.
- Cost (CNT H+T), time, climate datasets.
