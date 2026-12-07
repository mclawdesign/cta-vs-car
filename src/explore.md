---
title: Explore the map
---

# Explore the map

After the story: every station, sized by the selected measure. Click a station to open its card.

```js
import {safetyCard} from "./components/cards.js";
const stations = FileAttachment("data/stations.json").json();
const meta = FileAttachment("data/meta.json").json();
```

```js
const measure = view(Inputs.radio(
  new Map([["Reported incidents", (d) => d.safety.incidents],
           ["Share against a person", (d) => d.safety.person_share ?? 0]]),
  {label: "Size by", value: (d) => d.safety.incidents}
));
```

```js
const picked = view(Plot.plot({
  height: 620, width: 420,
  projection: {type: "mercator", domain: {type: "MultiPoint", coordinates: stations.map((d) => d.lonlat)}},
  r: {range: [1.5, 14]},
  marks: [
    Plot.dot(stations, {x: (d) => d.lonlat[0], y: (d) => d.lonlat[1], r: measure,
      fill: (d) => d.safety.confidence === "low" ? "#ccc" : "#e4572e", fillOpacity: 0.7, stroke: "white",
      tip: true, title: (d) => `${d.name} (${d.lines.join(", ")})`}),
    Plot.pointer(Plot.dot(stations, {x: (d) => d.lonlat[0], y: (d) => d.lonlat[1], r: 8, stroke: "black"}))
  ]
}));
```

```js
picked ? safetyCard(picked, meta) : html`<p><em>Hover or click a station.</em></p>`
```

Grey dots have fewer than 10 incidents in 3 years and are not ranked.

<!-- TODO: add community_areas.geojson + L lines from the MapShaper base map to src/data and draw them under the dots. -->

<style>
.card { border: 1px solid var(--theme-foreground-faint); border-radius: 8px; padding: 1rem 1.25rem; max-width: 640px; }
.card .big { font-size: 1.6rem; font-weight: 600; margin: .25rem 0; }
</style>
