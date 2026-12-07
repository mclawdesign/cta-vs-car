import {html} from "npm:htl";
import * as Plot from "npm:@observablehq/plot";

const pct = (x) => (x == null ? "–" : `${Math.round(x * 100)}%`);

// Safety card for one station record from stations.json
export function safetyCard(s, meta) {
  const f = s.safety;
  if (f.confidence === "low") {
    return html`<div class="card"><h2>Safety · ${s.name}</h2>
      <p class="big">${f.incidents}</p>
      <p>reported incidents on the platform/station in 3 years. That is too few to compare with other stations.</p>
      ${caveat(meta)}</div>`;
  }
  const basis = f.percentile_basis === "per_100k_entries"
    ? `${f.per_100k_entries} per 100,000 entries`
    : `${f.incidents} reported incidents (not yet adjusted for ridership)`;
  return html`<div class="card"><h2>Safety · ${s.name}</h2>
    <p class="big">${basis}</p>
    <p>Higher than ${pct(f.city_percentile)} of L stations.
       ${pct(f.person_share)} were against a person (battery, assault, robbery…);
       ${pct(f.night_share)} happened between 8 pm and 6 am.</p>
    ${Plot.plot({
      height: 160, marginLeft: 150, x: {label: "incidents, 2023–2025"}, y: {label: null},
      marks: [Plot.barX(f.top_types, {x: "n", y: "type", sort: {y: "-x"}}), Plot.ruleX([0])]
    })}
    ${caveat(meta)}</div>`;
}

export function caveat(meta) {
  return html`<details><summary>What this number does and doesn't mean</summary>
    <ul>${meta.caveats.map((c) => html`<li>${c}</li>`)}</ul>
    <p><small>${meta.station_method}</small></p></details>`;
}

// Placeholder for cost / time / climate until those datasets are built
export function pendingCard(title) {
  return html`<div class="card"><h2>${title}</h2><p><em>Data coming soon.</em></p></div>`;
}
