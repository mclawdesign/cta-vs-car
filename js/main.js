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
let storyMode = "pick", exMode = "cost";   // explore opens on cost, not on a crime map
// the user's own assumptions (controls in the first step); every verdict is recomputed from these
const habits = {trips: 10, ownCar: false, parkHours: 8};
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

  const sized = ["safety", "rate", "incidents", "count"].includes(mode);
  const shaded = ["safety", "rate", "bus", "drive", "cost", "time",
    "ghost"].includes(mode);
  const dim = ["tradeoff"].includes(mode);
  const val = mode === "incidents" || mode === "count" ? (d) => d.safety.incidents : (d) => d.safety.per_100k_entries ?? 0;
  const r = d3.scaleSqrt().domain([0, d3.max(stations.filter((d) => d.safety.confidence !== "low"), val)]).range([1.5, W < 520 ? 11 : 16]);
  // which area number to shade: driving mode -> severe crashes per 100M miles, otherwise bus rate
  // unranked areas (too few incidents) return null and stay unfilled
  // time mode: CTA door-to-door minutes from the trip's start to each area (an "isochrone" map)
  // ghost mode: buses that never came, out of every 100 scheduled (2024 snapshot)
  const areaVal = mode === "ghost" ? (a) => ghostArea(a) ? per100(ghostArea(a).ghost_pct) : null
    : mode === "time" ? (a) => a && selArea ? odGet("transit", selArea.id, a.id) : null
    : mode === "cost" ? (a) => a && a.cost ? a.cost.transport_yr : null
    : mode === "drive"
    ? (a) => a && a.driving.city_percentile != null ? a.driving.per_100m_vmt : null
    : (a) => a && a.safety.bus_city_percentile != null ? a.safety.bus_per_1k_transit_commuters_yr : null;
  // sequential colour: dark (low) to coral (high), capped at the 95th percentile so one outlier can't wash out the rest
  // cost starts its scale at the cheapest area, since no neighbourhood spends $0
  const lo = mode === "cost" ? d3.min(areas, areaVal) : 0;
  const shade = d3.scaleSequential([lo, d3.quantile(areas.map(areaVal).filter((v) => v != null), 0.95)],
    d3.interpolateRgb("#161616", "#d8d2c4")).clamp(true);   // neutral: light = more, not "bad"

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
    .attr("stroke", (f) => selArea && f.properties.id === selArea.id ? "#fff" : destArea && f.properties.id === destArea.id ? "#5fe3c8" : "#333")
    .attr("stroke-width", (f) => (selArea && f.properties.id === selArea.id) || (destArea && f.properties.id === destArea.id) ? 2 : .6)
    .attr("class", "area")
    // tapping a neighbourhood: sets the start if there is none yet, otherwise sets the destination
    .on("click", (ev, f) => { const a = areaById.get(f.properties.id); if (!a) return; if (selArea && a !== selArea) chooseDest(a); else chooseArea(a); })
    .selectAll("title").data((f) => [f]).join("title").text((f) => areaById.get(f.properties.id)?.name || "");
  gA.selectAll("path").filter((f) => (selArea && f.properties.id === selArea.id) || (destArea && f.properties.id === destArea.id)).raise();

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
    .attr("fill", (d) => sized ? (d.safety.confidence === "low" ? "#3a3a3a" : "#f3f3f1") : (LINE_COLOR[d.lines[0]] || "#888"))
    .attr("fill-opacity", (d) => d === selected ? 1 : dim ? .25 : sized ? .6 : .9)
    .attr("stroke", (d) => d === selected ? "#fff" : "#000")
    .attr("stroke-width", (d) => d === selected ? 2.5 : .5)
    .on("click", (ev, d) => { ev.stopPropagation(); choose(d); })
    .selectAll("title").data((d) => [d]).join("title").text((d) => label(d));
  gS.selectAll("circle").filter((d) => d === selected).raise();

  // legend: what the shading and the dot sizes mean, drawn in the bottom-left corner
  const LEG = {time: "CTA minutes from your start", cost: "Transportation $ a year, typical household", bus: "Bus incidents / 1,000 transit commuters / yr",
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
    lg.append("text").attr("class", "leg").text(mode === "incidents" || mode === "count" ? "L reports, total" : "L reports / 100k entries");
    const ref = r.domain()[1];
    [ref / 4, ref].forEach((v, k) => {
      lg.append("circle").attr("cx", 10 + k * 46).attr("cy", 26).attr("r", r(v)).attr("fill", "none").attr("stroke", "#aaa");
      lg.append("text").attr("class", "leg").attr("x", 10 + k * 46 + r(v) + 3).attr("y", 30).text(d3.format(".2~r")(v));
    });
  }

  // the trip: a straight line from the start area's centre to the destination's (not the route itself)
  const ends = od && selArea && destArea && od.origins[selArea.id] && od.origins[destArea.id] ? [[od.origins[selArea.id], od.origins[destArea.id]]] : [];
  layer("trip").raise().selectAll("line").data(ends).join("line")
    .attr("x1", (e) => proj(e[0])[0]).attr("y1", (e) => proj(e[0])[1])
    .attr("x2", (e) => proj(e[1])[0]).attr("y2", (e) => proj(e[1])[1])
    .attr("stroke", "#5fe3c8").attr("stroke-width", 2.5).attr("stroke-dasharray", "6 5").attr("pointer-events", "none");
  gT.raise();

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

// Every number on a card gets three parts (Roger, 2026-12-10):
//   the number + what it means  ->  a chip: good or bad against a benchmark  ->  "Why": the main reason in the data
const why = (t) => t ? `<p class="why"><b>Why?</b> ${t}</p>` : "";
const chip = (cls, txt) => `<span class="chip ${cls}">${txt}</span>`;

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
    <p class="small muted">${fmt(f.rate_incidents)} reports over ${fmt(f.entries)} entries, ${meta.rate_window_label}. Coral bars are against a person. ${esc(meta.station_rate_note || "")}</p>`;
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
    ${why(reason)}`;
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
    <p class="small muted">${esc(meta.us_deaths_source || "")}. Miles are those driven by people who live here; crashes are counted where they happen.</p>`;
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


// Cost card: CNT H+T modeled yearly transportation cost for a typical household in the area
const usd = d3.format("$,.0f");
function costCard(a) {
  const W = week(), P = meta.prices || {}, usd2 = d3.format("$.2f");
  const head = `<h3>Cost${selArea && destArea ? ` · ${esc(selArea.name)} → ${esc(destArea.name)}` : a ? " · " + esc(a.name) : ""}</h3>`;
  const ownShare = W ? W.own / W.car : 0;
  const top = W ? `${chip(W.perTrip > W.T.fare * 3 ? "hi" : "mid", `Driving costs ${d3.format(".0f")(W.perTrip / W.T.fare)}× the fare`)}
    <p class="big tnum">${usd2(W.perTrip)} vs ${usd2(W.T.fare)} <small>what one car trip really costs (owning, running and parking it), against one CTA fare</small></p>
    ${why(habits.ownCar ? "You already own the car, so this is only fuel, upkeep and parking: the cost you'd add by driving this trip."
      : `Most of it, ${pct(ownShare)}, is owning the car (payments, insurance, registration), which you pay even on days you don't drive. ${W.park > W.run ? `Parking at ${esc(destArea.name)} costs more than the fuel.` : ""}`)}
    <div class="bars">${[["Owning the car", W.own], ["Fuel and upkeep", W.run], ["Parking", W.park], ["CTA (capped at a 7-day pass)", W.cta, "transit"]]
      .map(([t, v, k]) => `<div class="bar"><span class="t">${t}</span><span class="track"><span class="fill ${k ? "ctac" : "carc"}" style="width:${(v / Math.max(W.car, W.cta) * 100).toFixed(1)}%;display:block"></span></span><span class="n">${usd(v)}</span></div>`).join("")}</div>
    <p class="small muted">Assumes ${W.n} trips a week and ${habits.parkHours} h parked per visit. ${habits.ownCar ? "You said you already own a car, so owning it isn't counted." : `Owning = ${usd(P.ownership_chicago || P.ownership_subtotal)}/yr spread over 52 weeks: AAA 2026 new-car fixed costs, with Chicago's average full-coverage insurance (${usd(P.insurance_full_coverage_chicago)}/yr, NerdWallet Dec 2026, for a 35-year-old with a clean record; newcomers with no US driving history usually pay more) and the ${usd2(P.city_sticker_passenger)} city sticker.`}
      Parking at ${esc(destArea.name)}: ${usd2(W.pv.lo)}–${usd2(W.pv.hi)} a visit for ${habits.parkHours} h (${W.pv.downtown ? `meters at ${usd2(W.T.park.meter_usd_hr)}/hr, capped at a garage's daily maximum. ${esc(GARAGE_DAY.source)}` : `free side street up to a ${usd2(W.T.park ? W.T.park.meter_usd_hr : 0)}/hr meter, capped at a neighborhood garage's day rate. ${esc(GARAGE_DAY_NBHD.source)}`}); the middle of that range is used.</p>`
    : `<p class="big">Pick a start and destination to price your trip</p>`;
  if (!a || !a.cost) return head + top + passVsCar();
  const c = a.cost, m = meta.cost_median || {};
  return `${head}${top}${passVsCar()}
    <hr><h3>Households where you start · ${esc(a.name)}</h3>
    ${c.ht_pct_income > 45 ? chip("hi", "Housing + transport over the affordable line") : chip("lo", "Housing + transport within the affordable line")}
    <p class="big tnum">${c.ht_pct_income}% <small>of a typical income goes to housing plus transportation. CNT counts 45% or less as affordable.</small></p>
    ${why(`Getting around costs a typical household here ${usd(c.transport_yr)} a year (Chicago's typical neighborhood: ${usd(m.transport_yr)}); ${pct(c.auto_ownership_yr / c.transport_yr)} of that is owning cars, at ${c.autos_per_hh} cars per household. ${c.transport_yr < m.transport_yr ? "Fewer cars per household is why it's cheaper than most." : "More cars per household is why it costs more than most."}`)}
    <p class="small muted">${esc(meta.cost_method || "")}</p>`;
}

// Citywide comparison: an unlimited CTA pass vs the average cost of a new car (same for every area)
function passVsCar() {
  const p = meta.prices || {};
  if (!p.pass_30day_full || !p.total_annual_cost) return "";
  // a new car in Chicago: AAA's yearly cost with Chicago insurance and city sticker in place of AAA's national insurance
  const carYr = p.ownership_chicago && p.operating_subtotal ? p.ownership_chicago + p.operating_subtotal : p.total_annual_cost;
  const rows = [["CTA 30-day pass × 12", p.pass_30day_x12 || p.pass_30day_full * 12, "transit"], ["New car in Chicago", carYr, ""]];
  const max = d3.max(rows, (r) => r[1]);
  return `<hr><h3>Car or pass, a year</h3>
    <div class="bars">${rows.map(([t, v, k]) => `<div class="bar"><span class="t">${t}</span>
      <span class="track"><span class="fill ${k ? "ctac" : "carc"}" style="width:${(v / max * 100).toFixed(1)}%;display:block"></span></span>
      <span class="n">${usd(v)}</span></div>`).join("")}</div>
    <p>A ${usd(p.pass_30day_full)} pass rides the L and buses without limit. Paying per ride, it's ${d3.format("$.2f")(p.L_train_full)} on the L and ${d3.format("$.2f")(p.bus_full)} on the bus. A new car costs about <b>${d3.format(".0f")(carYr / (p.pass_30day_x12 || 900))} times</b> a year of passes, before parking.</p>
    <p class="small muted">${esc(meta.prices_source || "")}</p>`;
}

/* ---------- time: one trip from the start area to the destination area ---------- */
// odGet("transit", from, to): look up one cell of a matrix in od.json (minutes, or null = no trip under 3 h)
function odGet(key, from, to) {
  if (!od || !od[key]) return null;
  const i = odIx.get(from), j = odIx.get(to);
  return i == null || j == null ? null : od[key][i][j];
}
const mins = (m) => m == null ? "–" : m < 60 ? `${Math.round(m)} min` : `${Math.floor(m / 60)} h ${Math.round(m % 60)} min`;

// trip(): every number the Time, Cost and Trade-off cards need for the chosen trip
function trip() {
  if (!selArea || !destArea || !od) return null;
  const f = selArea.id, t = destArea.id, P = meta.prices || {};
  const miles = odGet("car_miles", f, t);
  const park = (od.parking || {})[t] || null;
  return {
    transit: odGet("transit", f, t), lo: odGet("transit_lo", f, t), hi: odGet("transit_hi", f, t),
    drive: odGet("car_drive", f, t) ?? odGet("car", f, t), car: odGet("car", f, t), free: odGet("car_freeflow", f, t),
    miles, park,
    fare: P.L_train_full ?? 2.5,
    carRun: miles != null && P.fuel_per_mile != null ? miles * (P.fuel_per_mile + P.maintenance_repair_tires_per_mile) : null
  };
}

// week(): the trip repeated over a week, using the user's habits. Everything the verdicts need.
//   car cost  = ownership spread over 52 weeks (skipped if you already own one) + fuel/upkeep per mile + parking
//   CTA cost  = pay per ride, capped at a 7-day pass
function week() {
  const T = trip(); if (!T || T.transit == null || T.car == null) return null;
  const P = meta.prices || {}, n = habits.trips;
  // owning: AAA's fixed costs with Chicago's insurance and city sticker (pipeline: ownership_chicago)
  const own = habits.ownCar ? 0 : (P.ownership_chicago || P.ownership_subtotal || 0) / 52;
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
  const head = `<h3>Time${selArea && destArea ? ` · ${esc(selArea.name)} → ${esc(destArea.name)}` : ""}</h3>`;
  if (!selArea) return `${head}<p class="big">Pick where you start first</p>${selected ? `<p class="muted">${esc(selected.name)} is outside Chicago's community areas, so trip times aren't available.</p>` : ""}`;
  if (!destArea) return `${head}<p class="big">Now pick where you're going</p><p class="muted">Type it in the "To" box above, or tap a second neighborhood on the map.</p>`;
  if (selArea === destArea) return `${head}<p class="big">Pick a different destination</p><p class="muted">Trips are measured from one neighborhood's centre to another's.</p>`;
  const T = trip();
  if (!od) return `${head}<p class="big">Trip times are loading soon</p><p class="muted">The trip-time data isn't in this version yet.</p>`;
  if (!T || T.transit == null) return `${head}<p class="big">No CTA trip under 3 hours</p>`;
  const max = d3.max([T.hi ?? T.transit, T.car ?? 0]) || 1, w = (v) => (v / max * 100).toFixed(1);
  const parkSearch = T.car != null && T.drive != null ? T.car - T.drive : null;
  // benchmark: how many times longer the CTA takes than the car, against the median of every trip in the city
  const ratio = T.car ? T.transit / T.car : null, med = meta.od_median_ratio;
  const verdict = ratio == null ? "" : ratio <= meta.od_ratio_q1 ? chip("lo", "Better than most trips for transit")
    : ratio >= meta.od_ratio_q3 ? chip("hi", "Worse than most trips for transit") : chip("mid", "A typical trip for transit");
  // why: is there an L line that serves both neighbourhoods? (a direct ride vs transfers or buses)
  const linesIn = (a) => new Set(a.stations.flatMap((id) => stationById.get(id)?.lines || []));
  const lf = linesIn(selArea), lt = linesIn(destArea), shared = [...lf].filter((l) => lt.has(l));
  const reason = [
    ratio < 1 ? "The CTA beats the car here: traffic and parking cost the driver more than waiting and walking cost the rider."
      : shared.length ? `The ${shared.join(" and ")} Line${shared.length > 1 ? "s run" : " runs"} through both neighborhoods, so you can ride one train without transferring.`
      : lf.size && lt.size ? "Both neighborhoods have L stations, but no single line connects them, so the trip needs a transfer or a bus."
      : `${esc((!lf.size ? selArea : destArea).name)} has no L station, so this trip relies on buses and walking.`,
    T.hi - T.lo >= 8 ? `Leaving a few minutes earlier or later changes the CTA time by up to ${Math.round(T.hi - T.lo)} min: service on this route is infrequent.` : "",
  ].join(" ");
  return `${head}${verdict}<p class="big tnum">${ratio ? d3.format(".1f")(ratio) + "×" : "–"} <small>as long by CTA as by car (${mins(T.transit)} vs ${mins(T.car)}). Across Chicago the CTA typically takes ${med}× as long.</small></p>
    ${why(reason)}
    ${ghostNote()}
    <div class="bars">
      <div class="bar"><span class="t">CTA, door to door</span>
        <span class="range" title="CTA: middle half of departures"><span style="left:${w(T.lo ?? T.transit)}%;width:${(w(T.hi ?? T.transit) - w(T.lo ?? T.transit)).toFixed(1)}%"></span><i style="left:${w(T.transit)}%"></i></span>
        <span class="n">${Math.round(T.transit)}</span></div>
      <div class="bar"><span class="t">Car: driving + parking</span>
        <span class="track stack"><span class="seg car" style="width:${w(T.drive ?? 0)}%"></span><span class="seg car2" style="width:${w(parkSearch || 0)}%"></span></span>
        <span class="n">${T.car != null ? Math.round(T.car) : "–"}</span></div>
    </div>
    <p class="small muted">Car = ${mins(T.drive)} driving in morning traffic + ${mins(parkSearch)} finding a space (lighter). Walking from the space isn't counted. Times run from the neighborhood's population centre, not from the station.</p>
    <p class="small muted">CTA band: the middle half of departures (${mins(T.lo)}–${mins(T.hi)}), depending on when you leave the door.${T.free != null ? ` With empty roads the drive would take ${mins(T.free)}.` : ""}</p>
    <details><summary>How these times were measured</summary><ul>${
      Object.values(od.meta || {}).flatMap((v) => v && typeof v === "object" ? Object.values(v) : [v]).filter((v) => typeof v === "string").map((v) => `<li>${esc(v)}</li>`).join("")}</ul></details>`;
}

// Trade-off: the chosen trip side by side, plus the yearly picture
function tradeoffCard() {
  const W = week();
  const head = `<h3>Your trade-off${W ? ` · ${esc(selArea.name)} → ${esc(destArea.name)}` : ""}</h3>`;
  if (!W) return `${head}<p class="big">Pick a start and a destination to compare</p>`;
  const T = W.T, usd2 = d3.format("$.2f");
  const sa = selArea.safety, dr = selArea.driving, st = selected && selected.safety.confidence !== "low" ? selected.safety : null;
  const extra = T.transit - T.car;
  const rows = [
    ["Time", extra <= 0 ? chip("lo", "CTA wins") : extra <= 10 ? chip("mid", "Close") : chip("hi", "Car wins"),
      extra <= 0 ? `The CTA is ${mins(-extra)} faster.` : `Driving is ${mins(extra)} faster each way.`],
    // money: whichever is cheaper per trip wins; within 10% counts as close
    ["Money", Math.abs(W.perTrip - T.fare) <= 0.1 * Math.max(W.perTrip, T.fare) ? chip("mid", "Close")
      : W.perTrip > T.fare ? chip("lo", "CTA wins") : chip("hi", "Car wins"), `${usd2(W.perTrip)} a car trip vs ${usd2(T.fare)} by CTA.`],
    ["Safety", "",
      `CTA near you: ${st ? band(st.city_percentile) : band(sa.bus_city_percentile) || "not enough data"}<br>Driving here: ${band(dr.city_percentile) || "not enough data"}`],
    ghostRow(),
  ].filter(Boolean);
  const dMoney = W.perTrip - T.fare;
  const ask = extra > 0 && dMoney > 0 ? `<p class="big">Is ${mins(extra)} worth ${usd2(dMoney)}?</p><p>That's what driving this trip charges you for the time it saves: about ${usd(W.perMin * 60)} an hour.</p>`
    : extra > 0 ? `<p class="big">Driving is faster and costs no more for this trip.</p><p>With the car already paid for and cheap parking, the CTA's case here rests on safety and on not driving.</p>`
    : dMoney > 0 ? `<p class="big">The CTA is faster and cheaper for this trip.</p>` : `<p class="big">The CTA is faster; the money is close.</p>`;
  return `${head}${ask}
    <table class="cmp"><tbody>${rows.map(([k, c, t]) => `<tr><td>${k}</td><td>${c}</td><td>${t}</td></tr>`).join("")}</tbody></table>
    <p class="small muted">Safety chips compare each mode with the rest of Chicago, not with each other: the numbers measure different things.</p>`;
}

/* ---------- ghost buses: scheduled bus trips that never showed up (2024 snapshot) ---------- */
// data/ghost_buses.json comes from pipeline/build_ghost_buses.py (Chi Hack Night "Ghost Buses" data).
// It is loaded on its own (see the end of this file), so if it is missing the rest of the site still works.
let ghost = null;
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
  return `<p class="small"><b>If you take the bus:</b> in 2024, ${per100(f.ghost_pct)} of every 100 scheduled buses through ${esc(selArea.name)}
    never showed up, and ${per100(t.ghost_pct)} through ${esc(destArea.name)} (Chicago: ${per100(ghost.city_ghost_pct)}).
    ${direct.length ? `Direct buses: ${direct.map(routeTag).join(", ")}.` : "No single bus route runs through both neighborhoods."}
    A missing bus means waiting for the next one, which is part of why the CTA time can stretch.</p>`;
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
    <p class="small muted">${esc(GHOST_NOTE)} Busier routes count more, because the share is taken over all their trips.</p>`;
}

const MAPTEXT = {
  pick: "Community areas, L lines and stations. Tap a station or a neighborhood.",
  cost: "Shading: yearly transportation cost for a typical household (CNT H+T, modeled). Darker is cheaper.",
  time: "Shading: CTA minutes from your start to every neighborhood (darker is closer). Dashed line: your trip.",
  safety: "Dots: L reports per 100,000 entries (grey: too few to rank). Shading: bus reports per 1,000 transit commuters a year.",
  count: "Dots sized by the total number of reports. The biggest dots are simply the busiest stations.",
  drive: "Shading: crashes with a death or serious injury per 100 million miles driven by residents.",
  tradeoff: "Your trip, start (white) to destination (teal).",
  ghost: "Shading: scheduled buses that never showed up, out of every 100 (2024 snapshot). Lighter = more ghost buses."
};

// exCard(): the explore map's card follows the layer being shown
function exCard() {
  const el = document.getElementById("excard");
  if (!selected && !selArea) { el.innerHTML = `<p class="muted">Tap a station or neighborhood.</p>`; return; }
  el.innerHTML = exMode === "ghost" ? ghostCard(selArea)
    : exMode === "cost" ? costCard(selArea) : exMode === "time" ? timeCard()
    : exMode === "drive" ? carSafetyCard(selArea) : ctaSafetyCard(selected, selArea);
}

// render(): redraw everything that depends on the user's pick
function render() {
  document.getElementById("card-cost").innerHTML = costCard(selArea);   // household costs: where you live, i.e. the start
  document.getElementById("card-time").innerHTML = timeCard();
  document.getElementById("card-tradeoff").innerHTML = tradeoffCard();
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
  selected = d;
  selArea = areaById.get(d.community_area) || null;
  store("cta-pick", "s" + d.id);
  document.getElementById("pick").value = label(d);
  pickMsg();
  render();
}
// chooseArea(a): the user picked a neighbourhood (no station)
function chooseArea(a) {
  selected = null;
  selArea = a;
  store("cta-pick", "a" + a.id);
  document.getElementById("pick").value = areaLabel(a);
  pickMsg();
  render();
}
// chooseDest(a): the user picked where the trip goes
function chooseDest(a) {
  destArea = a;
  store("cta-dest", a.id);
  document.getElementById("dest").value = a.name;
  pickMsg();
  render();
}
function pickMsg() {
  const from = selected ? selected.name : selArea ? selArea.name : null;
  const ada = selected && !selected.ada ? ` Note: ${selected.name} has no step-free (ADA) access.` : "";
  document.getElementById("pickmsg").textContent = (!from ? "" : !destArea ? `Starting from ${from}. Now pick where you're going.`
    : `${from} → ${destArea.name}. Scroll down to compare the trip.`) + ada;
}

/* ---------- setup ---------- */
const storyEl = document.getElementById("storymap"), exEl = document.getElementById("exmap");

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
  document.getElementById("dest").addEventListener("change", (e) => {
    const v = e.target.value.trim().toLowerCase().replace(/ \(neighborhood\)$/, "");
    const a = areas.find((x) => (x.name || "").toLowerCase() === v);
    if (a) chooseDest(a); else document.getElementById("pickmsg").textContent = "No neighborhood by that name. Pick one from the list.";
  });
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
    exCard();
  }));

  // the assumption controls: trips a week, hours parked, already own a car -> update habits, redraw
  const habit = (id, key, read) => document.getElementById(id).addEventListener("input", (e) => {
    habits[key] = read(e.target);
    const out = document.getElementById(id + "-v"); if (out) out.textContent = habits[key];
    render();
  });
  habit("h-trips", "trips", (el) => +el.value);
  habit("h-hours", "parkHours", (el) => +el.value);
  habit("h-own", "ownCar", (el) => el.checked);

  // restore the last pick ("s40330" = station, "a22" = area)
  const saved = recall("cta-pick") || "";
  const back = saved[0] === "s" ? stationById.get(+saved.slice(1)) : saved[0] === "a" ? areaById.get(+saved.slice(1)) : null;
  const backDest = areaById.get(+recall("cta-dest"));
  if (backDest) { destArea = backDest; document.getElementById("dest").value = backDest.name; }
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

// Ghost-bus data loads on its own: optional, and it arrives a moment after the main data
d3.json("data/ghost_buses.json").then((g) => { ghost = g; if (areas.length) render(); })
  .catch((err) => console.warn("Ghost-bus data not loaded:", err));
}
