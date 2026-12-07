---
title: The story
---

# Should you buy a car, or ride the CTA?

```js
import {safetyCard, pendingCard} from "./components/cards.js";
const stations = FileAttachment("data/stations.json").json();
const meta = FileAttachment("data/meta.json").json();
```

## 1 · Pick your station

```js
const station = view(Inputs.select(
  stations.slice().sort((a, b) => a.name.localeCompare(b.name)),
  {label: "Nearest L station", format: (d) => `${d.name} (${d.lines.join(", ")})`}
));
```

```js
// Base map is only a selector: stations as dots, the chosen one highlighted.
Plot.plot({
  height: 520, width: 380, projection: {type: "mercator", domain: {type: "MultiPoint", coordinates: stations.map((d) => d.lonlat)}},
  marks: [
    Plot.dot(stations, {x: (d) => d.lonlat[0], y: (d) => d.lonlat[1], r: 2.5, fill: "#bbb"}),
    Plot.dot([station], {x: (d) => d.lonlat[0], y: (d) => d.lonlat[1], r: 7, stroke: "black", fill: "#e4572e"})
  ]
})
```

## 2 · What it costs

```js
pendingCard("Cost")
```

## 3 · How long it takes

```js
pendingCard("Time")
```

## 4 · How safe it is

```js
safetyCard(station, meta)
```

## 5 · Climate

```js
pendingCard("Climate")
```

<style>
.card { border: 1px solid var(--theme-foreground-faint); border-radius: 8px; padding: 1rem 1.25rem; max-width: 640px; }
.card .big { font-size: 1.6rem; font-weight: 600; margin: .25rem 0; }
</style>
