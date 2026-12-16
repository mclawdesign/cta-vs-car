// main.js: everything the page does, in five parts
//   1. load the precomputed data (pipeline/build_cards.py + pipeline/simplify_basemap.sh)
//   2. drawMap(): draw community areas, L lines and stations with D3 (same function for the story map and the explore map)
//   3. cards: turn ONE station record and ONE area record into card HTML
//   4. choose(): what happens when the user picks a station or a neighbourhood
//   5. setup: load data, wire the controls; js/pages.js calls setStoryMode() when a page with a map opens
// The whole file is wrapped in { } so its variables don't leak into the page.
{
// CTA line colours, brightened a little so they read on black. Stations use names, the line map uses legend codes.
const LINE_COLOR = {Red:"#e0263f", Blue:"#1fb0e8", Brown:"#a8754f", Green:"#1fbf5a", Orange:"#ff6a3d", Pink:"#f08fb6", Purple:"#8e6fd6", Yellow:"#f9e300"};
const LEGEND_COLOR = {RD:"#e0263f", BL:"#1fb0e8", BR:"#a8754f", GR:"#1fbf5a", OR:"#ff6a3d", PK:"#f08fb6", PR:"#8e6fd6", YL:"#f9e300", ML:"#bdbdbd"};
// esc(): make text from the data safe to put inside HTML (a name can't break the page)
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const pct = (x) => x == null ? "–" : Math.round(x * 100) + "%";
const fmt = d3.format(",");
// band(): turn a city percentile into plain words, so cards say "higher than most" instead of "72%"
function band(p) {
  if (p == null) return "";
  const [cls, txt] = p >= 0.67 ? ["hi", "Higher than most of the city"] : p <= 0.33 ? ["lo", "Lower than most of the city"] : ["mid", "About typical for Chicago"];
  return `<span class="chip ${cls}">${txt}</span>`;
}
const label = (s) => `${s.name} (${s.lines.join(", ") || "L"})`;
const areaLabel = (a) => `${a.name} (neighborhood)`;
const PERSON = new Set(["BATTERY","ASSAULT","ROBBERY","CRIMINAL SEXUAL ASSAULT","SEX OFFENSE","HOMICIDE","KIDNAPPING","HUMAN TRAFFICKING","INTIMIDATION","STALKING"]);

// App state: the data, what the user picked, and which card/layer each map is showing
let stations = [], areas = [], meta = {}, areaGeo = null, lineGeo = null;
const stationById = new Map(), areaById = new Map(), byLabel = new Map();
let selected = null;      // the chosen station record, or null if the user picked a neighbourhood
let selArea = null;       // the chosen community-area record (from the station, or picked directly)
let destArea = null;      // the trip's destination community-area record
let od = null, odIx = new Map();   // trip-time matrix (data/od.json) and area id -> row/column index
let storyMode = "pick", exMode = "cost";
// exPick: the place tapped on the Explore map ({s: station or null, a: area}). Looking around never changes your trip.
let exPick = null;   // explore opens on cost, not on a crime map
// the user's own assumptions (controls in the first step); every verdict is recomputed from these
// The reader is a newcomer without a car, so keeping one is always counted (buying it is not).
// parkHours: a work or school day; Roger chose not to ask (2026-12-11), so it is stated on the Money page.
// tight: "which is tighter for you, money or time?", 1 to 5 (one slider on About you and on the Verdict page).
// Roger, 2026-12-16: readers don't think in "dollars an hour", and "not caring about safety" isn't a real choice.
// So there is one slider in plain words; it moves the value of time (TIGHT[].x times the US DOT figure, see VOT),
// and safety always counts at a fixed weight.
const habits = {trips: 10, parkHours: 8, tight: 3};
const TIGHT = [null,
  {x: 0.5,  say: "Every dollar counts"},
  {x: 0.75, say: "Money is tighter"},
  {x: 1,    say: "Both about the same"},
  {x: 1.5,  say: "Time is tighter"},
  {x: 2,    say: "Every minute counts"}];
// timeValue(): what an hour of this reader's travel time is worth, in dollars (the verdict and trade-off card use it)
const timeValue = () => VOT.usd * TIGHT[habits.tight].x;
// Downtown all-day parking: nobody feeds a meter for 8 hours, they use a garage. Parksy (Nov 2026) puts
// Loop garage daily maximums at about $15-$30, so a day's parking downtown is capped at that range.
const GARAGE_DAY = {lo: 15, hi: 30, source: "Loop garage daily maximums $15–$30 (Parksy, Nov 2026, parksy.com/costs/us/il/the-loop)"};
// Outside downtown a garage is also the most anyone pays for a day: SpotHero's average commuter price is
// $9-$15 near Wicker Park and $12-$17 near Lincoln Park (Dec 2026), so a neighborhood day is capped at $17.
// The low end stays $0 because free side streets are common there.
const GARAGE_DAY_NBHD = {hi: 17, source: "SpotHero average commuter parking, Wicker Park $9–$15, Lincoln Park $12–$17 (Dec 2026)"};
// parkingPerVisit(): a low-high range for one visit, from the destination's meter zone and the hours parked
function parkingPerVisit(park, hours) {
  if (!park) return {lo: 0, hi: 0, mid: 0};
  const meter = park.meter_usd_hr * hours;
  const downtown = !park.free_side_streets_likely;            // Loop, Near North, Near West meter zones
  const lo = downtown ? Math.min(meter, GARAGE_DAY.lo) : 0;    // neighborhoods: free side streets are common
  const hi = Math.min(meter, downtown ? GARAGE_DAY.hi : GARAGE_DAY_NBHD.hi);
  return {lo, hi, mid: (lo + hi) / 2, downtown};
}

// The trip is kept in sessionStorage, not localStorage (Roger, 2026-12-11): it survives a refresh in the
// same tab, but every new visit starts with a clean map. "Start over" in the Menu clears it.
function store(k, v) { try { sessionStorage.setItem(k, v); } catch (e) {} }
function recall(k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } }
// forget trips saved by older versions of the site, which used localStorage and remembered them forever
try { ["cta-start", "cta-end", "cta-pick", "cta-dest"].forEach((k) => localStorage.removeItem(k)); } catch (e) {}

/* ---------- points: an address or a tap on the map -> nearest L station, nearby buses, neighborhood ---------- */
let startPt = null, destPt = null;   // the exact points the user chose: {lonlat: [lon, lat], label}
let destStation = null;              // the L station nearest the destination (used for "along the way" on the L)
let nearBus = [];                    // bus routes within BUS_WALK metres of the start: [{id, name, m}]
let busRoutes = null;                // data/bus_routes.json (pipeline/build_bus_routes.py)
let busStops = null;                 // data/bus_stops.json: [[id, name, lon, lat, [routes]], ...] from CTA GTFS
let nearStop = null, destStop = null; // the bus stop nearest the start / destination: {id, name, lonlat, routes, m}
let along = null;                    // data/along.json: safety along the route (optional, from the storyline pipeline)
const STATION_WALK = 1200;           // a station counts as "yours" if it is within ~15 minutes' walk
const BUS_WALK = 500;                // bus routes within ~6 minutes' walk

// metres(a, b): distance between two [lon, lat] points. Inside one city the earth is flat enough.
function metres(a, b) {
  const dx = (a[0] - b[0]) * 111320 * Math.cos(a[1] * Math.PI / 180), dy = (a[1] - b[1]) * 110540;
  return Math.hypot(dx, dy);
}
// metresToLine(p, line): shortest distance from point p to a polyline (checks every segment)
function metresToLine(p, line) {
  const k = 111320 * Math.cos(p[1] * Math.PI / 180), xy = (q) => [(q[0] - p[0]) * k, (q[1] - p[1]) * 110540];
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const [ax, ay] = xy(line[i - 1]), [bx, by] = xy(line[i]);
    const dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy;
    const t = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len)) : 0;   // where p projects onto the segment
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}
// areaAt(lonlat): which community area contains the point (d3.geoContains does the point-in-polygon test)
function areaAt(lonlat) {
  const f = areaGeo.features.find((g) => d3.geoContains(g, lonlat));
  return f ? areaById.get(f.properties.id) || null : null;
}
function nearestStation(lonlat) {
  let best = null, m = Infinity;
  stations.forEach((s) => { const d = metres(lonlat, s.lonlat); if (d < m) { m = d; best = s; } });
  return best ? {s: best, m} : null;
}
function nearestStop(lonlat) {
  if (!busStops) return null;
  let best = null, m = Infinity;
  busStops.forEach((b) => { const d = metres(lonlat, [b[2], b[3]]); if (d < m) { m = d; best = b; } });
  return best && m <= BUS_WALK ? {id: best[0], name: best[1], lonlat: [best[2], best[3]], routes: best[4], m} : null;
}
function busNear(lonlat) {
  if (!busRoutes) return [];
  return Object.entries(busRoutes).map(([id, r]) => ({id, name: r.name, m: metresToLine(lonlat, r.line)}))
    .filter((r) => r.m <= BUS_WALK).sort((a, b) => a.m - b.m);
}
// areaCentre(a): the population centre used for trip times, or the shape's centre if that is missing
function areaCentre(a) {
  if (od && od.origins && od.origins[a.id]) return od.origins[a.id];
  const f = areaGeo.features.find((g) => g.properties.id === a.id);
  return f ? d3.geoCentroid(f) : null;
}

// setStart(): everything downstream (cards, map) reads selected / selArea / nearBus, so set all three here
function setStart(lonlat, text, station) {
  const a = areaAt(lonlat);
  if (!a) { msg("That point is outside Chicago's 77 community areas. Try a point inside the city."); return; }
  const near = nearestStation(lonlat);
  startPt = {lonlat, label: text};
  selected = station || (near && near.m <= STATION_WALK ? near.s : null);
  selArea = a;
  nearBus = busNear(lonlat);
  nearStop = nearestStop(lonlat);
  store("cta-start", JSON.stringify({lonlat, label: text, station: station ? station.id : null}));
  document.getElementById("addr-from").value = station ? label(station) : text;
  pickMsg();
  render();
}
function setDest(lonlat, text) {
  const a = areaAt(lonlat);
  if (!a) { msg("That point is outside Chicago's 77 community areas. Try a point inside the city."); return; }
  destPt = {lonlat, label: text};
  destArea = a;
  const near = nearestStation(lonlat);
  destStation = near && near.m <= STATION_WALK ? near.s : null;
  destStop = nearestStop(lonlat);
  store("cta-end", JSON.stringify({lonlat, label: text}));
  document.getElementById("addr-to").value = text;
  pickMsg();
  render();
}
// tap(lonlat): first tap = start, second tap = destination. A third tap starts a new trip from that point.
function tap(lonlat) {
  const a = areaAt(lonlat), text = a ? `A point in ${a.name}` : "A point";
  if (startPt && destPt) resetTrip();
  if (startPt) setDest(lonlat, text); else setStart(lonlat, text);
}
// resetTrip(): forget the start and the destination (the Reset button on the trip page)
function resetTrip() {
  startPt = destPt = null; selected = selArea = destArea = destStation = null;
  nearBus = []; nearStop = destStop = null;
  store("cta-start", ""); store("cta-end", "");
  document.getElementById("addr-from").value = ""; document.getElementById("addr-to").value = "";
  msg("Tap the map for your start.");
  render();
}
function msg(t) { document.getElementById("pickmsg").textContent = t; }

// geocode(q): turn an address into a point with OpenStreetMap's Nominatim service.
// Their rules: at most one request a second, and say where the result comes from (see the note under the box).
// Only Chicago is searched (viewbox + bounded). Some hosts block outside requests: then we say so and the map still works.
let lastGeocode = 0;
async function geocode(q) {
  const wait = 1100 - (Date.now() - lastGeocode);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastGeocode = Date.now();
  const url = "https://nominatim.openstreetmap.org/search?" + new URLSearchParams({
    q, format: "jsonv2", limit: 1, viewbox: "-87.95,42.03,-87.52,41.64", bounded: 1});
  const res = await fetch(url, {headers: {"Accept-Language": "en"}});
  if (!res.ok) throw new Error("search failed");
  const hit = (await res.json())[0];
  return hit ? {lonlat: [+hit.lon, +hit.lat], label: hit.display_name.split(",").slice(0, 2).join(",")} : null;
}
async function findAddress(inputId, which) {
  const q = document.getElementById(inputId).value.trim();
  if (!q) return;
  // a station or neighborhood name typed into the address box still works, without asking the internet
  const norm = (t) => t.toLowerCase().replace(/ \(neighborhood\)$/, "").replace(/^the /, "").trim();
  const known = byLabel.get(q.toLowerCase()) || stations.find((x) => norm(x.name) === norm(q))
    || areas.find((x) => x.name && norm(x.name) === norm(q));
  if (known) {
    if (known.lonlat) return which === "start" ? setStart(known.lonlat, label(known), known) : setDest(known.lonlat, known.name);
    return which === "start" ? chooseArea(known) : chooseDest(known);
  }
  msg("Searching…");
  try {
    const hit = await geocode(q);
    if (!hit) return msg(`No Chicago address found for "${q}". Try adding a street number, or tap the map.`);
    which === "start" ? setStart(hit.lonlat, hit.label) : setDest(hit.lonlat, hit.label);
  } catch (e) {
    msg("Address search isn't available here (this preview can't reach outside sites). Tap the map, or type a station or neighborhood name.");
  }
}

/* ---------- strip chart: where one value sits among all stations / neighborhoods / trips ---------- */
// strip({vals, mine, fmt, lo, hi, color, unit}): every value is a faint tick; the median is a taller tick;
// yours is a large dot in the mode's colour. The scale is capped at the 95th percentile so one outlier
// can't squash everyone else to the left. Built from HTML (positions in %), so it resizes with the card.
function strip({vals, mine, fmt: f = d3.format(".2~r"), lo = "lower", hi = "higher", color = "var(--ink)", unit = ""}) {
  const all = vals.filter((x) => x != null && isFinite(x)).sort(d3.ascending);
  if (!all.length || mine == null) return "";
  // thousands of trips would be thousands of ticks: keep 200 evenly spaced quantiles, which look the same
  const v = all.length > 200 ? d3.range(200).map((i) => d3.quantileSorted(all, i / 199)) : all;
  const max = d3.quantile(v, 0.95), min = v[0], med = d3.median(v);
  const x = (n) => ((Math.min(n, max) - min) / (max - min || 1) * 100).toFixed(1);
  return `<div class="strip" role="img" aria-label="Yours: ${esc(f(mine))}${unit}. Chicago's middle: ${esc(f(med))}${unit}.">
      <div class="strack">${v.map((n) => `<i style="left:${x(n)}%"></i>`).join("")}
        <b class="med" style="left:${x(med)}%" title="Chicago's middle: ${esc(f(med))}${unit}"></b>
        <span class="me" style="left:${x(mine)}%;background:${color}" title="Yours: ${esc(f(mine))}${unit}"></span></div>
      <div class="sends"><span>${esc(lo)}</span><span>middle ${esc(f(med))}${unit}</span><span>${esc(hi)}</span></div></div>`;
}

/* ---------- map ---------- */
// drawMap(el, mode): el = the <div> to draw in, mode = which card or layer is on screen
//   "pick"                    areas outlined, lines and stations in line colours
//   "rate"                    areas shaded by bus rate, stations sized by incidents per 100k entries
//   "incidents"               stations sized by total incidents (to show how raw counts mislead)
//   "bus" / "drive"           areas shaded by bus rate / severe-crash rate, stations small
//   "cost"/"time"/...         everything dimmed except the chosen station and area
function drawMap(el, mode) {
  const W = el.clientWidth, H = el.clientHeight;
  if (!W || !H || !areaGeo) return;
  const pad = W < 520 ? 10 : 24;
  // Projection: turns [longitude, latitude] into [x, y] pixels, fitted so the city and every station fill the box
  const proj = d3.geoMercator().fitExtent([[pad, pad], [W - pad, H - pad]],
    {type: "GeometryCollection", geometries: [...areaGeo.features.map((f) => f.geometry),
      {type: "MultiPoint", coordinates: stations.map((d) => d.lonlat)}]});
  const path = d3.geoPath(proj);   // turns a GeoJSON polygon or line into an SVG path string

  const sized = ["rate", "incidents"].includes(mode);
  const shaded = ["rate", "bus", "drive", "cost", "time", "ghost"].includes(mode);
  const val = mode === "incidents" ? (d) => d.safety.incidents : (d) => d.safety.per_100k_entries ?? 0;
  const r = d3.scaleSqrt().domain([0, d3.max(stations.filter((d) => d.safety.confidence !== "low"), val)]).range([1.5, W < 520 ? 11 : 16]);
  // which area number to shade: driving mode -> severe crashes per 100M miles, otherwise bus rate
  // unranked areas (too few incidents) return null and stay unfilled
  // time mode: CTA door-to-door minutes from the trip's start to each area (an "isochrone" map)
  // ghost mode: buses that never came, out of every 100 scheduled (2024 snapshot)
  const areaVal = mode === "ghost" ? (a) => ghostArea(a) ? per100(ghostArea(a).ghost_pct) : null
    : mode === "time" ? (a) => a && selArea ? odGet("transit", selArea.id, a.id) : null
    // cost mode: what one car trip from your start to each area costs (keeping, running, parking), as on the Money page
    : mode === "cost" ? (a) => { if (!a || !selArea || a === selArea) return null; const W = week(tripFor(selArea, a)); return W ? W.perTrip : null; }
    : mode === "drive"
    ? (a) => a && a.driving.city_percentile != null ? a.driving.per_100m_vmt : null
    : (a) => a && a.safety.bus_city_percentile != null ? a.safety.bus_per_1k_transit_commuters_yr : null;
  // sequential colour: dark (low) to coral (high), capped at the 95th percentile so one outlier can't wash out the rest
  // cost starts its scale at the cheapest trip, since no car trip costs $0
  const lo = mode === "cost" ? d3.min(areas, areaVal) : 0;
  // crime and crash layers go from dark to the flag red (more red = more reports); cost, time and ghost
  // buses stay neutral grey, because "more" there isn't danger
  const crime = ["rate", "bus", "drive", "incidents"].includes(mode);
  const shade = d3.scaleSequential([lo, d3.quantile(areas.map(areaVal).filter((v) => v != null), 0.95)],
    crime ? d3.interpolateRgb("#1c1416", "#E4002B") : d3.interpolateRgb("#161616", "#d8d2c4")).clamp(true);

  const svg = d3.select(el).selectAll("svg").data([0]).join("svg");
  svg.attr("viewBox", `0 0 ${W} ${H}`).attr("role", "img").attr("aria-label", "Map of Chicago community areas and L stations");
  // one <g> per layer, created once, drawn bottom to top
  // on the Explore map every layer sits in one <g> that d3.zoom moves and scales; the legend stays put
  const ex = el === exEl;
  const root = ex ? svg.selectAll("g.zoomroot").data([0]).join("g").attr("class", "zoomroot") : svg;
  const layer = (name) => (name === "legend" ? svg : root).selectAll(`g.${name}`).data([0]).join("g").attr("class", name);
  const gA = layer("areas"), gL = layer("lines"), gS = layer("stns"), gT = layer("labels");

  // D3 data join: one element per feature. .join() adds missing ones, updates existing ones, removes extras,
  // so calling drawMap again (new mode, new selection, window resize) just updates the same elements.
  gA.selectAll("path").data(areaGeo.features, (f) => f.properties.id).join("path")
    .attr("d", path)
    .attr("fill", (f) => { const v = shaded ? areaVal(areaById.get(f.properties.id)) : null; return v == null ? "#0b0b0b" : shade(v); })
    .attr("stroke", (f) => ex && exPick && exPick.a && f.properties.id === exPick.a.id ? "#F5B700"
      : selArea && f.properties.id === selArea.id ? "#fff" : destArea && f.properties.id === destArea.id ? "#5fe3c8" : "#333")
    .attr("stroke-width", (f) => (selArea && f.properties.id === selArea.id) || (destArea && f.properties.id === destArea.id) ? 2 : .6)
    .attr("class", "area")
    // tapping a neighbourhood: sets the start if there is none yet, otherwise sets the destination
    // story map: a tap drops your start or destination exactly where you tapped (proj.invert turns pixels back into [lon, lat])
    // explore map: a tap opens that neighbourhood's card
    .on("click", (ev, f) => {
      if (el === storyEl) return tap(proj.invert(d3.pointer(ev, svg.node())));
      // Explore: a tap only shows that place's card; it doesn't change your trip
      const a = areaById.get(f.properties.id); if (!a) return;
      exPick = {s: null, a}; exCard(); drawMap(exEl, exMode);
    })
    .selectAll("title").data((f) => [f]).join("title").text((f) => areaById.get(f.properties.id)?.name || "");
  gA.selectAll("path").filter((f) => (selArea && f.properties.id === selArea.id) || (destArea && f.properties.id === destArea.id)).raise();

  gL.selectAll("path").data(lineGeo.features).join("path")
    .attr("d", path).attr("fill", "none").attr("pointer-events", "none")
    .attr("stroke", (f) => LEGEND_COLOR[f.properties.legend] || "#888")
    .attr("stroke-width", W < 520 ? 1.5 : 2.2)
    .attr("stroke-opacity", ex ? .3 : sized || shaded ? .25 : .85);

  const data = stations.slice().sort((a, b) => sized ? val(b) - val(a) : 0);
  gS.selectAll("circle").data(data, (d) => d.id).join("circle")
    .attr("class", "stn")
    .attr("cx", (d) => proj(d.lonlat)[0]).attr("cy", (d) => proj(d.lonlat)[1])
    // unranked stations (<10 incidents) stay small grey dots so a noisy rate can't look big
    // data-r: the radius before zooming (zooming in divides it by the zoom level, so dots don't balloon)
    .attr("data-r", (d) => sized ? (d.safety.confidence === "low" ? 2.2 : r(val(d))) : (d === selected ? 7 : shaded ? 1.8 : 3))
    .attr("r", function () { return this.getAttribute("data-r"); })
    // incident circles in the CTA blue, so they stand out on both the dark and the red neighborhoods
    .attr("fill", (d) => sized ? (d.safety.confidence === "low" ? "#3a3a3a" : MODE.l.color) : (LINE_COLOR[d.lines[0]] || "#888"))
    .attr("fill-opacity", (d) => d === selected ? 1 : sized ? .75 : .9)
    .attr("stroke", (d) => ex && exPick && exPick.s === d ? "#F5B700" : d === selected ? "#fff" : "#000")
    .attr("stroke-width", (d) => (ex && exPick && exPick.s === d) || d === selected ? 2.5 : .6)
    .on("click", (ev, d) => {
      ev.stopPropagation();
      if (ex) { exPick = {s: d, a: areaById.get(d.community_area) || areaAt(d.lonlat)}; exCard(); drawMap(exEl, exMode); return; }
      if (startPt && !destPt) setDest(d.lonlat, d.name); else { if (destPt) resetTrip(); choose(d); }
    })
    .selectAll("title").data((d) => [d]).join("title").text((d) => label(d));
  gS.selectAll("circle").filter((d) => d === selected).raise();

  // legend: what the shading and the dot sizes mean, drawn in the bottom-left corner
  const LEG = {time: "CTA minutes from your start", cost: "One car trip from your start, $", bus: "Bus incidents / 1,000 transit commuters / yr",
               safety: "Bus incidents / 1,000 transit commuters / yr", rate: "Bus incidents / 1,000 transit commuters / yr", drive: "Serious crashes / 100M miles",
               ghost: "Ghost buses per 100 scheduled (2024)"};
  const vals = areas.map(areaVal).filter((v) => v != null);
  const legend = layer("legend").attr("transform", `translate(${pad},${H - pad - 44})`);
  const gid = "g" + el.id;
  legend.selectAll("*").remove();
  if (shaded && vals.length) {
    const grad = legend.append("defs").append("linearGradient").attr("id", gid);
    grad.selectAll("stop").data([0, .5, 1]).join("stop").attr("offset", (t) => t)
      .attr("stop-color", (t) => shade(lo + t * (shade.domain()[1] - lo)));
    legend.append("text").attr("y", 0).attr("class", "leg").text(LEG[mode] || "");
    legend.append("rect").attr("y", 8).attr("width", 140).attr("height", 10).attr("fill", `url(#${gid})`).attr("stroke", "#444");
    const f = mode === "cost" ? d3.format("$,.0f") : mode === "time" ? (v) => Math.round(v) + " min" : d3.format(".1f");
    legend.append("text").attr("class", "leg").attr("y", 32).text(f(lo));
    legend.append("text").attr("class", "leg").attr("x", 140).attr("y", 32).attr("text-anchor", "end").text(f(shade.domain()[1]) + "+");
  }
  if (sized) {
    const lg = legend.append("g").attr("transform", `translate(0,${shaded ? -52 : 0})`);
    lg.append("text").attr("class", "leg").text(mode === "incidents" ? "L reports, total" : "L reports / 100k entries");
    const ref = r.domain()[1];
    [ref / 4, ref].forEach((v, k) => {
      lg.append("circle").attr("cx", 10 + k * 46).attr("cy", 26).attr("r", r(v)).attr("fill", "none").attr("stroke", MODE.l.color);
      lg.append("text").attr("class", "leg").attr("x", 10 + k * 46 + r(v) + 3).attr("y", 30).text(d3.format(".2~r")(v));
    });
  }

  // the trip: a straight line from the start area's centre to the destination's (not the route itself)
  const ends = startPt && destPt ? [[startPt.lonlat, destPt.lonlat]] : [];
  // bus routes you can walk to from the start, drawn under the stations in the bus colour
  const nb = busRoutes && el === storyEl ? nearBus.slice(0, 4).map((r) => ({id: r.id, line: busRoutes[r.id].line})) : [];
  layer("busnear").selectAll("path").data(nb, (r) => r.id).join("path")
    .attr("d", (r) => path({type: "LineString", coordinates: r.line})).attr("fill", "none").attr("pointer-events", "none")
    .attr("stroke", MODE.bus.color).attr("stroke-width", 2.5).attr("stroke-opacity", .9);
  gS.raise();
  layer("trip").raise().selectAll("line").data(ends).join("line")
    .attr("x1", (e) => proj(e[0])[0]).attr("y1", (e) => proj(e[0])[1])
    .attr("x2", (e) => proj(e[1])[0]).attr("y2", (e) => proj(e[1])[1])
    .attr("stroke", "#5fe3c8").attr("stroke-width", 2.5).attr("stroke-dasharray", "6 5").attr("pointer-events", "none");
  // pins: the exact start (white) and destination (teal) points
  const pins = [startPt && {p: startPt, c: "#fff"}, destPt && {p: destPt, c: "#5fe3c8"}].filter(Boolean);
  // the nearest bus stop to the start: a small square in the bus colour
  layer("stop").raise().selectAll("rect").data(nearStop && el === storyEl ? [nearStop] : []).join("rect").attr("pointer-events", "none")
    .attr("x", (d) => proj(d.lonlat)[0] - 4).attr("y", (d) => proj(d.lonlat)[1] - 4).attr("width", 8).attr("height", 8)
    .attr("fill", MODE.bus.color).attr("stroke", "#000");
  layer("pins").raise().selectAll("circle").data(pins).join("circle").attr("pointer-events", "none")
    .attr("cx", (d) => proj(d.p.lonlat)[0]).attr("cy", (d) => proj(d.p.lonlat)[1]).attr("r", 6)
    .attr("fill", "#000").attr("stroke", (d) => d.c).attr("stroke-width", 3);
  gT.raise();

  // one text label: the chosen station, or the chosen area's name at its centroid
  const tag = startPt && el === storyEl ? {xy: proj(startPt.lonlat), text: selected ? `${startPt.label.split(",")[0]} · near ${selected.name}` : startPt.label.split(",")[0]}
    : selected ? {xy: proj(selected.lonlat), text: selected.name}
    : selArea ? {xy: path.centroid(areaGeo.features.find((f) => f.properties.id === selArea.id)), text: selArea.name} : null;
  gT.selectAll("text").data(tag ? [tag] : []).join("text")
    .each(function (t) {
      const left = t.xy[0] > W * (W < 520 ? .4 : .6);   // on phones flip earlier so the label fits
      d3.select(this).attr("x", t.xy[0] + (left ? -12 : 12)).attr("y", t.xy[1] + 4)
        .attr("text-anchor", left ? "end" : "start").attr("font-weight", 600).text(t.text);
    });
  if (ex) setupZoom(el, svg, root);
}

// setupZoom(): d3.zoom on the Explore map. Scroll / pinch zooms, drag moves; the + / − / Whole city
// buttons do the same. Dots and labels are divided by the zoom level so they keep their size on screen.
function setupZoom(el, svg, root) {
  const apply = (t) => {
    root.attr("transform", t);
    root.selectAll("circle[data-r]").attr("r", function () { return this.getAttribute("data-r") / t.k; });
    root.selectAll("g.labels text").style("font-size", `${13 / t.k}px`);
    root.selectAll("g.pins circle").attr("r", 6 / t.k);
  };
  if (!el.__zoom) {
    // on a phone, one finger scrolls the page as usual; two fingers pinch-zoom and drag the map
    el.__zoom = d3.zoom().scaleExtent([1, 12])
      .filter((ev) => !ev.button && (!ev.touches || ev.touches.length > 1))
      .on("zoom", (ev) => apply(ev.transform));
    svg.call(el.__zoom).style("touch-action", "pan-y");
    document.querySelectorAll(".zoombtns button").forEach((b) => b.addEventListener("click", () => {
      const s = svg.transition().duration(300);
      if (b.dataset.z === "in") s.call(el.__zoom.scaleBy, 1.8);
      else if (b.dataset.z === "out") s.call(el.__zoom.scaleBy, 1 / 1.8);
      else s.call(el.__zoom.transform, d3.zoomIdentity);
    }));
  }
  el.__zoom.extent([[0, 0], [el.clientWidth, el.clientHeight]]).translateExtent([[0, 0], [el.clientWidth, el.clientHeight]]);
  apply(d3.zoomTransform(svg.node()));
}

/* ---------- cards: one record -> HTML string ---------- */
function bars(rows) {
  const max = d3.max(rows, (d) => d.n) || 1;
  return `<div class="bars">${rows.map((d) => `<div class="bar"><span class="t" title="${esc(d.type)}">${esc(d.type.toLowerCase())}</span>
    <span class="track"><span class="fill ${PERSON.has(d.type) ? "" : "other"}" style="width:${(d.n / max * 100).toFixed(1)}%;display:block"></span></span>
    <span class="n">${fmt(d.n)}</span></div>`).join("")}</div>`;
}

function caveats() {
  return `<details><summary>What these numbers do and don't mean</summary><ul>${(meta.caveats || []).map((c) => `<li>${esc(c)}</li>`).join("")}</ul></details>`;
}

// Every number on a card gets three parts (Roger, 2026-12-10):
//   the number + what it means  ->  a chip: good or bad against a benchmark  ->  "Why": the main reason in the data
// statBoxes(list): the key numbers of a page as big boxes, side by side ("CTA 56 min" | "Car 33 min")
//   list = [{label, value, sub, color}]; the coloured line on top says which mode it is
const statBoxes = (list) => `<div class="stats">${list.map((b) => `<div class="stat" style="--c:${b.color}">
  <span class="slabel">${b.label}</span><b class="tnum">${b.value}</b>${b.sub ? `<small>${b.sub}</small>` : ""}</div>`).join("")}</div>`;

// statBars(rows, fmt, unit): the page's key numbers AND the chart in one: each row has the label,
//   the number in big type, a short note, and its bar. So each number is said once, next to its bar.
//   Bars are drawn like hbars(): same thickness, from 0, one shared d3.scaleLinear, axis with the unit.
//   rows = [{label, sub, color, parts: [{v, cls, title}]}]
function statBars(rows, fmt, unit) {
  const total = (r) => d3.sum(r.parts, (q) => q.v || 0);
  const x = d3.scaleLinear().domain([0, d3.max(rows, total) || 1]).nice(4);
  const pct = (v) => (x(v) / x(x.domain()[1]) * 100).toFixed(2);
  const row = (r) => `<div class="sb" style="--c:${r.color}"><div class="sbhead"><span class="slabel">${r.label}</span>
      <b class="tnum">${fmt(total(r))}</b>${r.sub ? `<small>${r.sub}</small>` : ""}</div>
      <span class="htrack">${r.parts.map((q) => `<span class="seg ${q.cls}" style="width:${pct(q.v || 0)}%" title="${q.title || ""}"></span>`).join("")}</span></div>`;
  const ticks = x.ticks(4).map((t) => `<i style="left:${pct(t)}%">${fmt(t)}</i>`).join("");
  return `<div class="sbars">${rows.map(row).join("")}
    <div class="sb axis"><span class="t">${unit}</span><span class="ticks">${ticks}</span></div></div>`;
}

// waffle(n, of, color): "n in 100": 100 small squares, n of them empty. Used for buses that never came.
const waffle = (n, label) => `<span class="waffle" role="img" aria-label="${n} in 100 ${label}">${d3.range(100).map((i) => `<i${i >= 100 - n ? ' class="miss"' : ""}></i>`).join("")}</span>`;

// hbars(rows, fmt, unit): a horizontal bar chart drawn from the numbers, with d3 doing the maths.
//   Every bar has the same thickness and starts at 0, and all bars share one scale (d3.scaleLinear),
//   so a bar twice as long means twice the minutes or dollars. Under the bars, an axis with its unit.
//   rows = [{label, parts: [{v, cls, title}]}]: a bar with several parts is stacked (e.g. driving + parking).
function hbars(rows, fmt, unit) {
  const total = (r) => d3.sum(r.parts, (q) => q.v || 0);
  const x = d3.scaleLinear().domain([0, d3.max(rows, total) || 1]).nice(4);   // nice(): round the axis end
  const pct = (v) => (x(v) / x(x.domain()[1]) * 100).toFixed(2);              // value -> % of the track
  const bar = (r) => `<div class="hb"><span class="t">${r.label}</span>
      <span class="htrack">${r.parts.map((q) => `<span class="seg ${q.cls}" style="width:${pct(q.v || 0)}%" title="${q.title || ""}"></span>`).join("")}</span>
      <span class="n tnum">${fmt(total(r))}</span></div>`;
  const ticks = x.ticks(4).map((t) => `<i style="left:${pct(t)}%">${fmt(t)}</i>`).join("");
  return `<div class="hbars">${rows.map(bar).join("")}
    <div class="hb axis"><span class="t">${unit}</span><span class="ticks">${ticks}</span><span class="n"></span></div></div>`;
}

const why = (t) => t ? `<p class="why"><b>Why?</b> ${t}</p>` : "";
const chip = (cls, txt) => `<span class="chip ${cls}">${txt}</span>`;
// fine(title, html): the method notes under a card, folded away so the card shows its answer first.
// Open, they read at body size (not tiny grey text).
const fine = (title, html) => html ? `<details class="fine"><summary>${title}</summary><div>${html}</div></details>` : "";
// tripName(): the trip as the reader named it ("Logan Square → Daley Plaza"), the same on every page
const short = (t) => String(t).split(",")[0];
const tripName = () => startPt && destPt ? `${esc(short(startPt.label))} → ${esc(short(destPt.label))}` : "";
// areasNote(): trip times and costs are worked out between neighbourhood centres; say which ones, once per card
const areasNote = () => selArea && destArea ? `Times and costs are measured between the centres of ${esc(selArea.name)} and ${esc(destArea.name)}, the neighborhoods your two points are in.` : "";

// The L station part of the safety card
function stationPart(s) {
  const f = s.safety;
  const head = `<h3>On the L · ${esc(label(s))}</h3>`;
  if (f.confidence === "low") {
    return `${head}${chip("mid", "Too few reports to judge")}<p class="big tnum">${fmt(f.incidents)} <small>reported incidents on the platform or in the station in ${meta.span_years} years</small></p>
      ${why("With fewer than 10 reports, one bad week would swing the rate, so this station isn't compared with others.")}`;
  }
  // per_100k_entries -> "1 incident for every N entries", easier to picture than a rate
  const oneIn = d3.format(",.2r")(1e5 / f.per_100k_entries), medIn = d3.format(",.2r")(1e5 / meta.city_station_median);
  // the reason depends on whether most reports were against a person, not on which single type is on top
  const top = f.top_types[0], nPerson = Math.round(f.person_share * f.incidents);
  const reason = f.person_share >= 0.5
    ? `${fmt(nPerson)} of the ${fmt(f.incidents)} reports here were against a person (battery, assault, robbery…); the most common was ${esc(top.type.toLowerCase())}. ${fmt(Math.round(f.night_share * f.incidents))} happened between 8 pm and 6 am.`
    : `Most reports here weren't against a person: ${fmt(nPerson)} of ${fmt(f.incidents)} were. The most common was ${esc(top.type.toLowerCase())}.`;
  return `${head}${band(f.city_percentile)}<p class="big tnum">1 per ${oneIn} <small>entries: one reported incident for every ${oneIn} times someone entered this station. The typical L station: one for every ${medIn}. Reports are not people: most riders are never involved.</small></p>
    ${why(reason)}
    ${bars(f.top_types)}
    ${fine("Where this number comes from", `${fmt(f.rate_incidents)} reports over ${fmt(f.entries)} entries, ${meta.rate_window_label}. Coral bars are against a person. ${esc(meta.station_rate_note || "")}`)}`;
}

// The bus part of the safety card, for a community area
function busPart(a) {
  const f = a.safety, p = a.profile || {};
  const head = `<h3>On the bus · ${esc(a.name)}</h3>`;
  if (f.bus_city_percentile == null) {
    return `${head}${chip("mid", "Too few reports to judge")}<p class="big tnum">${fmt(f.bus_incidents)} <small>reported incidents on buses or at bus stops in ${meta.span_years} years</small></p>`;
  }
  const r = f.bus_per_1k_transit_commuters_yr, med = meta.area_bus_median;
  const few = p.transit_commuters != null && p.transit_commuters < 2000;
  const reason = few
    ? `Only ${fmt(p.transit_commuters)} transit commuters live here, so a handful of reports makes the rate look high. Riders from other areas pass through too.`
    : r > med ? `${fmt(f.bus_incidents)} reports on buses and at stops in ${meta.span_years} years, against ${fmt(p.transit_commuters)} local transit commuters. Busy corridors and heavier policing both raise report counts.`
              : `${fmt(f.bus_incidents)} reports in ${meta.span_years} years for ${fmt(p.transit_commuters)} local transit commuters: a large riding population keeps the rate down.`;
  return `${head}${band(f.bus_city_percentile)}<p class="big tnum">${r} <small>reported bus incidents a year per 1,000 transit commuters (Chicago's typical neighborhood: ${med})</small></p>
    ${why(reason)}${busList()}`;
}

// busList(): the routes you can walk to from your start, with how often their buses never came (2024)
function busList() {
  if (!nearBus.length) return "";
  const g = (id) => ghost && ghost.routes[id] ? `, ${per100(ghost.routes[id].ghost_pct)} of 100 buses never came` : "";
  const stop = nearStop ? `<p class="small"><b>Your nearest stop:</b> ${esc(nearStop.name)}, ${Math.round(nearStop.m)} m away.</p>` : "";
  return `${stop}<p class="small"><b>Buses you can walk to:</b> ${nearBus.slice(0, 5).map((r) => `#${esc(r.id)} ${esc(r.name)} (${Math.round(r.m)} m${g(r.id)})`).join("; ")}.</p>`;
}

// The car part of the safety card. The chip uses serious-injury-or-fatal crashes (enough events to compare);
// deaths are shown as a count, and as a rate against the US only when there are at least MIN_DEATHS of them.
const MIN_DEATHS = 5;
const people = (n) => `${fmt(n)} ${n === 1 ? "person" : "people"}`;
function drivePart(a) {
  const f = a.driving, us = meta.us_deaths_per_100m_vmt, city = meta.city_deaths_per_100m_vmt;
  const head = `<h3>If you drove · ${esc(a.name)}</h3>`;
  const nPed = f.ped_bike_share != null ? Math.round(f.ped_bike_share * f.severe_crashes) : null;
  const others = nPed != null ? `In ${fmt(nPed)} of these ${fmt(f.severe_crashes)} crashes the person hurt worst was walking or cycling: driving puts risk on people who didn't choose it.` : "";
  if (f.city_percentile == null) {
    return `${head}${chip("mid", "Too few crashes to judge")}<p class="big tnum">${fmt(f.severe_crashes)} <small>crashes with a death or serious injury in ${meta.span_years} years</small></p>${why(others)}`;
  }
  const deathLine = f.deaths >= MIN_DEATHS && f.deaths_per_100m_vmt != null
    ? `${people(f.deaths)} killed: ${f.deaths_per_100m_vmt} deaths per 100 million miles driven, against ${us} for the US and ${city} for all of Chicago.`
    : `${people(f.deaths)} killed, too few to turn into a rate.`;
  return `${head}${band(f.city_percentile)}<p class="big tnum">${f.per_100m_vmt} <small>crashes with a death or serious injury per 100 million miles driven by residents. Chicago's typical neighborhood: ${meta.area_driving_median}.</small></p>
    ${why(`${fmt(f.severe_crashes)} such crashes here in ${meta.span_years} years. ${deathLine} ${others}`)}
    ${fine("Where this number comes from", `Miles are those driven by people who live here; crashes are counted where they happen. ${esc(meta.us_deaths_source || "")}.`)}`;
}

// the CTA half (L station + bus) and the car half get their own story steps, so neither card is taller than the screen
function ctaSafetyCard(s, a) {
  if (!s && !a) return `<h3>Safety on the CTA</h3><p class="big">Pick a station or neighborhood first</p>`;
  const parts = [];
  if (s) parts.push(stationPart(s));
  if (a) parts.push(busPart(a));
  if (!s) parts.unshift(`<p class="small muted">Pick a station too to see the L figure.</p>`);
  return parts.join("<hr>") + caveats();
}
function carSafetyCard(a) {
  if (!a) return `<h3>Safety if you drove</h3><p class="big">Pick a Chicago station or neighborhood first</p>`;
  return drivePart(a) + caveats();
}


// Cost card: what one trip by car really costs (keeping + running + parking it; not buying it), against one CTA fare
const usd = d3.format("$,.0f");
function costCard() {
  const W = week(), P = meta.prices || {}, usd2 = d3.format("$.2f");
  const head = `<h3>Money${W ? " · " + tripName() : ""}</h3>`;
  if (!W) return head + `<p class="big">Pick a start and destination to price your trip</p>` + passVsCar();
  const parts = [["Keeping the car", W.own, "car", "insurance, registration, city sticker"], ["Fuel and upkeep", W.run, "car2", ""], ["Parking", W.park, "car3", ""]];
  const lede = `${chip(W.perTrip > W.T.fare * 3 ? "hi" : "mid", `Driving costs ${d3.format(".0f")(W.perTrip / W.T.fare)}× the fare`)}
    <p class="big tnum">Driving costs ${usd(W.car - W.cta)} more a week than the CTA.</p>
`;
  const top = `    ${statBars([
      {label: "CTA", sub: `${W.n} rides${W.cta < W.n * W.T.fare ? `, capped at a ${usd(P.pass_7day || 20)} 7-day pass` : ` at ${usd2(W.T.fare)}`}`, color: MODE.l.color, parts: [{v: W.cta, cls: "cta", title: "CTA fares"}]},
      {label: "Car", sub: `${usd2(W.perTrip)} a trip, not counting buying the car`, color: MODE.car.color, parts: parts.map(([t, v, cc]) => ({v, cls: cc, title: t}))}],
      usd, "dollars a week")}
    <p class="say">The biggest part, ${usd(W.own)} a week, is keeping the car (insurance, registration, city sticker), which you pay even on days you don't drive.${W.park > W.run ? ` Parking at ${esc(destArea.name)} costs more than the fuel.` : ""}</p>
    <p class="key">${parts.map(([t, v, c]) => `<span><i class="seg ${c}"></i>${t} ${usd(v)}</span>`).join("")}</p>
    ${fine("How this was worked out", `<p>${W.n} one-way trips a week, parked about ${habits.parkHours} h each time (a work or school day). ${areasNote()}</p>
      <p><b>Buying the car is not counted:</b> no purchase price, no loan payments. Only what it costs to keep and run one.</p>
      <p>Keeping = ${usd(P.keeping_chicago)} a year spread over 52 weeks: Chicago's average full-coverage insurance (${usd(P.insurance_full_coverage_chicago)}/yr, NerdWallet Dec 2026, for a 35-year-old with a clean record; newcomers with no US driving history usually pay more), license, registration and taxes (${usd(P.license_registration_taxes)}/yr, AAA 2026) and the ${usd2(P.city_sticker_passenger)} city sticker.</p>
      <p>Fuel and upkeep: ${usd2(P.fuel_per_mile + P.maintenance_repair_tires_per_mile)} a mile (AAA 2026) × ${d3.format(".1f")(W.T.miles)} miles each way.</p>
      <p>Parking at ${esc(destArea.name)}: ${usd2(W.pv.lo)}–${usd2(W.pv.hi)} a visit (${W.pv.downtown ? `meters at ${usd2(W.T.park.meter_usd_hr)}/hr, capped at a garage's daily maximum. ${esc(GARAGE_DAY.source)}` : `free side street up to a ${usd2(W.T.park ? W.T.park.meter_usd_hr : 0)}/hr meter, capped at a neighborhood garage's day rate. ${esc(GARAGE_DAY_NBHD.source)}`}); the middle of that range is used, once per round trip.</p>
      <p>CTA fare: ${usd2(W.T.fare)} ${W.T.fare === P.bus_full ? "(bus: no L station in one of the two neighborhoods)" : "(L)"}, and never more than a ${usd(P.pass_7day || 20)} 7-day pass in a week.</p>`)}`;
  return head + lede + `<div class="cols"><div>${top}</div><div>${passVsCar()}</div></div>`;
}

// Citywide comparison: an unlimited CTA pass vs the average cost of a new car (same for every area)
// Citywide comparison: a CTA 30-day pass vs keeping and running an average car in Chicago, a month
function passVsCar() {
  const p = meta.prices || {};
  if (!p.pass_30day_full || p.keeping_chicago == null) return "";
  // an average car in Chicago: keeping it (insurance, registration, sticker) + fuel and upkeep for AAA's 15,000 miles a year.
  // No purchase price or loan, no parking.
  const carMonth = (p.keeping_chicago + p.operating_subtotal) / 12;
  return `<h3 class="sub">An average car or a CTA pass, a month</h3>
    ${hbars([
      {label: "CTA pass", parts: [{v: p.pass_30day_full, cls: "cta", title: "CTA 30-day pass"}]},
      {label: "Average car", parts: [{v: p.keeping_chicago / 12, cls: "car", title: "Keeping the car"}, {v: p.operating_subtotal / 12, cls: "car2", title: "Fuel and upkeep"}]}],
      usd, "dollars a month")}
    <p class="say">A ${usd(p.pass_30day_full)} pass rides every L train and bus as often as you like. Keeping and running an average car in Chicago costs about <b>${usd(carMonth)} a month</b>, before parking and without buying it.</p>
    ${fine("Sources", esc(meta.prices_source || ""))}`;
}

/* ---------- time: one trip from the start area to the destination area ---------- */
// odGet("transit", from, to): look up one cell of a matrix in od.json (minutes, or null = no trip under 3 h)
function odGet(key, from, to) {
  if (!od || !od[key]) return null;
  const i = odIx.get(from), j = odIx.get(to);
  return i == null || j == null ? null : od[key][i][j];
}
const mins = (m) => m == null ? "–" : m < 60 ? `${Math.round(m)} min` : `${Math.floor(m / 60)} h ${Math.round(m % 60)} min`;

// tripLegs(): the legs of the chosen trip, with the extra walk from your exact points added to the
// first and last walk (see withAccess). Returns null when there's no route data.
function tripLegs(T = trip()) {
  const L = legs && selArea && destArea ? legs.legs[`${selArea.id}-${destArea.id}`] : null;
  if (!L || !L.length) return estLegs(T);
  const out = L.map((l) => [...l]);
  const a = T && T.access;
  if (a) {
    if (out[0][0] === "walk") out[0][2] += a.start.extra; else out.unshift(["walk", "", a.start.extra]);
    const z = out.length - 1;
    if (out[z][0] === "walk") out[z][2] += a.dest.extra; else out.push(["walk", "", a.dest.extra]);
  }
  return out.filter((l) => l[0] !== "walk" || Math.round(l[2]) > 0);
}
// estLegs(): until the route data is there, a 3-leg outline from what we know for sure:
//   walk to the nearest stop (straight-line distance at 80 m a minute), the CTA part (the rest of the
//   door-to-door time: waiting + riding + changing), walk from the last stop.
function estLegs(T) {
  if (!T || !T.access || T.transit == null) return null;
  const w1 = T.access.start.walk, w2 = T.access.dest.walk, ride = Math.max(1, T.transit - w1 - w2);
  const linesAt = (st) => st ? st.lines || [] : [];
  const shared = linesAt(selected).filter((l) => linesAt(destStation).includes(l));
  const what = shared.length ? ["rail", `${shared[0]} Line`] : selected && destStation ? ["rail", "L, with a change"] : ["bus", "Bus or L"];
  return [["walk", "", w1], [...what, ride], ["walk", "", w2]].filter((l) => l[0] !== "walk" || Math.round(l[2]) > 0);
}
// legColor(l): the L line's own colour, the bus colour for buses, grey for walking
function legColor(l) {
  if (l[0] === "rail") return LINE_COLOR[l[1].split(" ")[0]] || MODE.l.color;
  return l[0] === "bus" ? MODE.bus.color : "#8a8983";
}
// routeStrip(): "From → walk 9 min → Blue Line 20 min → walk 4 min → To", one box per leg
function routeStrip(T = trip()) {
  const L = tripLegs(T);
  if (!L) return "";
  // a timeline: each leg's width is its share of the trip's minutes, so a long walk looks long
  const total = d3.sum(L, (l) => l[2]);
  const leg = (l) => `<li class="${l[0]}" style="--c:${legColor(l)};flex:${Math.max(l[2], total * 0.08).toFixed(1)}">
      <i></i><span>${l[0] === "walk" ? "Walk" : esc(l[1])}</span><b>${mins(l[2])}</b></li>`;
  return `<div class="routebox"><div class="rends"><span><i class="dot from"></i>${esc(short(startPt.label))}</span><span>${esc(short(destPt.label))}<i class="dot to"></i></span></div>
    <ol class="route" aria-label="Your CTA route">${L.map(leg).join("")}</ol>
    ${legs ? "" : `<p class="tiny muted">Walks are straight-line estimates; the CTA part includes waiting and any change.</p>`}</div>`;
}

// trip(): every number the Time, Cost and Trade-off cards need for the chosen trip
// tripFor(from, to): the same numbers for any pair of areas (the trade-off card prices every destination)
const trip = () => withAccess(tripFor(selArea, destArea));

/* ---------- access: can you actually walk to the CTA from the exact points you picked? ----------
   The trip times in od.json run from each neighbourhood's population centre. If you pick a spot far
   from any stop (a park, an industrial area, the edge of the city), the real CTA trip is longer:
   you have to walk further to the first stop and from the last one. withAccess() adds that walk. */
const WALK_M_PER_MIN = 80;     // walking speed, about 4.8 km/h (the same speed the pick message uses)
const ACCESS_FAR = 1200;       // nearest stop over ~15 minutes' walk: "the CTA barely reaches here"
// nearestCTA(lonlat): the closest L station or bus stop, however far away it is
function nearestCTA(lonlat) {
  let best = {m: Infinity, name: null};
  stations.forEach((s) => { const d = metres(lonlat, s.lonlat); if (d < best.m) best = {m: d, name: `${s.name} (L)`}; });
  (busStops || []).forEach((b) => { const d = metres(lonlat, [b[2], b[3]]); if (d < best.m) best = {m: d, name: `${b[1]} (bus)`}; });
  return best;
}
// access(pt, area): how far the exact point is from the CTA, and how much further that is than the area's centre
function access(pt, area) {
  const here = nearestCTA(pt.lonlat), c = areaCentre(area);
  const centre = c ? nearestCTA(c) : here;
  return {m: here.m, name: here.name, walk: here.m / WALK_M_PER_MIN, far: here.m > ACCESS_FAR,
          extra: Math.max(0, here.m - centre.m) / WALK_M_PER_MIN};   // extra minutes of walking, never negative
}
function withAccess(T) {
  if (!T || !startPt || !destPt || !stations.length) return T;
  const a = {start: access(startPt, selArea), dest: access(destPt, destArea)};
  const add = a.start.extra + a.dest.extra;
  if (T.transit == null) return {...T, access: a};
  return {...T, access: a, walkExtra: add, transit: T.transit + add,
          lo: T.lo != null ? T.lo + add : null, hi: T.hi != null ? T.hi + add : null};
}
function tripFor(from, to) {
  if (!from || !to || from === to || !od) return null;
  const f = from.id, t = to.id, P = meta.prices || {};
  const miles = odGet("car_miles", f, t);
  const park = (od.parking || {})[t] || null;
  return {
    transit: odGet("transit", f, t), lo: odGet("transit_lo", f, t), hi: odGet("transit_hi", f, t),
    drive: odGet("car_drive", f, t) ?? odGet("car", f, t), car: odGet("car", f, t), free: odGet("car_freeflow", f, t),
    miles, park,
    // fare: the L fare, or the bus fare when one of the two neighbourhoods has no L station (the trip is by bus)
    fare: from.stations.length && to.stations.length ? (P.L_train_full ?? 2.5) : (P.bus_full ?? 2.25),
    carRun: miles != null && P.fuel_per_mile != null ? miles * (P.fuel_per_mile + P.maintenance_repair_tires_per_mile) : null
  };
}

// week(): the trip repeated over a week, using the user's habits. Everything the verdicts need.
//   car cost  = keeping the car (insurance, registration, sticker; not buying it) over 52 weeks + fuel/upkeep per mile + parking
//   CTA cost  = pay per ride, capped at a 7-day pass
function week(T = trip()) {
  if (!T || T.transit == null || T.car == null) return null;
  const P = meta.prices || {}, n = habits.trips;
  // keeping the car: Chicago insurance + license/registration + city sticker (pipeline: keeping_chicago).
  // The price of buying the car (depreciation) and loan interest are left out (Roger, 2026-12-11).
  const own = (P.keeping_chicago ?? 0) / 52;
  const run = (T.carRun || 0) * n;
  const pv = parkingPerVisit(T.park, habits.parkHours);
  const park = pv.mid * (n / 2);                             // you park once per round trip (middle of the range)
  const car = own + run + park;
  const cta = Math.min(n * T.fare, P.pass_7day || 20);
  const saved = (T.transit - T.car) * n;                     // minutes driving saves per week (negative = CTA faster)
  const perTrip = car / n, perMin = T.transit > T.car ? (perTrip - T.fare) / (T.transit - T.car) : null;
  return {n, own, run, park, pv, car, cta, saved, perTrip, perMin, T};
}

function timeCard() {
  const head = `<h3>Time${startPt && destPt ? " · " + tripName() : ""}</h3>`;
  if (!selArea) return `${head}<p class="big">Pick where you start first</p>${selected ? `<p class="muted">${esc(selected.name)} is outside Chicago's community areas, so trip times aren't available.</p>` : ""}`;
  if (!destArea) return `${head}<p class="big">Now pick where you're going</p>`;
  if (selArea === destArea) return `${head}<p class="big">Pick a destination in another neighborhood</p><p class="note">Both points are in ${esc(selArea.name)}. Trip times are measured from one neighborhood's centre to another's, so a trip inside one neighborhood can't be compared.</p>`;
  const T = trip();
  if (!od) return `${head}<p class="big">Trip times are loading soon</p>`;
  if (!T || T.transit == null) return `${head}<p class="big">No CTA trip under 3 hours</p>`;
  const parkSearch = T.car != null && T.drive != null ? T.car - T.drive : 0;
  // chip: is this a good or bad trip for transit, against every trip in the city (CTA time ÷ car time)
  const ratio = T.car ? T.transit / T.car : null;
  const verdict = ratio == null ? "" : ratio <= meta.od_ratio_q1 ? chip("lo", "Better than most trips for transit")
    : ratio >= meta.od_ratio_q3 ? chip("hi", "Worse than most trips for transit") : chip("mid", "A typical trip for transit");
  // headline: minutes saved, which differ a lot between trips (the ratio is about the same everywhere)
  const extra = T.transit - T.car;
  const headline = Math.abs(extra) < 3 ? "Driving and the CTA take about the same time."
    : extra > 0 ? `Driving saves you ${mins(extra)} each way.` : `The CTA saves you ${mins(-extra)} each way.`;
  // one plain sentence on why, then the bus line Roger found useful
  const linesIn = (a) => new Set(a.stations.flatMap((id) => stationById.get(id)?.lines || []));
  const lf = linesIn(selArea), lt = linesIn(destArea), shared = [...lf].filter((l) => lt.has(l));
  const reason = ratio < 1 ? "Traffic and parking cost the driver more time than waiting and walking cost the rider."
    : shared.length ? `One train, the ${shared.join(" or ")} Line, runs between the two.`
    : lf.size && lt.size ? "No single L line connects the two, so you change trains or take a bus."
    : `${esc((!lf.size ? selArea : destArea).name)} has no L station, so you rely on buses and walking.`;
  const walk = T.walkExtra >= 1 ? `, incl. ${mins(T.walkExtra)} extra walk` : "";
  return `${head}${verdict}<p class="big tnum">${headline}</p>
    <div class="cols"><div>
    ${statBars([
      {label: "CTA", sub: `door to door${walk}`, color: MODE.l.color, parts: [{v: T.transit, cls: "cta", title: "CTA, door to door"}]},
      {label: "Car", sub: `${mins(T.drive)} driving + ${mins(parkSearch)} finding a space`, color: MODE.car.color,
        parts: [{v: T.drive, cls: "car", title: "Driving in morning traffic"}, {v: parkSearch, cls: "car2", title: "Finding a space"}]}],
      (v) => `${Math.round(v)} min`, "minutes, one way")}
    <p class="say">${reason}${T.access && (T.access.start.far || T.access.dest.far) ? " The CTA barely reaches one end of this trip." : ""}</p>
    </div><div>
    ${routeStrip(T)}
    ${ghostNote()}
    </div></div>
    ${fine("How these times were measured", `<p>${areasNote()} The CTA time is the typical (median) trip if you leave any minute between 8 and 9 am on a weekday; leaving earlier or later it ranges from ${mins(T.lo)} to ${mins(T.hi)}. The route shown is the one r5py finds for an 8:00 am departure, so its legs can add up to a slightly different total. Walking from the parked car isn't counted.${T.free != null ? ` With empty roads the drive would take ${mins(T.free)}.` : ""} Across Chicago the CTA typically takes ${meta.od_median_ratio}× as long as the car; here it's ${d3.format(".1f")(ratio)}×.</p><ul>${
      Object.values(od.meta || {}).flatMap((v) => v && typeof v === "object" ? Object.values(v) : [v]).filter((v) => typeof v === "string").map((v) => `<li>${esc(v)}</li>`).join("")}</ul>`)}`;
}

/* ---------- safety first: L vs bus vs car for this trip (the lead card) ---------- */
// Sourced anchors used on the cards (no number here is a guess):
const ANCHORS = {
  nsc: "National Safety Council, Injury Facts, \"Deaths by transportation mode\": over the last 10 years the death rate per passenger mile in cars and other passenger vehicles was over 70 times that of buses and 20 times that of passenger trains (US).",
  wage: 17.05, wageSource: "Chicago minimum wage from July 1, 2026: $17.05 an hour (City of Chicago, via ABC7 Chicago)"
};
// Mode colours (Roger, 2026-12-11): the Chicago flag's light blue for the CTA, its red for the car.
// The bus is a paler blue so it reads as "CTA" but stays apart from the L. Keep in step with --l/--bus/--car in style.css.
const MODE = {l: {name: "L train", the: "the L", color: "#41B6E6"}, bus: {name: "Bus", the: "the bus", color: "#A9DEF5"}, car: {name: "Car", the: "driving", color: "#E4002B"},
              bike: {name: "Bike", the: "cycling", color: "#3DDC97"}, ride: {name: "Rideshare", the: "a rideshare", color: "#F5B700"},
              air: {name: "Low-altitude flight", the: "flying", color: "#cbc7bd"}};
// pctRank(vals, v): share of values strictly below v (0 = lowest in the city, 1 = highest)
const pctRank = (vals, v) => { const ok = vals.filter((x) => x != null); return ok.length ? ok.filter((x) => x < v).length / ok.length : null; };

// modeRisk(): one comparable row per mode. Each uses the best data we have:
//   along the route (data/along.json) when it has loaded, otherwise the place where you start.
function modeRisk() {
  const out = {};
  // L: risk along the stations your ride passes, or the station nearest your start
  const lp = along && along.l && selected && destStation ? (along.l[selected.id] || {})[destStation.id] : null;
  if (lp && lp.risk != null) {
    const all = Object.values(along.l).flatMap((row) => Object.values(row).map((p) => p.risk));
    out.l = {mine: lp.risk, vals: all, unit: " per 100k entries", where: `average over the ${lp.via.length} stations you pass (${lp.lines.join(", ")} Line${lp.lines.length > 1 ? "s" : ""})`,
             lo: "safer than most rides", hi: "riskier than most rides"};
  } else if (selected && selected.safety.confidence !== "low") {
    out.l = {mine: selected.safety.per_100k_entries, vals: stations.filter((s) => s.safety.confidence !== "low").map((s) => s.safety.per_100k_entries),
             unit: " per 100k entries", where: `reports at ${esc(selected.name)}, the station nearest your start`, lo: "fewer than most stations", hi: "more than most stations"};
  }
  // Bus: the routes you can walk to, or the neighbourhood you start in
  // bus routes are compared per 100,000 rides (riders, not miles, are who gets hurt); the routes are the ones
  // that stop at your nearest stop, or failing that every route within a short walk
  const mine = nearStop && nearStop.routes.length ? nearStop.routes : nearBus.map((r) => r.id);
  const br = along && along.bus ? mine.map((id) => along.bus[id]).filter((r) => r && r.per_100k_rides != null) : [];
  if (br.length) {
    out.bus = {mine: d3.mean(br, (r) => r.per_100k_rides), vals: Object.values(along.bus).map((r) => r.per_100k_rides), unit: " per 100k rides",
               where: `reports on ${br.map((r) => esc(r.name)).join(", ")} (the route${br.length > 1 ? "s" : ""} at your stop)`, lo: "fewer than most routes", hi: "more than most routes"};
  } else if (selArea && selArea.safety.bus_city_percentile != null) {
    out.bus = {mine: selArea.safety.bus_per_1k_transit_commuters_yr, vals: areas.map((a) => a.safety.bus_city_percentile != null ? a.safety.bus_per_1k_transit_commuters_yr : null),
               unit: " a year per 1,000 local transit commuters", where: `reports on buses and at stops in ${esc(selArea.name)}`, lo: "fewer than most areas", hi: "more than most areas"};
  }
  // Car: serious crashes along the drive, or per mile driven by people who live where you start
  const key = selArea && destArea ? `${selArea.id}-${destArea.id}` : null;
  const cr = along && along.car && key ? along.car[key] : null;
  // per 100 million miles driven on the roads of this route (like per entry / per ride for the CTA rows)
  if (cr && cr.per_100m_vmt != null) {
    out.car = {mine: cr.per_100m_vmt, vals: Object.values(along.car).map((r) => r.per_100m_vmt), unit: " per 100M miles",
               where: `serious crashes along the roads you'd drive (${d3.format(".1f")(cr.miles)} miles), per mile driven`, lo: "fewer than most drives", hi: "more than most drives"};
  } else if (selArea && selArea.driving.city_percentile != null) {
    out.car = {mine: selArea.driving.per_100m_vmt, vals: areas.map((a) => a.driving.city_percentile != null ? a.driving.per_100m_vmt : null),
               unit: " per 100M miles", where: `serious crashes per mile driven by people in ${esc(selArea.name)}`, lo: "fewer than most areas", hi: "more than most areas"};
  }
  Object.values(out).forEach((r) => { r.p = pctRank(r.vals, r.mine); });
  return out;
}

function safetyCard() {
  const head = `<h3>Safety first${startPt && destPt ? " · " + tripName() : ""}</h3>`;
  if (!selArea) return `${head}<p class="big">Pick where you start first</p>`;
  const R = modeRisk();
  // one full-width row per mode: the answer in big words on the left, the long strip chart on the right
  const row = (k) => {
    const r = R[k], m = MODE[k];
    if (!r) return `<div class="srow" style="--c:${m.color}"><div><p class="mname">${m.name}</p><p class="safe unknown">Can't judge</p></div>
      <p class="say">${k === "l" ? "No L station within a 15-minute walk, or too few reports." : "Not enough reports."}</p></div>`;
    // the safety answer in words, big: what the reader came for
    const word = r.p >= 0.67 ? "Less safe than most" : r.p <= 0.33 ? "Safer than most" : "About average";
    return `<div class="srow" style="--c:${m.color}"><div><p class="mname">${m.name}</p><p class="safe">${word}</p></div>
      <div>${strip({vals: r.vals, mine: r.mine, lo: r.lo, hi: r.hi, color: m.color})}
      <p class="say"><b class="tnum">${d3.format(".2~r")(r.mine)}</b>${r.unit}: ${r.where}.</p></div></div>`;
  };
  // two groups: the CTA (L and bus together), then the car
  const rows = `<div class="sgroup"><h4>CTA</h4>${row("l")}${row("bus")}</div><div class="sgroup"><h4>Car</h4>${row("car")}</div>`;
  return `${head}<p class="big">How safe is each way of getting there?</p>
    <p class="say">Each one against every other ride or drive in Chicago. Low is safer.</p>
    ${rows}
    ${fine("For scale, and sources", `<p><b>Deaths per mile travelled, US:</b> a car is over <b>70×</b> deadlier than a bus and <b>20×</b> deadlier than a train. These are crash deaths; the rows above count crime on transit and serious crashes, and neither includes the other.</p>
      <p>Each row is compared only with the rest of Chicago, because the three use different units (reports per entry, per ride, crashes per mile) and can't be set against each other.</p>
      <p>${esc(ANCHORS.nsc)}${along ? "" : " Route-by-route figures are on their way; for now each row is about where you start."}</p>`)}`;
}

// Trade-off. Layer 1: what each hour that driving saves costs you, against the US DOT value of travel time (VOT,
// the same number the verdict uses; Chicago's minimum wage is shown beside it only for scale),
// and against every other trip from your start. Then safety first, then time, money and reliability.
function perHourTo(dest) {
  const W = week(tripFor(selArea, dest));
  return W && W.perMin != null ? W.perMin * 60 : null;
}
function tradeoffCard() {
  const W = week();
  const head = `<h3>Your trade-off${W ? " · " + tripName() : ""}</h3>`;
  if (!W) return `${head}<p class="big">Pick a start and a destination to compare</p>`;
  const T = W.T, usd2 = d3.format("$.2f");
  const extra = T.transit - T.car, dMoney = W.perTrip - T.fare, perHour = W.perMin != null ? W.perMin * 60 : null;
  const R = modeRisk();
  const safetyRow = (k) => R[k] ? [MODE[k].name, band(R[k].p), `${d3.format(".2~r")(R[k].mine)}${R[k].unit}`] : null;
  const rows = [
    ["Safety", "", "Compared with the rest of Chicago:"], safetyRow("l"), safetyRow("bus"), safetyRow("car"),
    ["Time", extra <= 0 ? chip("lo", "CTA wins") : extra <= 10 ? chip("mid", "Close") : chip("hi", "Car wins"),
      extra <= 0 ? `The CTA is ${mins(-extra)} faster.` : `Driving is ${mins(extra)} faster each way.`],
    // money: whichever is cheaper per trip wins; within 10% counts as close
    ["Money", Math.abs(dMoney) <= 0.1 * Math.max(W.perTrip, T.fare) ? chip("mid", "Close")
      : dMoney > 0 ? chip("lo", "CTA wins") : chip("hi", "Car wins"), `${usd2(W.perTrip)} a car trip vs ${usd2(T.fare)} by CTA.`],
    ghostRow(),
  ].filter(Boolean);
  // every other destination from the same start, priced the same way: is this trip a good or bad deal for a car?
  const others = areas.filter((a) => a.name && a !== selArea).map(perHourTo).filter((v) => v != null && v > 0);
  const layer1 = perHour != null && dMoney > 0
    ? `${perHour > timeValue() ? chip("hi", "Costs more than your time is worth") : chip("lo", "Costs less than your time is worth")}
      <p class="big tnum">${usd(perHour)} <small>is what each hour that driving saves you costs, on this trip (${usd2(dMoney)} more for ${mins(extra)} less, each way). We count an hour of your time as ${usd2(timeValue())}: the US DOT's ${usd2(VOT.usd)}${TIGHT[habits.tight].x !== 1 ? ` × ${TIGHT[habits.tight].x}, because you said "${TIGHT[habits.tight].say.toLowerCase()}"` : ""}. For scale, an hour at Chicago's minimum wage pays ${usd2(ANCHORS.wage)}.</small></p>
      ${why(perHour > timeValue() ? `Keeping and parking the car cost a lot, and the time it saves is short, so each saved minute is expensive.` : `Driving saves a lot of time here compared with what it costs, which is the car's best case.`)}
      ${strip({vals: others, mine: perHour, fmt: d3.format("$,.0f"), lo: "cheap time", hi: "expensive time", color: MODE.car.color})}
      <p class="note">Each tick: the same price per hour saved, for every other neighborhood you could drive to from ${esc(selArea.name)}.</p>${fine("Sources", `${esc(VOT.source)}. ${esc(ANCHORS.wageSource)}.`)}`
    : extra > 0 ? `<p class="big">Driving is faster and costs no more for this trip.</p><p>With the car already paid for and cheap parking, the CTA's case here rests on safety and on not driving.</p>`
    : dMoney > 0 ? `<p class="big">The CTA is faster and cheaper for this trip.</p>` : `<p class="big">The CTA is faster; the money is close.</p>`;
  return `${head}${layer1}
    <table class="cmp"><tbody>${rows.map(([k, c, t]) => `<tr><td>${k}</td><td>${c}</td><td>${t}</td></tr>`).join("")}</tbody></table>
    <p class="note">Safety chips compare each way of travelling with the rest of Chicago, not with each other: the numbers measure different things.</p>`;
}

// verdictCard(): the prototype's "myth meter". Is "you need a car" true for THIS trip, for THIS reader?
// Each of time, cost and safety votes for the car (+) or the CTA (−).
// The votes are averaged using the reader's "how much do you care" sliders (About you page) as weights.
//   time and cost are weighed in ONE unit, dollars (Roger, 2026-12-16). Before, time was "share of the drive"
//   and cost "share of the car's cost": on almost every trip the first was about +0.7 and the second about −0.85,
//   so they cancelled and 2 trips in 3 came out "it depends". Now:
//     time = the minutes the car saves × the US DOT value of travel time (VOT, $ an hour)
//     cost = the extra dollars the car costs per trip
//   The two share a weight of 2 (safety has 1), split by how many dollars each side has.
//   The reader's "money or time" slider scales the value of time (TIGHT), so it moves the answer step by step.
//   safety: THIS trip, from modeRisk(): each mode's percentile among Chicago (p, 0 to 1).
//           The CTA counts as its worse of L and bus; within 0.15 of the car counts as "close" (no vote).
//           The national NSC death ratio is shown as context only, not as the deciding input.
const clamp01 = (x) => Math.max(0, Math.min(1, x));
// level(p): a Chicago percentile in words, so the verdict shows no percentages (same cut-offs as band())
const level = (p) => p >= 0.67 ? "higher than most of Chicago" : p <= 0.33 ? "lower than most of Chicago" : "about typical for Chicago";
const levelShort = (p) => p >= 0.67 ? "high" : p <= 0.33 ? "low" : "typical";
// the verdict's cut-offs, named so the "How the verdict is scored" note and the code can't drift apart
const VERDICT_CUT = 0.1, SAFETY_TIE = 0.15;
// VOT: what an hour of travel time is worth, the US DOT figure for personal trips by car (used in its grant
// benefit-cost analyses). It's what lets the verdict set minutes against dollars.
const VOT = {usd: 21.80, source: "US DOT value of travel time savings, personal travel by car: $21.80 per person-hour (2024 dollars), as listed in Caltrans' 2026 comparison of federal and state values (dot.ca.gov)"};
function safetyVote() {
  const R = modeRisk(), cta = d3.max([R.l, R.bus].filter(Boolean), (r) => r.p), car = R.car ? R.car.p : null;
  if (cta == null || car == null) return {k: "safety", name: "Safety", dir: -1, s: 0, unknown: true, why: "not enough reports on this trip to compare, so safety is left out"};
  const d = car - cta;   // positive: the car sits higher (worse) in Chicago than the CTA does
  const why = `reports on your CTA ride are ${level(cta)}; serious crashes on your drive are ${level(car)}`;
  if (Math.abs(d) < SAFETY_TIE) return {k: "safety", name: "Safety", dir: -1, s: 0, close: true, why: `Close: ${why}`};
  return {k: "safety", name: "Safety", dir: d > 0 ? -1 : 1, s: clamp01(Math.abs(d) * 2), why};
}
// closeCall(votes): the "it depends" answer, said as what each side wins (Roger chose this over "Try a mix", 2026-12-11)
function closeCall(votes) {
  const names = (dir) => votes.filter((v) => v.dir === dir && v.s > 0).map((v) => v.name.toLowerCase());
  const list = (a) => a.length > 1 ? a.slice(0, -1).join(", ") + " and " + a[a.length - 1] : a[0];
  const car = names(1), cta = names(-1);
  if (car.length && cta.length) return `It's close: the car wins on ${list(car)}, the CTA on ${list(cta)}. Which matters more is your call.`;
  if (car.length || cta.length) return `It's close: ${car.length ? `the car wins on ${list(car)}` : `the CTA wins on ${list(cta)}`}, but not by enough to decide it for you.`;
  return "It's close: neither wins clearly on what you care about.";
}
function verdictCard() {
  const W = week();
  if (!W) return `<p class="big">Pick a start and a destination first.</p>`;
  const T = W.T, extra = T.transit - T.car, dMoney = W.perTrip - T.fare;
  const usd2 = d3.format("$.2f"), vot = timeValue();
  // time and cost in dollars: tv = what the minutes the car saves are worth to you, dm = what the car costs extra
  const tv = extra / 60 * vot, dm = dMoney;
  const tw = Math.abs(tv), cw = Math.abs(dm), pair = 2, SAFETY_W = 1;
  // c: each vote's pull on the verdict, in "weight points". Time and cost split their two weights by dollars.
  const votes = [
    {k: "time", name: "Time", dir: tv > 0 ? 1 : -1, c: tw + cw ? pair * tw / (tw + cw) : 0,
      why: extra > 0 ? `driving is ${mins(extra)} faster each way, worth ${usd2(tv)} at ${usd2(vot)} an hour` : `the CTA is ${mins(-extra)} faster`},
    {k: "cost", name: "Cost", dir: dm > 0 ? -1 : 1, c: tw + cw ? pair * cw / (tw + cw) : 0,
      why: `${usd2(W.perTrip)} a car trip vs ${usd2(T.fare)} by CTA: the ${dm > 0 ? "car" : "CTA"} costs ${usd2(Math.abs(dm))} more`},
    safetyVote()
  ];
  votes[2].c = votes[2].unknown ? 0 : SAFETY_W * votes[2].s;
  votes.forEach((v) => { v.s = v.c; });   // closeCall() reads s > 0 as "wins on this"
  // a vote we can't judge (no safety data here) is left out of the average, instead of counting as a tie
  const wsum = pair + (votes[2].unknown ? 0 : SAFETY_W);
  // score: −1 = the CTA wins on everything you care about, +1 = the car does
  let score = wsum ? d3.sum(votes, (v) => v.dir * v.c) / wsum : 0;
  // access gate: if the nearest CTA stop is over a 15-minute walk from either end, the CTA barely serves
  // this trip. Then the verdict may never say "skip the car", however cheap the fare is.
  const A = T.access, far = A ? [A.start.far && ["your start", A.start], A.dest.far && ["your destination", A.dest]].filter(Boolean) : [];
  if (far.length) score = Math.max(score, 0);
  const farText = far.map(([w, a]) => `the nearest CTA stop to ${w} is ${mins(a.walk)} on foot (${esc(a.name)})`).join(", and ");
  const head = far.length ? `The CTA barely reaches this trip: ${farText}. The fare is cheap, but a cheap fare doesn't help if you can't get to a stop.`
    : score < -VERDICT_CUT ? "Skip the car. For this trip, the CTA wins."
    : score > VERDICT_CUT ? "For this trip, a car makes sense." : closeCall(votes);
  const myth = score < -VERDICT_CUT ? "busted" : score > VERDICT_CUT ? "holds up" : "depends";
  lastMyth = myth;   // the Other ways page speaks up when the answer is "depends"
  // the cover asks "Do you need a car?"; the verdict answers, and the data decides whether "need" gets struck out
  // (screen readers don't announce strike-through, so they get "don't need" in words instead)
  const claim = myth === "busted" ? `You <s aria-hidden="true">need</s><span class="sr">don't need</span> a car for this trip.` : myth === "holds up" ? "You need a car for this trip." : "You <em>might</em> need a car for this trip.";
  const row = (v) => `<div class="vrow"><span>${v.name}</span>
      <span class="vbar"><i style="${v.dir > 0 ? "left:50%" : `right:50%`};width:${(wsum ? v.c / wsum * 50 : 0).toFixed(1)}%;background:${v.dir > 0 ? MODE.car.color : MODE.l.color}"></i></span>
      <span class="small">${v.s === 0 ? "" : v.dir > 0 ? "Car: " : "CTA: "}${esc(v.why)}.</span></div>`;   // the "money or time" slider sits right beside these rows
  return `<div class="vtop"><div><p class="big claim">${claim}</p><p class="lead">${head}</p>
      ${myth === "depends" ? `<p><button type="button" class="btn ghost otherlink" data-go="next">Can't decide? Try a bike or a rideshare →</button></p>` : ""}
      <p class="note">${tripName()}, ${W.n} one-way trips a week.</p></div>
    <div class="meterbox" role="img" aria-label="The claim 'you need a car' for this trip: ${myth}">
      <b>"You need a car" for this trip is…</b>
      <div class="meter"><span class="needle" style="left:${((score + 1) / 2 * 100).toFixed(1)}%"></span></div>
      <div class="ends"><span>Busted</span><span>Depends</span><span>Holds up</span></div></div></div>
    ${keyNumbers(W)}
    ${fine("How the verdict is scored", `<ul>
      <li><b>Each of time, cost and safety votes</b> for the car or the CTA.</li>
      <li><b>Time and cost are weighed in dollars.</b> The minutes the car saves are priced at the US DOT's value of travel time, ${usd2(VOT.usd)} an hour. Your "money or time" answer scales that: × 0.5, 0.75, 1, 1.5 or 2 from "every dollar counts" to "every minute counts", so here an hour is ${usd2(vot)} and ${mins(Math.abs(extra))} is worth ${usd2(Math.abs(tv))}. That is set against what the car costs extra per trip (${usd2(Math.abs(dm))}). Together time and cost count twice as much as safety, split by which side has more dollars.</li>
      <li><b>Safety:</b> how far apart your CTA ride (the worse of L and bus) and your drive sit among Chicago's trips. If they're within ${Math.round(SAFETY_TIE * 100)} places in 100 of each other, it's a tie and safety doesn't vote.</li>
      <li><b>Safety always counts</b>, a third of the verdict, because not caring about safety isn't a real choice. If there isn't enough data to judge safety, it is left out rather than counted as a tie. Each bar below is its share of the verdict: the needle sits at the car's bars minus the CTA's.</li>
      <li><b>Getting to the CTA:</b> trip times are measured from each neighborhood's centre, so the extra walk from the exact spots you picked to the nearest stop is added to the CTA time. If the nearest stop is more than ${Math.round(ACCESS_FAR / WALK_M_PER_MIN)} minutes' walk from either end, the verdict can't say "skip the car", because the CTA barely serves that trip.</li>
      <li><b>The answer:</b> below −${VERDICT_CUT} the CTA wins, above +${VERDICT_CUT} the car does, in between it depends.</li>
      <li><b>Source for the value of time:</b> ${esc(VOT.source)}.</li>
      <li><b>For scale, nationally:</b> per mile travelled, car crash deaths are over 20× those on trains and 70× those on buses (NSC). The safety vote uses this trip's Chicago data instead.</li>
      <li><b>Why the national death rates don't vote:</b> they are US averages per passenger mile, not this trip. Counted in, they would make safety vote for the CTA on every trip in the city.</li></ul>`)}
    <div class="votes"><div class="vrow vhead"><span></span><span class="vaxis"><span>← CTA</span><span>Car →</span></span><span></span></div>${votes.map(row).join("")}</div>`;
}

let lastMyth = null;   // the verdict's answer ("busted", "depends", "holds up"); js/beyond.js reads it through storyAPI

// updateVerdict(): put the new verdict on the page, and animate the change with D3 transitions.
//   Before the new HTML goes in, we note where each vote bar and the needle were. Then each new bar starts
//   from its old place and slides to the new one (d3.transition). If a bar switches sides (from "Car" to
//   "CTA"), it first slides back to the middle and fades out, then slides out on the other side and fades in.
function updateVerdict() {
  const host = document.getElementById("card-verdict");
  const was = [...host.querySelectorAll(".vbar i")].map((i) => ({left: i.style.left, right: i.style.right, width: i.style.width, bg: i.style.background}));
  const needleWas = host.querySelector(".needle")?.style.left;
  const claimWas = host.querySelector(".claim")?.textContent;
  host.innerHTML = verdictCard();
  // the answer, repeated next to the sliders so you see it change without scrolling up
  const out = document.getElementById("vcare-out"), box = host.querySelector(".meterbox");
  const myth = box ? box.getAttribute("aria-label").split(": ").pop() : null;
  const said = {busted: "Busted: you don't need a car for this trip.", depends: "It depends: you might need a car.", "holds up": "Holds up: you need a car for this trip."}[myth] || "";
  if (out && out.dataset.said !== said) {
    out.dataset.said = said;
    out.innerHTML = said ? `Your verdict now: <b>${said}</b>` : "";
    d3.select(out).style("opacity", 0).transition().duration(matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 450).style("opacity", 1);
  }
  if (!was.length) return;                                   // first draw: nothing to animate from
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const t = (ms) => still ? 0 : ms;
  d3.select(host).selectAll(".vbar i").each(function (_, k) {
    const o = was[k]; if (!o) return;
    const to = {left: this.style.left, right: this.style.right, width: this.style.width, bg: this.style.background};
    const bar = d3.select(this);
    if (!!o.left === !!to.left) {
      // same side: just slide the end of the bar
      bar.style("width", o.width).transition().duration(t(500)).ease(d3.easeCubicOut).style("width", to.width);
    } else {
      // other side: back to the middle and fade out, then out the other way and fade in
      bar.style("left", o.left || null).style("right", o.right || null).style("background", o.bg).style("width", o.width)
        .transition().duration(t(280)).ease(d3.easeCubicIn).style("width", "0%").style("opacity", 0)
        .transition().duration(0).style("left", to.left || null).style("right", to.right || null).style("background", to.bg)
        .transition().duration(t(420)).ease(d3.easeCubicOut).style("width", to.width).style("opacity", 1);
    }
  });
  // the myth-meter needle slides from its old spot to the new one
  const needle = host.querySelector(".needle");
  if (needle && needleWas) {
    const goal = needle.style.left;
    d3.select(needle).style("transition", "none").style("left", needleWas)
      .transition().duration(t(600)).ease(d3.easeCubicInOut).style("left", goal);
  }
  // if the answer itself changed, the headline fades in
  const claim = host.querySelector(".claim");
  if (claim && claimWas !== claim.textContent) {
    d3.select(claim).style("opacity", 0).transition().duration(t(450)).style("opacity", 1);
    d3.select(host).select(".lead").style("opacity", 0).transition().delay(t(120)).duration(t(450)).style("opacity", 1);
  }
}

// keyNumbers(W): the one number from each earlier page, side by side, so the verdict shows what it rests on
function keyNumbers(W) {
  const T = W.T, extra = T.transit - T.car, R = modeRisk(), g = ghostArea(selArea);
  const month = (perWeek) => usd(perWeek * 52 / 12);
  const P = meta.prices || {}, ctaMonth = Math.min(W.cta * 52 / 12, P.pass_30day_full || Infinity);
  const tile = (label, big, small) => `<div class="tile"><span class="small muted">${label}</span><b class="tnum">${big}</b><span class="small">${small}</span></div>`;
  return `<div class="tiles">
    ${tile("Time, each way", Math.abs(extra) < 3 ? "About even" : `${mins(Math.abs(extra))} ${extra > 0 ? "faster by car" : "faster by CTA"}`, `CTA ${mins(T.transit)} · car ${mins(T.car)}`)}
    ${tile("Money, a month", `${month(W.car)} vs ${usd(ctaMonth)}`, `car (keeping, running, parking; not buying) vs CTA, ${W.n} trips a week`)}
    ${(() => {
      // the Safety page's words, short: all the same -> one phrase, otherwise one word per mode
      const ks = ["l", "bus", "car"].filter((k) => R[k]), word = (p) => p >= 0.67 ? "less safe" : p <= 0.33 ? "safer" : "average";
      const words = ks.map((k) => word(R[k].p)), same = words.length && words.every((w) => w === words[0]);
      const big = !ks.length ? "Can't judge" : same ? (words[0] === "average" ? "All about average" : `All ${words[0]} than most`)
        : ks.map((k, i) => `${MODE[k].name.split(" ")[0]} ${words[i]}`).join(" · ");
      return tile("Safety on your trip", big, "each way against the rest of Chicago (Safety page)");
    })()}
    ${g ? tile("Buses that never came", `${per100(g.ghost_pct)} in 100`, `at ${esc(selArea.name)} in 2024 (Chicago: ${per100(ghost.city_ghost_pct)})`) : ""}
  </div>`;
}

/* ---------- ghost buses: scheduled bus trips that never showed up (2024 snapshot) ---------- */
// data/ghost_buses.json comes from pipeline/build_ghost_buses.py (Chi Hack Night "Ghost Buses" data).
// It is loaded on its own (see the end of this file), so if it is missing the rest of the site still works.
let ghost = null;
// data/legs.json (pipeline/build_legs.py): the CTA route r5py found between two neighborhoods at 8:00 am,
// as legs [mode, line, minutes]. Loaded on its own; if it's missing, the route strip just doesn't show.
let legs = null;
const per100 = (x) => Math.round(x * 100);          // 0.116 -> 12 ("12 of every 100 buses")
const routeTag = (r) => `#${esc(r)} ${esc(ghost.routes[r].name)} (${per100(ghost.routes[r].ghost_pct)} of 100)`;
const GHOST_NOTE = "Chi Hack Night \"Ghost Buses\": CTA Bus Tracker vs the published schedule, Dec 2023 – Sep 2024 (the project stopped in Sep 2024, so this is a 2024 snapshot). A neighborhood counts every bus route that passes through it.";

// ghostArea(a): the ghost-bus record for one neighbourhood, or null
const ghostArea = (a) => ghost && a ? ghost.areas[a.id] || null : null;
// ghostBand(g): compare an area with the city, using the same lo/mid/hi chips as the other cards
function ghostBand(g) {
  const c = ghost.city_ghost_pct;
  return g.ghost_pct <= c * 0.8 ? chip("lo", "More reliable than the city")
    : g.ghost_pct >= c * 1.25 ? chip("hi", "Less reliable than the city") : chip("mid", "About the city average");
}
// directRoutes(): bus routes that run through both the start and the destination (a one-seat bus ride)
function directRoutes() {
  const f = ghostArea(selArea), t = ghostArea(destArea);
  if (!f || !t) return [];
  const there = new Set(t.routes);
  return f.routes.filter((r) => there.has(r)).sort((x, y) => ghost.routes[y].sched_per_day - ghost.routes[x].sched_per_day);
}

// ghostNote(): the short paragraph under the Time card
function ghostNote() {
  const f = ghostArea(selArea), t = ghostArea(destArea);
  if (!f || !t) return "";
  const direct = directRoutes().slice(0, 3);
  // each square is one scheduled bus in 2024; the empty ones never came
  const block = (a, g) => `<div class="gw">${waffle(per100(g.ghost_pct), "scheduled buses never came")}<p><b>${per100(g.ghost_pct)} in 100</b> never came<br><span>${esc(a.name)}</span></p></div>`;
  return `<div class="ghost"><p class="plabel">If you take the bus: scheduled buses that never came, 2024</p>
    <div class="gws">${block(selArea, f)}${block(destArea, t)}<div class="gw city"><p><b>${per100(ghost.city_ghost_pct)} in 100</b><br><span>Chicago average</span></p></div></div>
    <p class="note">Each square is one scheduled bus; an empty square never showed up. ${direct.length ? `Direct buses: ${direct.map(routeTag).join(", ")}.` : "No single bus route runs through both."}</p></div>`;
}

// ghostRow(): one row for the trade-off table. The car has no "ghost" problem, so only the CTA side gets a number.
function ghostRow() {
  const f = ghostArea(selArea), t = ghostArea(destArea);
  if (!f || !t) return null;
  const worse = f.ghost_pct >= t.ghost_pct ? f : t;
  return ["Reliability", ghostBand(worse),
    `Buses that never came (2024): ${per100(f.ghost_pct)} of 100 at your start, ${per100(t.ghost_pct)} at your destination (city ${per100(ghost.city_ghost_pct)}). A car leaves when you do.`];
}

// ghostCard(a): the explore-map card for the "Ghost buses" layer
function ghostCard(a) {
  const g = ghostArea(a);
  if (!g) return `<h3>Ghost buses</h3><p class="muted">${ghost ? "Tap a neighborhood." : "Ghost-bus data isn't in this version."}</p>`;
  return `<h3>Ghost buses · ${esc(a.name)}</h3>${ghostBand(g)}
    <p class="big tnum">${per100(g.ghost_pct)} <small>of every 100 scheduled buses never showed up (Chicago: ${per100(ghost.city_ghost_pct)})</small></p>
    <p>${g.n_routes} bus route${g.n_routes === 1 ? "" : "s"} pass through ${esc(a.name)}.${g.worst.length ? ` Least reliable: ${g.worst.map(routeTag).join(", ")}.` : ""}</p>
    ${fine("Where this number comes from", `${esc(GHOST_NOTE)} Busier routes count more, because the share is taken over all their trips.`)}`;
}

// the caption under the story map (only the trip page has a map)
const MAPTEXT = {
  pick: "Tap the map to drop your start, then your destination. Blue lines: bus routes you can walk to."
};

// exCard(): the explore map's card follows the layer being shown
function exCard() {
  const el = document.getElementById("excard");
  if (!exPick) { el.innerHTML = `<p class="muted">Tap a station or neighborhood on the map to read about it.</p>`; exLive(); return; }
  const {s: st, a} = exPick;
  // what the card shows follows the layer: crashes for the driving layer, ghost buses, trip numbers from
  // your start for cost / time, otherwise CTA safety for that station and neighborhood
  el.innerHTML = exMode === "ghost" ? ghostCard(a)
    : exMode === "drive" ? carSafetyCard(a)
    : ["cost", "time"].includes(exMode) ? exTripTo(a)
    : ctaSafetyCard(st, a);
  exLive();
}
// exTripTo(a): from your start to the tapped neighborhood, without changing your trip
function exTripTo(a) {
  if (!a) return "";
  if (!selArea) return `<h3>${esc(a.name)}</h3><p class="muted">Pick a From on the left to see trips from there.</p>`;
  if (a === selArea) return `<h3>${esc(a.name)}</h3><p class="muted">That's where you start.</p>`;
  const T = tripFor(selArea, a), W = week(T);
  if (!T || !W) return `<h3>${esc(a.name)}</h3><p class="muted">No trip data for this pair.</p>`;
  return `<h3>From ${esc(selArea.name)} to ${esc(a.name)}</h3>
    ${statBars([{label: "CTA", sub: "door to door", color: MODE.l.color, parts: [{v: T.transit, cls: "cta"}]},
      {label: "Car", sub: "driving + parking", color: MODE.car.color, parts: [{v: T.drive, cls: "car"}, {v: T.car - T.drive, cls: "car2"}]}], (v) => `${Math.round(v)} min`, "minutes, one way")}
    <p class="say">One car trip: <b>${usd(W.perTrip)}</b> (keeping, running, parking). One CTA fare: <b>${d3.format("$.2f")(T.fare)}</b>.</p>`;
}
// exLive(): your trip's numbers, under the pickers on the Explore page; they change as you change the trip
function exLive() {
  const el = document.getElementById("exlive"); if (!el) return;
  const W = week();
  if (!W) { el.innerHTML = `<p class="muted">Pick a From and a To to see your trip's numbers here.</p>`; return; }
  const T = W.T, R = modeRisk();
  const word = (p) => p >= 0.67 ? "less safe" : p <= 0.33 ? "safer" : "average";
  const row = (name, cta, car, cls = "") => `<div class="lrow ${cls}"><span>${name}</span><b style="--c:${MODE.l.color}">${cta}</b><b style="--c:${MODE.car.color}">${car}</b></div>`;
  el.innerHTML = `<p class="plabel">Your trip, live</p>
    <div class="live"><div class="lrow head"><span></span><span>CTA</span><span>Car</span></div>
    ${row("Time, each way", mins(T.transit), mins(T.car))}
    ${row("Money, a week", usd(W.cta), usd(W.car))}
    ${row("Safety", [R.l && "L " + word(R.l.p), R.bus && "Bus " + word(R.bus.p)].filter(Boolean).join(", ") || "can't judge", R.car ? word(R.car.p) : "can't judge", "words")}</div>`;
}

// render(): redraw everything that depends on the user's pick
function render() {
  document.getElementById("card-cost").innerHTML = costCard();
  document.getElementById("card-time").innerHTML = timeCard();
  // the trip page: the CTA route under From / To, once both are set
  const rs = startPt && destPt ? routeStrip() : "";
  document.getElementById("triproute").innerHTML = rs ? `<p class="plabel">Your CTA trip: ${mins(trip().transit)} door to door</p>${rs}` : "";
  document.getElementById("card-tradeoff").innerHTML = tradeoffCard();
  updateVerdict();
  if (window.renderBeyond) renderBeyond();   // js/beyond.js: the "Other ways" page
  document.getElementById("card-safety-sum").innerHTML = safetyCard();
  document.getElementById("card-safety").innerHTML = ctaSafetyCard(selected, selArea);
  document.getElementById("card-safety-car").innerHTML = carSafetyCard(selArea);
  document.getElementById("maplabel").textContent = MAPTEXT[storyMode];
  exCard();
  drawMap(storyEl, storyMode);
  drawMap(exEl, exMode);
}

/* ---------- picking ---------- */
// choose(d): the user picked station d; its neighbourhood comes along with it
function choose(d) {
  if (areaAt(d.lonlat)) return setStart(d.lonlat, d.name, d);
  // a station outside the city limits (e.g. Evanston): show its card, but no trip
  selected = d; selArea = null; startPt = null; pickMsg(); render();
}
// chooseArea(a): the user picked a neighbourhood (no station)
// (the trip starts at the neighbourhood's population centre; the nearest station within a walk comes along)
function chooseArea(a) {
  const c = areaCentre(a);
  if (c) setStart(c, a.name);
}
// chooseDest(a): the user picked where the trip goes
function chooseDest(a) {
  const c = areaCentre(a);
  if (c) setDest(c, a.name);
}
function pickMsg() {
  if (!startPt) return msg(selected ? `${selected.name} is outside Chicago's community areas, so there's no trip to compare.` : "");
  const st = selected ? `Nearest L: ${selected.name}, ${Math.round(metres(startPt.lonlat, selected.lonlat) / 80)} min walk.` : "No L station within a 15-minute walk.";
  const bus = nearStop ? ` Nearest bus stop: ${nearStop.name}, ${Math.round(nearStop.m / 80)} min walk (${nearStop.routes.map((r) => "#" + r).join(", ") || "route unknown"}).`
    : nearBus.length ? ` Buses within ${BUS_WALK} m: ${nearBus.slice(0, 4).map((r) => "#" + r.id).join(", ")}.` : busRoutes ? " No bus route within a 6-minute walk." : "";
  const ada = selected && !selected.ada ? ` ${selected.name} has no step-free (ADA) access.` : "";
  msg(`From ${startPt.label} (${selArea.name}). ${st}${bus}${ada} ` + (!destPt ? "Now pick where you're going."
    : destArea === selArea ? `To ${destPt.label}: that's in ${destArea.name} too. Trip times run between neighborhoods, so pick a To in another one.`
    : `To ${destPt.label} (${destArea.name}). Press Next.`));
}

/* ---------- setup ---------- */
const storyEl = document.getElementById("storymap"), exEl = document.getElementById("exmap");

// storyAPI: what js/beyond.js (the Other ways page) reads from this file. Getters, so it always sees the current trip.
window.storyAPI = {week, modeRisk, odGet, metres, mins, levelShort, pctRank, fine, esc, fmt, tripName, MODE,
  get habits() { return habits; }, get TIGHT() { return TIGHT; }, get meta() { return meta; }, get startPt() { return startPt; }, get destPt() { return destPt; },
  get selArea() { return selArea; }, get destArea() { return destArea; }, get lastMyth() { return lastMyth; },
  // for js/aerial.js (the "A new idea" map)
  get areas() { return areas; }, get areaGeo() { return areaGeo; }, get lineGeo() { return lineGeo; }, get od() { return od; }, LINE_COLOR};

// tripAPI: the few things js/picker.js and js/pages.js need from this file
window.tripAPI = {
  ready: () => !!(startPt && destPt && selArea && destArea && selArea !== destArea),   // pages.js blocks Next until true
  // notReady(): what to tell the reader when Next is blocked
  notReady: () => !startPt || !destPt ? "Choose both a From and a To first, then press Next."
    : `Both points are in ${selArea.name}. Trip times run between neighborhoods, so pick a To in another neighborhood.`,
  setStart: (lonlat, text, station) => setStart(lonlat, text, station),
  setDest: (lonlat, text) => setDest(lonlat, text),
  stations: () => stations,
  busStops: () => busStops,       // [[id, name, lon, lat, [routes]], ...] or null while loading
  busRoutes: () => busRoutes
};

// setStoryMode(mode): js/pages.js calls this when a page with a map opens (only the trip page: "pick")
window.setStoryMode = (mode) => {
  storyMode = mode;
  document.getElementById("maplabel").textContent = MAPTEXT[mode] || "";
  drawMap(storyEl, storyMode);   // does nothing until the data has loaded
};

// od.json is optional: if it is missing the rest of the site still works and the Time card says so
Promise.all([...["stations.json", "areas.json", "meta.json", "areas_geo.json", "lines_geo.json"].map((f) => d3.json("data/" + f)),
             d3.json("data/od.json").catch(() => null)])
.then(([s, a, m, ag, lg, o]) => {
  stations = s; areas = a; meta = m; areaGeo = ag; lineGeo = lg; od = o;
  if (od) od.ids.forEach((id, i) => odIx.set(+id, i));
  stations.forEach((d) => { stationById.set(d.id, d); byLabel.set(label(d).toLowerCase(), d); });
  areas.forEach((d) => { if (d.name) { areaById.set(d.id, d); byLabel.set(areaLabel(d).toLowerCase(), d); } });

  // the search box suggests every station and every neighbourhood
  const options = [...stations.map(label), ...areas.filter((d) => d.name).map(areaLabel)].sort((x, y) => x.localeCompare(y));
  document.getElementById("stationlist").innerHTML = options.map((o) => `<option value="${esc(o)}"></option>`).join("");
  document.getElementById("arealist").innerHTML = areas.filter((d) => d.name).map((d) => d.name).sort()
    .map((n) => `<option value="${esc(n)}"></option>`).join("");
  document.getElementById("methodtext").innerHTML =
    `<p>${esc(m.source)}, ${esc(m.window)}.</p><p>${esc(m.station_method)}</p><p>${esc(m.area_method)}</p><p>${esc(m.driving_method)}</p>` +
    `<ul>${m.caveats.map((c) => `<li>${esc(c)}</li>`).join("")}</ul>`;
  document.querySelectorAll(".toggle button").forEach((b) => b.addEventListener("click", () => {
    exMode = b.dataset.m;
    document.querySelectorAll(".toggle button").forEach((x) => x.setAttribute("aria-pressed", x === b));
    drawMap(exEl, exMode);
    exCard();
  }));

  // the assumption controls: trips a week, hours parked, already own a car -> update habits, redraw
  const habit = (id, key, read) => document.getElementById(id).addEventListener("input", (e) => {
    const v = read(e.target);
    if (key) habits[key] = v;
    const out = document.getElementById(id + "-v"); if (out) out.textContent = key === "tight" ? TIGHT[v].say : v;
    render();
  });
  habit("h-trips", "trips", (el) => Math.max(1, Math.min(28, Math.round(+el.value) || 1)));
  // "money or time": one 1-5 slider, on the About you page (c-) and the Verdict page (v-); moving either one
  // updates habits.tight, moves its twin to the same value, and redraws. The words, not the number, are shown.
  ["c-", "v-"].forEach((pre) => {
    const twin = (pre === "c-" ? "v-" : "c-") + "tight";
    habit(pre + "tight", "tight", (el) => {
      const v = Math.max(1, Math.min(5, Math.round(+el.value) || 3));
      document.getElementById(twin).value = v;
      [pre + "tight-v", twin + "-v"].forEach((id) => { document.getElementById(id).textContent = TIGHT[v].say; });
      return v;
    });
  });

  // address boxes: Enter or the Find button searches; the tap switch chooses what the next map tap sets
  [["addr-from", "start"], ["addr-to", "dest"]].forEach(([id, which]) => {
    document.getElementById(id + "-form").addEventListener("submit", (e) => { e.preventDefault(); findAddress(id, which); });
  });
  document.getElementById("trip-reset").addEventListener("click", resetTrip);
  // restore the last trip: exact points (new) or the older station / area picks
  const parse = (k) => { try { return JSON.parse(recall(k) || "null"); } catch (e) { return null; } };
  const s0 = parse("cta-start"), e0 = parse("cta-end");
  const old = recall("cta-pick") || "", oldDest = areaById.get(+recall("cta-dest"));
  if (s0 && s0.lonlat) setStart(s0.lonlat, s0.label, stationById.get(s0.station));
  else if (old[0] === "s" && stationById.get(+old.slice(1))) choose(stationById.get(+old.slice(1)));
  else if (old[0] === "a" && areaById.get(+old.slice(1))) chooseArea(areaById.get(+old.slice(1)));
  if (e0 && e0.lonlat) setDest(e0.lonlat, e0.label); else if (oldDest) chooseDest(oldDest);
  render();

  // Redraw both maps whenever their box changes size (window resize, phone rotation,
  // or the story map being moved onto a page by pages.js and going from 0 to visible)
  const ro = new ResizeObserver(() => { drawMap(storyEl, storyMode); drawMap(exEl, exMode); });
  ro.observe(storyEl); ro.observe(exEl);
}).catch((err) => {
  document.getElementById("maplabel").textContent = "Could not load data: " + err.message + ". Open the site through a web server, not as a file.";
});

// Bus route lines and "along the way" safety also load on their own, for the same reason
d3.json("data/bus_routes.json").then((b) => { busRoutes = b; if (startPt) { nearBus = busNear(startPt.lonlat); pickMsg(); } if (areas.length) render(); })
  .catch((err) => console.warn("Bus routes not loaded:", err));
d3.json("data/bus_stops.json").then((b) => { busStops = b; if (startPt) { nearStop = nearestStop(startPt.lonlat); pickMsg(); } if (destPt) destStop = nearestStop(destPt.lonlat); if (areas.length) render(); })
  .catch((err) => console.warn("Bus stops not loaded:", err));
d3.json("data/along.json").then((a) => { along = a; if (areas.length) render(); }).catch(() => {});   // not built yet is fine

// Ghost-bus data loads on its own: optional, and it arrives a moment after the main data
d3.json("data/legs.json").then((l) => { legs = l; if (areas.length) render(); }).catch(() => {});   // optional
d3.json("data/ghost_buses.json").then((g) => { ghost = g; if (areas.length) render(); })
  .catch((err) => console.warn("Ghost-bus data not loaded:", err));
}
