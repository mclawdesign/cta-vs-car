// main.js: everything the page does, in five parts
//   1. load the precomputed data (pipeline/build_cards.py + pipeline/simplify_basemap.sh)
//   2. drawMap(): draw community areas, L lines and stations with D3 (same function for the story map and the explore map)
//   3. cards: turn ONE station record and ONE area record into card HTML
//   4. choose(): what happens when the user picks a station or a neighbourhood
//   5. Scrollama: when a .step scrolls into view, change storyMode and redraw the map for that card
// The whole file is wrapped in { } so its variables don't leak into the page.
{
// CTA line colours, brightened a little so they read on black. Stations use names, the line map uses legend codes.
const LINE_COLOR = {Red:"#e0263f", Blue:"#1fb0e8", Brown:"#a8754f", Green:"#1fbf5a", Orange:"#ff6a3d", Pink:"#f08fb6", Purple:"#8e6fd6", Yellow:"#f9e300"};
const LEGEND_COLOR = {RD:"#e0263f", BL:"#1fb0e8", BR:"#a8754f", GR:"#1fbf5a", OR:"#ff6a3d", PK:"#f08fb6", PR:"#8e6fd6", YL:"#f9e300", ML:"#bdbdbd"};
// esc(): make text from the data safe to put inside HTML (a name can't break the page)
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const pct = (x) => x == null ? "–" : Math.round(x * 100) + "%";
const fmt = d3.format(",");
const label = (s) => `${s.name} (${s.lines.join(", ") || "L"})`;
const areaLabel = (a) => `${a.name} (neighborhood)`;
const PERSON = new Set(["BATTERY","ASSAULT","ROBBERY","CRIMINAL SEXUAL ASSAULT","SEX OFFENSE","HOMICIDE","KIDNAPPING","HUMAN TRAFFICKING","INTIMIDATION","STALKING"]);

// App state: the data, what the user picked, and which card/layer each map is showing
let stations = [], areas = [], meta = {}, areaGeo = null, lineGeo = null;
const stationById = new Map(), areaById = new Map(), byLabel = new Map();
let selected = null;      // the chosen station record, or null if the user picked a neighbourhood
let selArea = null;       // the chosen community-area record (from the station, or picked directly)
let storyMode = "pick", exMode = "rate";

function store(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
function recall(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }

/* ---------- map ---------- */
// drawMap(el, mode): el = the <div> to draw in, mode = which card or layer is on screen
//   "pick"                    areas outlined, lines and stations in line colours
//   "safety"/"rate"           areas shaded by bus rate, stations sized by incidents per 100k entries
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

  const sized = ["safety", "rate", "incidents"].includes(mode);
  const shaded = ["safety", "rate", "bus", "drive", "cost"].includes(mode);
  const dim = ["time", "tradeoff"].includes(mode);
  const val = mode === "incidents" ? (d) => d.safety.incidents : (d) => d.safety.per_100k_entries ?? 0;
  const r = d3.scaleSqrt().domain([0, d3.max(stations.filter((d) => d.safety.confidence !== "low"), val)]).range([1.5, W < 520 ? 11 : 16]);
  // which area number to shade: driving mode -> severe crashes per 100M miles, otherwise bus rate
  // unranked areas (too few incidents) return null and stay unfilled
  const areaVal = mode === "cost" ? (a) => a && a.cost ? a.cost.transport_yr : null
    : mode === "drive"
    ? (a) => a && a.driving.city_percentile != null ? a.driving.per_100m_vmt : null
    : (a) => a && a.safety.bus_city_percentile != null ? a.safety.bus_per_1k_transit_commuters_yr : null;
  // sequential colour: dark (low) to coral (high), capped at the 95th percentile so one outlier can't wash out the rest
  // cost starts its scale at the cheapest area, since no neighbourhood spends $0
  const lo = mode === "cost" ? d3.min(areas, areaVal) : 0;
  const shade = d3.scaleSequential([lo, d3.quantile(areas.map(areaVal).filter((v) => v != null), 0.95)],
    d3.interpolateRgb("#1a1a1a", "#ff7f7f")).clamp(true);

  const svg = d3.select(el).selectAll("svg").data([0]).join("svg");
  svg.attr("viewBox", `0 0 ${W} ${H}`).attr("role", "img").attr("aria-label", "Map of Chicago community areas and L stations");
  // one <g> per layer, created once, drawn bottom to top
  const layer = (name) => svg.selectAll(`g.${name}`).data([0]).join("g").attr("class", name);
  const gA = layer("areas"), gL = layer("lines"), gS = layer("stns"), gT = layer("labels");

  // D3 data join: one element per feature. .join() adds missing ones, updates existing ones, removes extras,
  // so calling drawMap again (new mode, new selection, window resize) just updates the same elements.
  gA.selectAll("path").data(areaGeo.features, (f) => f.properties.id).join("path")
    .attr("d", path)
    .attr("fill", (f) => { const v = shaded ? areaVal(areaById.get(f.properties.id)) : null; return v == null ? "#0b0b0b" : shade(v); })
    .attr("stroke", (f) => selArea && f.properties.id === selArea.id ? "#fff" : "#333")
    .attr("stroke-width", (f) => selArea && f.properties.id === selArea.id ? 2 : .6)
    .attr("class", "area")
    .on("click", (ev, f) => { const a = areaById.get(f.properties.id); if (a) chooseArea(a); })
    .selectAll("title").data((f) => [f]).join("title").text((f) => areaById.get(f.properties.id)?.name || "");
  gA.selectAll("path").filter((f) => selArea && f.properties.id === selArea.id).raise();

  gL.selectAll("path").data(lineGeo.features).join("path")
    .attr("d", path).attr("fill", "none").attr("pointer-events", "none")
    .attr("stroke", (f) => LEGEND_COLOR[f.properties.legend] || "#888")
    .attr("stroke-width", W < 520 ? 1.5 : 2.2)
    .attr("stroke-opacity", sized || shaded || dim ? .25 : .85);

  const data = stations.slice().sort((a, b) => sized ? val(b) - val(a) : 0);
  gS.selectAll("circle").data(data, (d) => d.id).join("circle")
    .attr("class", "stn")
    .attr("cx", (d) => proj(d.lonlat)[0]).attr("cy", (d) => proj(d.lonlat)[1])
    // unranked stations (<10 incidents) stay small grey dots so a noisy rate can't look big
    .attr("r", (d) => sized ? (d.safety.confidence === "low" ? 2.2 : r(val(d))) : (d === selected ? 7 : shaded ? 1.8 : 3))
    .attr("fill", (d) => sized ? (d.safety.confidence === "low" ? "#3a3a3a" : "#ffb3b3") : (LINE_COLOR[d.lines[0]] || "#888"))
    .attr("fill-opacity", (d) => d === selected ? 1 : dim ? .25 : sized ? .6 : .9)
    .attr("stroke", (d) => d === selected ? "#fff" : "#000")
    .attr("stroke-width", (d) => d === selected ? 2.5 : .5)
    .on("click", (ev, d) => { ev.stopPropagation(); choose(d); })
    .selectAll("title").data((d) => [d]).join("title").text((d) => label(d));
  gS.selectAll("circle").filter((d) => d === selected).raise();

  // one text label: the chosen station, or the chosen area's name at its centroid
  const tag = selected ? {xy: proj(selected.lonlat), text: selected.name}
    : selArea ? {xy: path.centroid(areaGeo.features.find((f) => f.properties.id === selArea.id)), text: selArea.name} : null;
  gT.selectAll("text").data(tag ? [tag] : []).join("text")
    .each(function (t) {
      const left = t.xy[0] > W * .6;
      d3.select(this).attr("x", t.xy[0] + (left ? -12 : 12)).attr("y", t.xy[1] + 4)
        .attr("text-anchor", left ? "end" : "start").attr("font-weight", 600).text(t.text);
    });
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

// The L station half of the safety card
function stationPart(s) {
  const f = s.safety;
  const head = `<h3>On the L · ${esc(label(s))}</h3>`;
  if (f.confidence === "low") {
    return `${head}<p class="big tnum">${fmt(f.incidents)} <small>reported incidents on the platform or in the station, ${meta.window_label}</small></p>
      <p>That is too few to compare with other stations, so this station is not ranked.</p>`;
  }
  // per_100k_entries -> "1 incident for every N entries", easier to picture than a rate
  const oneIn = d3.format(",.2r")(1e5 / f.per_100k_entries);
  return `${head}<p class="big tnum">${f.per_100k_entries} <small>reported incidents per 100,000 entries (city median ${meta.city_station_median})</small></p>
    <p>About <b>1 reported incident for every ${oneIn} entries</b>: ${fmt(f.rate_incidents)} incidents over ${fmt(f.entries)} entries, ${meta.rate_window_label}.
      Per rider, higher than ${pct(f.city_percentile)} of the ${meta.ranked_stations} ranked stations.
      <b>${pct(f.person_share)}</b> were against a person (coral bars); <b>${pct(f.night_share)}</b> happened between 8 pm and 6 am.</p>
    ${bars(f.top_types)}
    ${meta.station_rate_note ? `<p class="small muted">${esc(meta.station_rate_note)}</p>` : ""}`;
}

// The bus half of the safety card, for a community area
function busPart(a) {
  const f = a.safety, p = a.profile || {};
  const head = `<h3>On the bus · ${esc(a.name)}</h3>`;
  const context = p.transit_pct != null ? `<p class="small muted">${p.transit_pct}% of commuters here ride transit, and ${p.no_veh_pct}% of households have no car.</p>` : "";
  if (f.bus_city_percentile == null) {
    return `${head}<p class="big tnum">${fmt(f.bus_incidents)} <small>reported incidents on buses or at bus stops, ${meta.window_label}</small></p>
      <p>Too few to compare with other neighborhoods.</p>${context}`;
  }
  return `${head}<p class="big tnum">${f.bus_per_1k_transit_commuters_yr} <small>reported bus incidents a year per 1,000 transit commuters (city median ${meta.area_bus_median})</small></p>
    <p>${fmt(f.bus_incidents)} incidents on buses or at bus stops in ${meta.window_label}. Higher than ${pct(f.bus_city_percentile)} of ranked neighborhoods.</p>${context}`;
}

// The car half of the safety card: severe crashes in the area per 100 million miles driven
function drivePart(a) {
  const f = a.driving;
  const head = `<h3>If you drove · ${esc(a.name)}</h3>`;
  const others = f.ped_bike_share != null ? `<p class="small muted">${pct(f.ped_bike_share)} of these crashes hit someone walking or cycling: driving moves risk onto other people too.</p>` : "";
  if (f.city_percentile == null) {
    return `${head}<p class="big tnum">${fmt(f.severe_crashes)} <small>crashes with a death or serious injury, ${meta.window_label}</small></p><p>Too few to compare.</p>${others}`;
  }
  return `${head}<p class="big tnum">${f.per_100m_vmt} <small>serious-injury or fatal crashes per 100 million miles driven (city median ${meta.area_driving_median})</small></p>
    <p>${fmt(f.severe_crashes)} such crashes in ${meta.window_label}, ${fmt(f.deaths)} people killed. Higher than ${pct(f.city_percentile)} of neighborhoods.</p>${others}`;
}

function safetyCard(s, a) {
  if (!s && !a) return `<h3>Safety</h3><p class="big">Pick a station or neighborhood first</p>`;
  const parts = [];
  if (s) parts.push(stationPart(s));
  if (a) parts.push(busPart(a), drivePart(a));
  else if (s) parts.push(`<p class="small muted">${esc(s.name)} is outside the City of Chicago, so there is no neighborhood bus figure.</p>`);
  if (!s) parts.unshift(`<p class="small muted">Pick a station too to see the L figure.</p>`);
  return parts.join(`<hr>`) + caveats();
}

// Cost card: CNT H+T modeled yearly transportation cost for a typical household in the area
const usd = d3.format("$,.0f");
function costCard(a) {
  const head = `<h3>Cost${a ? " · " + esc(a.name) : ""}</h3>`;
  if (!a) return `${head}<p class="big">Pick a station or neighborhood first</p>`;
  if (!a.cost) return `${head}<p class="big">No cost data for this area</p>`;
  const c = a.cost, m = meta.cost_median || {};
  const rows = [["Owning cars", c.auto_ownership_yr, ""], ["Driving them (fuel, upkeep)", c.driving_yr, ""], ["Transit fares", c.transit_yr, "transit"]];
  const max = d3.max(rows, (r) => r[1]) || 1;
  const perCar = c.autos_per_hh > 0 ? (c.auto_ownership_yr + c.driving_yr) / c.autos_per_hh : null;
  return `${head}<p class="big tnum">${usd(c.transport_yr)} <small>a year on getting around, for a typical household here (city median ${usd(m.transport_yr)})</small></p>
    <div class="bars">${rows.map(([t, v, k]) => `<div class="bar"><span class="t">${t}</span>
      <span class="track"><span class="fill ${k ? "other" : ""}" style="width:${(v / max * 100).toFixed(1)}%;display:block"></span></span>
      <span class="n">${usd(v)}</span></div>`).join("")}</div>
    <p>Households here have <b>${c.autos_per_hh}</b> cars on average${perCar ? `; each one costs about <b>${usd(perCar)} a year</b> to own and drive` : ""}.
      Housing plus transportation takes <b>${c.ht_pct_income}%</b> of a typical income here (CNT counts 45% or less as affordable).</p>
    ${passVsCar()}
    <p class="small muted">${esc(meta.cost_method || "")}</p>`;
}

// Citywide comparison: an unlimited CTA pass vs the average cost of a new car (same for every area)
function passVsCar() {
  const p = meta.prices || {};
  if (!p.pass_30day_full || !p.total_annual_cost) return "";
  const rows = [["CTA 30-day pass × 12", p.pass_30day_x12 || p.pass_30day_full * 12, "transit"], ["New car, average (AAA)", p.total_annual_cost, ""]];
  const max = d3.max(rows, (r) => r[1]);
  return `<hr><h3>Car or pass, a year</h3>
    <div class="bars">${rows.map(([t, v, k]) => `<div class="bar"><span class="t">${t}</span>
      <span class="track"><span class="fill ${k ? "other" : ""}" style="width:${(v / max * 100).toFixed(1)}%;display:block"></span></span>
      <span class="n">${usd(v)}</span></div>`).join("")}</div>
    <p>A ${usd(p.pass_30day_full)} pass rides the L and buses without limit. Paying per ride, it's ${d3.format("$.2f")(p.L_train_full)} on the L and ${d3.format("$.2f")(p.bus_full)} on the bus. A new car costs about <b>${d3.format(".0f")(p.total_annual_cost / (p.pass_30day_x12 || 900))} times</b> a year of passes, before parking.</p>
    <p class="small muted">${esc(meta.prices_source || "")}</p>`;
}

function pendingCard(title, what) {
  const where = selected ? selected.name : selArea ? selArea.name : "";
  return `<h3>${title}${where ? " · " + esc(where) : ""}</h3><p class="big">Data in progress</p><p class="muted">${what}</p>`;
}

const MAPTEXT = {
  pick: "Community areas, L lines and stations. Tap a station or a neighborhood.",
  cost: "Shading: yearly transportation cost for a typical household (CNT H+T, modeled). Darker is cheaper.",
  time: "Time will compare a door-to-door trip by car and by CTA.",
  safety: "Dots: L incidents per 100,000 entries (grey: too few to rank). Shading: bus incidents per 1,000 transit commuters a year. The driving figure is in the explore map.",
  tradeoff: ""
};

// render(): redraw everything that depends on the user's pick
function render() {
  document.getElementById("card-cost").innerHTML = costCard(selArea);
  document.getElementById("card-time").innerHTML = pendingCard("Time", "Door-to-door minutes by car and by CTA for a typical trip from your station.");
  document.getElementById("card-safety").innerHTML = safetyCard(selected, selArea);
  document.querySelectorAll(".card").forEach((c) => c.classList.toggle("pending", c.querySelector(".big")?.textContent === "Data in progress"));
  document.getElementById("maplabel").textContent = MAPTEXT[storyMode];
  if (selected || selArea) document.getElementById("excard").innerHTML = safetyCard(selected, selArea);
  drawMap(storyEl, storyMode);
  drawMap(exEl, exMode);
}

/* ---------- picking ---------- */
// choose(d): the user picked station d; its neighbourhood comes along with it
function choose(d) {
  selected = d;
  selArea = areaById.get(d.community_area) || null;
  store("cta-pick", "s" + d.id);
  document.getElementById("pick").value = label(d);
  document.getElementById("pickmsg").textContent = `Scroll down to see what ${d.name} means for you.`;
  render();
}
// chooseArea(a): the user picked a neighbourhood (no station)
function chooseArea(a) {
  selected = null;
  selArea = a;
  store("cta-pick", "a" + a.id);
  document.getElementById("pick").value = areaLabel(a);
  document.getElementById("pickmsg").textContent = `Scroll down to see what ${a.name} means for you. Pick a station too for the L figure.`;
  render();
}

/* ---------- setup ---------- */
const storyEl = document.getElementById("storymap"), exEl = document.getElementById("exmap");

Promise.all(["stations.json", "areas.json", "meta.json", "areas_geo.json", "lines_geo.json"].map((f) => d3.json("data/" + f)))
.then(([s, a, m, ag, lg]) => {
  stations = s; areas = a; meta = m; areaGeo = ag; lineGeo = lg;
  stations.forEach((d) => { stationById.set(d.id, d); byLabel.set(label(d).toLowerCase(), d); });
  areas.forEach((d) => { if (d.name) { areaById.set(d.id, d); byLabel.set(areaLabel(d).toLowerCase(), d); } });

  // the search box suggests every station and every neighbourhood
  const options = [...stations.map(label), ...areas.filter((d) => d.name).map(areaLabel)].sort((x, y) => x.localeCompare(y));
  document.getElementById("stationlist").innerHTML = options.map((o) => `<option value="${esc(o)}"></option>`).join("");
  document.getElementById("pick").addEventListener("change", (e) => {
    const v = e.target.value.trim().toLowerCase();
    const d = byLabel.get(v) || stations.find((x) => x.name.toLowerCase() === v) || areas.find((x) => (x.name || "").toLowerCase() === v);
    if (!d) document.getElementById("pickmsg").textContent = "Nothing by that name. Pick one from the list.";
    else if (d.lonlat) choose(d); else chooseArea(d);
  });

  document.getElementById("methodtext").innerHTML =
    `<p>${esc(m.source)}, ${esc(m.window)}.</p><p>${esc(m.station_method)}</p><p>${esc(m.area_method)}</p><p>${esc(m.driving_method)}</p>` +
    `<ul>${m.caveats.map((c) => `<li>${esc(c)}</li>`).join("")}</ul>`;
  document.querySelectorAll(".toggle button").forEach((b) => b.addEventListener("click", () => {
    exMode = b.dataset.m;
    document.querySelectorAll(".toggle button").forEach((x) => x.setAttribute("aria-pressed", x === b));
    drawMap(exEl, exMode);
  }));

  // restore the last pick ("s40330" = station, "a22" = area)
  const saved = recall("cta-pick") || "";
  const back = saved[0] === "s" ? stationById.get(+saved.slice(1)) : saved[0] === "a" ? areaById.get(+saved.slice(1)) : null;
  if (back && back.lonlat) choose(back); else if (back) chooseArea(back); else render();

  // Scrollama watches each .step; when one crosses 55% of the screen height, onStepEnter fires
  // and we read its data-step attribute (pick / cost / time / safety / tradeoff)
  const scroller = scrollama();
  scroller.setup({step: ".step", offset: 0.55}).onStepEnter(({element}) => {
    document.querySelectorAll(".step").forEach((x) => x.classList.toggle("on", x === element));
    storyMode = element.dataset.step;
    document.getElementById("maplabel").textContent = MAPTEXT[storyMode];
    drawMap(storyEl, storyMode);
  });
  // Redraw both maps whenever their box changes size (window resize, phone rotation)
  const ro = new ResizeObserver(() => { drawMap(storyEl, storyMode); drawMap(exEl, exMode); scroller.resize(); });
  ro.observe(storyEl); ro.observe(exEl);
}).catch((err) => {
  document.getElementById("maplabel").textContent = "Could not load data: " + err.message + ". Open the site through a web server, not as a file.";
});
}
