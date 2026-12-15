// aerial.js: "A new idea", low-altitude flight between hubs on CTA stations (Roger's CSI project, Phase 1).
// Data: data/aerial.json (pipeline/build_aerial.py) and data/aerial_legs.json (pipeline/build_aerial_legs.py).
//   A drone trip = CTA to a hub -> check in and wait -> fly to another hub -> CTA onward. For every pair of
//   neighborhoods the pipeline kept the fastest of the 33 routes, or nothing when the CTA is already as fast.
// Three things on screen:
//   1. the verdict's teaser ("A new way?"), filled into #verdict-newway. It doesn't say "drone" on purpose.
//   2. the New idea page: a map you can play with. It shows ONLY what the drone changes: tap a neighborhood and
//      the others light up by how many minutes faster they get; tap a second and you see the trip.
//   3. "See all the data": a <dialog> with the hubs, routes, timetable, operations and how the times are worked out.
// Roger (2026-12-15): readers don't tune the drone (no sliders); the fare is a stated target, 1.25 times a Lyft.
{
const S = window.storyAPI;
const {mins, esc, fmt} = S;
const money = d3.format("$,.2f"), num = d3.format(",");
const AIR_COLOR = "#f4f1ea";          // the flight: warm white, apart from every other mode's colour
let A = null, AL = null, aix = new Map();
const pick = {from: null, to: null};   // area ids on the play map
let touched = false;                   // has the reader tapped the map? If not, it follows their trip.

// best(f, t): the fastest drone trip between two areas, or null when the drone doesn't help
function best(f, t) {
  if (!A) return null;
  const i = aix.get(f), j = aix.get(t);
  const b = i == null || j == null ? null : A.best[i][j];
  if (!b) return null;
  const L = A.links[b[0]], [ha, hb] = b[1] === 0 ? [L.a, L.b] : [L.b, L.a];
  return {link: L, from: A.hubs[ha], to: A.hubs[hb], fromIx: ha, toIx: hb,
          acc: b[2], hub: b[3], fly: b[4], egr: b[5], total: b[6], fare: b[7]};
}
const cta = (f, t) => S.odGet("transit", f, t), car = (f, t) => S.odGet("car", f, t);
const saved = (f, t) => { const b = best(f, t), c = cta(f, t); return b && c != null ? c - b.total : null; };
const areaName = (id) => (S.areas.find((a) => a.id === id) || {}).name || `Area ${id}`;
// reach(f): how many neighborhoods the drone brings closer from f, and by how much at most
function reach(f) {
  const v = A.ids.map((t) => saved(f, t)).filter((x) => x != null);
  return {n: v.length, max: d3.max(v) || 0, median: v.length ? d3.median(v) : 0};
}

/* ---------- 1. the verdict's teaser ---------- */
function renderTeaser() {
  const el = document.getElementById("verdict-newway");
  if (!el) return;
  const W = S.week();
  if (!A || !W || !S.selArea || !S.destArea) { el.innerHTML = ""; return; }
  const f = S.selArea.id, t = S.destArea.id, b = best(f, t);
  if (b) {
    // neighborhood level on both sides, so the extra walk from your exact points (main.js withAccess) cancels out
    const s = Math.round(cta(f, t) - b.total);
    el.innerHTML = `<a class="newway" href="#new-idea"><span class="nwtag">A new way?</span>
      <b class="disp">${s} min faster than the CTA</b><span>on this trip, without buying a car. See how →</span></a>`;
  } else {
    const R = reach(f);
    el.innerHTML = `<a class="newway quiet" href="#new-idea"><span class="nwtag">A new way?</span>
      <b class="disp">Not for this trip.</b><span>But from ${esc(S.selArea.name)}, ${R.n} neighborhood${R.n === 1 ? "" : "s"} would get up to ${Math.round(R.max)} min closer. See how →</span></a>`;
  }
}

/* ---------- 2. the New idea page ---------- */
function renderLead() {
  const el = document.getElementById("fly-lead");
  if (!el || !A) return;
  const T = A.totals, sv = [];
  A.best.forEach((row, i) => row.forEach((b, j) => { if (b) sv.push(cta(A.ids[i], A.ids[j]) - b[6]); }));
  el.innerHTML = `The L was built to bring people downtown. Getting <em>across</em> town often means riding into the Loop and back out, so people who can afford it buy a car.
    The idea: ${T.hubs} hubs on CTA stations, linked by ${T.links} short flights. You ride the CTA to a hub, fly, and ride on.
    In this design it beats the CTA on <b>${num(T.pairs_helped)}</b> of Chicago's ${num(T.pairs)} neighborhood-to-neighborhood trips, by ${Math.round(d3.median(sv))} minutes in the middle case and up to ${Math.round(d3.max(sv))}.
    It rarely beats driving yourself. It's for people who'd buy a car because the CTA is too slow, not for people saving money.`;
}

function renderAerial() {
  renderTeaser();
  renderLead();
  const el = document.getElementById("fly-map");
  if (!el || !A || !S.areaGeo) return;
  if (!touched) {
    pick.from = S.selArea ? S.selArea.id : 6;
    pick.to = S.selArea && S.destArea && best(S.selArea.id, S.destArea.id) ? S.destArea.id : null;
  }
  drawFlyMap(el);
  readout();
}

function drawFlyMap(el) {
  const W = el.clientWidth, H = el.clientHeight;
  if (!W || !H) return;
  // on a wide screen the trip panel floats over the left of the map: fit the city into the space beside it
  const panel = document.querySelector(".flypanel"), side = panel && getComputedStyle(panel).position === "absolute" ? panel.offsetWidth + 32 : 8;
  const proj = d3.geoMercator().fitExtent([[side, 8], [W - 8, H - 8]], S.areaGeo), path = d3.geoPath(proj);
  const svg = d3.select(el).selectAll("svg").data([0]).join("svg").attr("viewBox", `0 0 ${W} ${H}`)
    .attr("role", "img").attr("aria-label", "Map: how many minutes faster each neighborhood gets with the new idea, from the one you tapped");
  const layer = (n) => svg.selectAll(`g.${n}`).data([0]).join("g").attr("class", n);
  const gA = layer("areas"), gL = layer("lines"), gK = layer("links"), gP = layer("trip"), gH = layer("hubs");
  const sv = new Map(A.ids.map((t) => [t, pick.from && t !== pick.from ? saved(pick.from, t) : null]));
  const shade = d3.scaleSequential([0, 40], d3.interpolateRgb("#1d1c1a", "#f5d36b")).clamp(true);

  gA.selectAll("path").data(S.areaGeo.features, (f) => f.properties.id).join("path")
    .attr("d", path).attr("class", "area")
    .attr("fill", (f) => { const v = sv.get(f.properties.id); return v == null ? "#0b0b0b" : shade(v); })
    .attr("stroke", (f) => f.properties.id === pick.from ? "#fff" : f.properties.id === pick.to ? "#5fe3c8" : "#2b2a27")
    .attr("stroke-width", (f) => f.properties.id === pick.from || f.properties.id === pick.to ? 2.2 : .6)
    .on("click", (ev, f) => tap(f.properties.id))
    .selectAll("title").data((f) => [f]).join("title").text((f) => {
      const v = sv.get(f.properties.id);
      return `${areaName(f.properties.id)}${v != null ? `: ${Math.round(v)} min faster` : ""}`;
    });
  gA.selectAll("path").filter((f) => f.properties.id === pick.from || f.properties.id === pick.to).raise();

  gL.selectAll("path").data(S.lineGeo.features).join("path").attr("d", path).attr("fill", "none")
    .attr("stroke", "#5a5853").attr("stroke-width", 1).attr("stroke-opacity", .5).attr("pointer-events", "none");

  const hp = (h) => proj(A.hubs[h].ll);
  gK.selectAll("line").data(A.links).join("line").attr("pointer-events", "none")
    .attr("x1", (l) => hp(l.a)[0]).attr("y1", (l) => hp(l.a)[1]).attr("x2", (l) => hp(l.b)[0]).attr("y2", (l) => hp(l.b)[1])
    .attr("stroke", AIR_COLOR).attr("stroke-opacity", .16).attr("stroke-width", 1);

  // the chosen trip: dashed CTA legs (straight lines: the real lines are listed beside the map), the flight as an arc
  const b = pick.from && pick.to ? best(pick.from, pick.to) : null;
  const ctr = (id) => proj(S.od.origins[String(id)]);
  const segs = b ? [
    {k: "cta", p: [ctr(pick.from), hp(b.fromIx)], skip: b.from.ca === pick.from},
    {k: "fly", p: [hp(b.fromIx), hp(b.toIx)]},
    {k: "cta", p: [hp(b.toIx), ctr(pick.to)], skip: b.to.ca === pick.to}].filter((s) => !s.skip) : [];
  const arc = ([p, q]) => { const mx = (p[0] + q[0]) / 2, my = (p[1] + q[1]) / 2, dx = q[0] - p[0], dy = q[1] - p[1];
    return `M${p}Q${mx - dy * .22},${my + dx * .22} ${q}`; };
  gP.selectAll("path").data(segs).join("path").attr("pointer-events", "none").attr("fill", "none")
    .attr("d", (s) => s.k === "fly" ? arc(s.p) : `M${s.p[0]}L${s.p[1]}`)
    .attr("stroke", (s) => s.k === "fly" ? AIR_COLOR : S.MODE.l.color)
    .attr("stroke-width", (s) => s.k === "fly" ? 3 : 2.2).attr("stroke-dasharray", (s) => s.k === "fly" ? null : "5 4")
    .attr("stroke-linecap", "round");

  const used = b ? new Set([b.fromIx, b.toIx]) : new Set();
  gH.selectAll("g").data(A.hubs.map((h, i) => ({...h, i}))).join((e) => { const g = e.append("g"); g.append("rect"); g.append("text"); return g; })
    .attr("pointer-events", "none")
    .attr("transform", (h) => `translate(${proj(h.ll)})`)
    .call((g) => g.select("rect").attr("x", -4.5).attr("y", -4.5).attr("width", 9).attr("height", 9).attr("transform", "rotate(45)")
      .attr("fill", (h) => used.has(h.i) ? AIR_COLOR : "#000").attr("stroke", AIR_COLOR).attr("stroke-width", 1.5))
    .call((g) => g.select("text").text((h) => h.name).attr("x", 8).attr("y", 4).attr("class", "hublab")
      .attr("opacity", (h) => !b || used.has(h.i) ? 1 : .45));
}

function tap(id) {
  touched = true;
  if (!pick.from || pick.to || id === pick.from) { pick.from = id; pick.to = null; }
  else pick.to = id;
  renderAerial();
}

// the lines you'd ride on a ground leg (data/aerial_legs.json), e.g. "Walk 4 · Red 12"
function legText(key) {
  const L = AL && AL.legs[key];
  if (!L) return "";
  return L.map((l) => l[0] === "walk" ? `walk ${l[2]}` : `${esc(l[1])} ${l[2]}`).join(" · ");
}

function readout() {
  const el = document.getElementById("fly-out");
  if (!el) return;
  if (!pick.from) { el.innerHTML = `<p class="lead">Tap a neighborhood to start.</p>`; return; }
  const R = reach(pick.from);
  if (!pick.to) {
    el.innerHTML = `<p class="big">From ${esc(areaName(pick.from))}</p>
      <p class="lead">${R.n ? `${R.n} neighborhood${R.n === 1 ? "" : "s"} get faster to reach, by up to <b>${Math.round(R.max)} min</b>. The brighter, the more time saved. Tap one to see the trip.` : "No neighborhood gets faster from here."}</p>`;
    return;
  }
  const f = pick.from, t = pick.to, b = best(f, t), c = cta(f, t), d = car(f, t);
  const head = `<p class="big">${esc(areaName(f))} → ${esc(areaName(t))}</p>`;
  if (!b) {
    el.innerHTML = `${head}<p class="lead">No faster way here: the CTA already does this trip as fast as the hubs could (CTA ${mins(c)}).</p>`;
    return;
  }
  const parts = [
    {l: b.from.ca === f ? `Walk to the ${b.from.name} hub` : `CTA to the ${b.from.name} hub`, m: b.acc, c: b.from.ca === f ? "#8a8983" : S.MODE.l.color, sub: b.from.ca === f ? "" : legText(`a${f}-h${b.fromIx}`)},
    {l: "Check in and wait", m: b.hub, c: "#5a5853", sub: `flights every ${b.link.headway.peak} min at rush hour`},
    {l: `Fly to ${b.to.name}`, m: b.fly, c: AIR_COLOR, sub: `${b.link.km} km`},
    {l: b.to.ca === t ? "Walk on" : "CTA onward", m: b.egr, c: b.to.ca === t ? "#8a8983" : S.MODE.l.color, sub: b.to.ca === t ? "" : legText(`h${b.toIx}-a${t}`)}];
  const max = Math.max(c, d, b.total);
  const bar = (name, m, color) => `<div class="mbar"><span>${name}</span><span class="track"><i style="width:${(100 * m / max).toFixed(1)}%;background:${color}"></i></span><b class="tnum">${mins(m)}</b></div>`;
  const stack = `<div class="mbar"><span>New idea</span><span class="track stack">${parts.map((p) => `<i style="width:${(100 * p.m / max).toFixed(1)}%;background:${p.c}" title="${esc(p.l)}: ${mins(p.m)}"></i>`).join("")}</span><b class="tnum">${mins(b.total)}</b></div>`;
  const s = c - b.total, vsCar = b.total - d;
  el.innerHTML = `${head}
    <p class="lead"><b>${Math.round(s)} min faster</b> than the CTA. ${vsCar > 0 ? `Driving is still ${Math.round(vsCar)} min quicker, but you don't need to own a car.` : `About as fast as driving, without owning a car.`}</p>
    <div class="mbars">${bar("CTA today", c, S.MODE.l.color)}${stack}${bar("Driving", d, S.MODE.car.color)}</div>
    <ol class="flylegs">${parts.map((p) => `<li style="--c:${p.c}"><span>${p.l}</span><b class="tnum">${mins(p.m)}</b>${p.sub ? `<small>${p.sub}</small>` : ""}</li>`).join("")}</ol>
    <p class="note">Fare target: <b>${money(b.fare)}</b> for the flight (1.25 × a Lyft between the two hubs) + the CTA fare. A goal, not a price anyone charges today.</p>`;
}

/* ---------- 3. See all the data ---------- */
function fillData() {
  const el = document.getElementById("fly-data-body");
  if (!el || !A || el.dataset.done) return;
  el.dataset.done = 1;
  const T = A.totals, M = A.meta, as = M.assumptions;
  const hub = (i) => A.hubs[i].name;
  const tierName = {A: "A · busiest", B: "B", C: "C · pooled"};
  const hw = (h) => A.periods.map((p) => h[p[3]] ? `${h[p[3]]}` : "–").join(" / ");
  el.innerHTML = `
    <section><h3>The network</h3>
      <div class="tiles">
        <div class="tile"><span class="small muted">Hubs</span><b class="tnum">${T.hubs}</b><span class="small">8 on CTA stations, 2 with no L</span></div>
        <div class="tile"><span class="small muted">Routes</span><b class="tnum">${T.links}</b><span class="small">31 across town + 2 Loop–airport</span></div>
        <div class="tile"><span class="small muted">Flights a weekday</span><b class="tnum">${num(T.flights)}</b><span class="small">${num(T.seats)} seats</span></div>
        <div class="tile"><span class="small muted">Aircraft</span><b class="tnum">${T.fleet_spare}</b><span class="small">6 seats each, spares included</span></div></div>
      <p>${esc(M.service)}</p>
      <p>${esc(M.link_rules)}</p></section>
    <section><h3>Hubs</h3><div class="tscroll"><table><thead><tr><th>Hub</th><th>Where</th><th class="n">Landing pads</th><th class="n">Flights a day</th><th>Routes</th></tr></thead><tbody>
      ${A.hubs.map((h) => `<tr><td>${esc(h.name)}</td><td>${esc(h.site)}</td><td class="n">${h.pads}</td><td class="n">${h.flights_day}</td><td>${h.links.join(", ")}</td></tr>`).join("")}</tbody></table></div></section>
    <section><h3>Routes and timetable</h3>
      <p>Minutes between flights, each way: ${A.periods.map((p) => `${p[0]} ${p[1]}–${p[2]}`).join(" / ")}. Busier routes fly more often; C routes are pooled (two hubs share a flight that stops on demand) and don't fly in the evening.</p>
      <div class="tscroll"><table><thead><tr><th>Route</th><th>Between</th><th>Tier</th><th class="n">km</th><th class="n">Flight</th><th>Every (min)</th><th class="n">Flights a day</th><th class="n">Fare target</th></tr></thead><tbody>
      ${A.links.map((l) => `<tr><td>${l.id}</td><td>${esc(hub(l.a))} – ${esc(hub(l.b))}</td><td>${tierName[l.tier]}</td><td class="n">${l.km}</td><td class="n">${l.block} min</td><td>${hw(l.headway)}</td><td class="n">${l.flights_day}</td><td class="n">${money(l.fare)}</td></tr>`).join("")}</tbody></table></div>
      <p><a href="data/drone_timetable.csv" download>Download the full weekday timetable (every departure, CSV)</a></p></section>
    <section><h3>How the trip times are worked out</h3>
      <p>${esc(M.method)}</p>
      <p>Flight time = ${as.taxi_climb_min} min to take off and land + the distance × ${as.detour} (routes bend around the Loop and over the lake) at ${as.speed_kmh} km/h. Check-in and boarding: ${as.hub_process} min. Waiting: half the time between flights.</p>
      <p>Trip times are neighborhood to neighborhood, like the rest of this site: "CTA to the hub" is the CTA time from your neighborhood's centre to the hub's neighborhood. The lines named beside the map are a real CTA route at 8 am (r5py, CTA's timetable).</p>
      <p>${esc(M.demand)}</p></section>
    <section><h3>The fare</h3>
      <p>${esc(M.fare)} The drone is aimed at people who would otherwise buy a car, so it isn't priced to compete with a $2.50 fare.</p>
      <ul>${M.references.map((r) => `<li>${esc(r)}</li>`).join("")}</ul></section>
    <section><h3>Still open</h3><ul>
      <li><b>Noise.</b> Each neighborhood under a route would set a daily flight budget and quiet hours. The numbers aren't set yet.</li>
      <li><b>Who can afford it.</b> At these fares it helps people with some money to spend on time. Ideas: airport routes paying for cheaper community seats, reduced fares tied to CTA's programmes.</li>
      <li><b>Safety.</b> There's no data on a service that doesn't exist, so it never counts in your verdict.</li></ul>
      <p class="small muted">${esc(M.version)}.</p></section>`;
}

const dlg = document.getElementById("fly-data");
document.addEventListener("click", (e) => {
  if (e.target.closest("[data-fly-data]") && dlg) { fillData(); dlg.showModal(); }
  if (e.target.closest("[data-fly-close]") && dlg) dlg.close();
  const t = e.target.closest("[data-fly-trip]");
  if (t) {
    touched = t.dataset.flyTrip !== "yours";
    if (touched) { pick.from = 6; pick.to = 41; }   // Lake View -> Hyde Park: a classic trip across town
    renderAerial();
  }
});
if (dlg) dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });   // click outside closes

window.renderAerial = renderAerial;
d3.json("data/aerial.json").then((a) => { A = a; aix = new Map(a.ids.map((id, i) => [id, i])); renderAerial(); }).catch(() => {});
d3.json("data/aerial_legs.json").then((l) => { AL = l; renderAerial(); }).catch(() => {});   // optional
window.addEventListener("resize", () => { clearTimeout(renderAerial.t); renderAerial.t = setTimeout(renderAerial, 200); });
}
