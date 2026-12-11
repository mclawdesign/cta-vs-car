// beyond.js: the "Other ways" page, after the verdict. The story compares the CTA with buying a car;
// here the same trip gets three more ways (Roger, 2026-12-11):
//   1. a RACE: one lane per way, each bar split into its parts (walk to a dock, ride, park ...). Press Play.
//   2. MIX YOUR WEEK: split your trips a week between the ways, and compare the month's cost and time with a car.
// Ways and data:
//   bike       data/bike.json      (pipeline/build_bike.py: r5py bike minutes + miles, cyclist crashes along the route)
//   rideshare  data/rideshare.json (pipeline/build_rideshare.py: City of Chicago TNP trips, averages per area pair)
//   aerial     NO data. A speculative 2035 link between the hubs of Roger's CSI project "Coordinating the Connection".
//              Every number is an assumption, it is drawn dashed, and it never counts in the verdict.
// main.js owns the trip and shares it through window.storyAPI (S below); it calls renderBeyond() from render().
{
const S = window.storyAPI;
const {week, modeRisk, odGet, metres, mins, levelShort, pctRank, fine, esc, fmt, tripName, MODE} = S;

let bike = null, bikeIx = new Map(), ride = null, rideIx = new Map();
const mget = (data, ix, key, f, t) => { if (!data || !data[key]) return null; const i = ix.get(f), j = ix.get(t); return i == null || j == null ? null : data[key][i][j]; };

// Divvy prices, checked 2026-12-11 on divvybikes.com/pricing and divvybikes.com/pricing/annual
const DIVVY = {unlock: 1, perMin: 0.20, annual: 143.90, freeMin: 45, memberOver: 0.19,
  source: "Divvy, checked 11 Dec 2026: a single ride is $1 to unlock + $0.20 a minute on a classic bike; Annual is $143.90 a year, with the first 45 minutes of every classic ride included, then $0.19 a minute (divvybikes.com/pricing). E-bikes cost more."};
const DOCK_MIN = 5;   // our allowance to walk to a Divvy dock and from one at the other end (not measured)

// The aerial link: hubs on CSI's candidate stations, and assumed numbers (all from CSI's placeholders or ours)
const AIR = {
  hubs: [{id: 41020, name: "Logan Square", area: 22, lonlat: [-87.708541, 41.929728]},
         {id: 41320, name: "Belmont", area: 6, lonlat: [-87.65338, 41.939751]},
         {id: 41400, name: "Roosevelt", area: 33, lonlat: [-87.627402, 41.867368]}],
  mph: 100,        // assumed average speed, take-off to landing
  board: 10,       // minutes at the hub: check in, wait (CSI's wait cap is 6), board
  fare: 50,        // CSI's illustrative $40 to $60 a passenger, middle
  walkMpm: 80      // walking 80 m a minute (about 3 mph), for a hub in your own neighborhood
};

function bikeTrip(f, t) {
  const min = mget(bike, bikeIx, "bike", f, t);
  if (min == null) return null;
  const n = S.habits.trips, single = DIVVY.unlock + DIVVY.perMin * min;
  const a = (bike.along || {})[`${f}-${t}`] || null;
  const vals = Object.values(bike.along || {}).map((r) => r.severe_per_mile_yr);
  return {min, miles: mget(bike, bikeIx, "bike_miles", f, t), single,
          memberTrip: Math.max(0, min - DIVVY.freeMin) * DIVVY.memberOver,
          a, p: a && a.severe_per_mile_yr != null ? pctRank(vals, a.severe_per_mile_yr) : null};
}
// a week of k bike trips: single rides, or an Annual membership if that's cheaper
const bikeWeek = (B, k) => k ? Math.min(k * B.single, DIVVY.annual / 52 + k * B.memberTrip) : 0;

function rideTrip(f, t) {
  const min = mget(ride, rideIx, "minutes", f, t), total = mget(ride, rideIx, "total", f, t);
  if (min == null || total == null) return null;
  return {min, total, n: mget(ride, rideIx, "n", f, t), est: !!mget(ride, rideIx, "estimated", f, t)};
}

// airTrip(): CTA to the hub nearest your start, fly to the hub nearest your destination, CTA on from there
function airTrip(T) {
  if (!S.startPt || !S.destPt) return null;
  const near = (p) => AIR.hubs.reduce((b, h) => metres(p, h.lonlat) < metres(p, b.lonlat) ? h : b);
  const h1 = near(S.startPt.lonlat), h2 = near(S.destPt.lonlat);
  if (h1 === h2) return {none: true, hub: h1};
  // to or from a hub in your own neighborhood you walk; otherwise you take the CTA there
  const leg = (fromArea, toArea, p, h) => fromArea === toArea ? Math.round(metres(p, h.lonlat) / AIR.walkMpm) : odGet("transit", fromArea, toArea);
  const access = leg(S.selArea.id, h1.area, S.startPt.lonlat, h1), egress = leg(h2.area, S.destArea.id, S.destPt.lonlat, h2);
  if (access == null || egress == null) return null;
  const fly = Math.round(metres(h1.lonlat, h2.lonlat) / 1609.344 / AIR.mph * 60);
  return {h1, h2, access, egress, fly, total: access + AIR.board + fly + egress, cost: AIR.fare + T.fare};
}

// lanes(): one row per way of making the trip, each with its parts in minutes, its price and its safety
function lanes() {
  const W = week();
  if (!W) return null;
  const T = W.T, f = S.selArea.id, t = S.destArea.id, R = modeRisk(), money = d3.format("$,.2f");
  const lv = (p) => p == null ? "no data" : levelShort(p);
  const ctaP = d3.max([R.l, R.bus].filter(Boolean), (r) => r.p);
  const out = [
    {k: "cta", mode: "l", name: "CTA", segs: [{l: "walk, wait and ride", m: T.transit}], total: T.transit,
     cost: money(T.fare), costWhy: "fare", safe: `${lv(ctaP)} · reports`},
    {k: "car", mode: "car", name: "Your own car", segs: [{l: "drive at rush hour", m: T.drive}, {l: "find parking", m: T.car - T.drive}], total: T.car,
     cost: money(W.perTrip), costWhy: "owning, running and parking, per trip", safe: `${lv(R.car && R.car.p)} · serious crashes`}
  ];
  const B = bikeTrip(f, t);
  out.push(B ? {k: "bike", mode: "bike", name: "Bike / Divvy", segs: [{l: "to and from a dock", m: DOCK_MIN}, {l: `ride ${d3.format(".1f")(B.miles)} mi`, m: B.min}],
                total: B.min + DOCK_MIN, cost: money(B.single), costWhy: "Divvy single ride", safe: `${lv(B.p)} · crashes with cyclists`, B}
             : {k: "bike", mode: "bike", name: "Bike / Divvy", missing: bike ? "no bike route for this trip" : "bike data loading"});
  const Rd = rideTrip(f, t);
  out.push(Rd ? {k: "ride", mode: "ride", name: "Rideshare", segs: [{l: "ride (waiting for pickup not in the data)", m: Rd.min}], total: Rd.min,
                 cost: money(Rd.total), costWhy: ride.meta && ride.meta.formula ? "Lyft rate card, before surge and tip" : "average with tip and fees", safe: `${lv(R.car && R.car.p)} · same roads as a car`, Rd}
              : {k: "ride", mode: "ride", name: "Rideshare", missing: "rideshare data coming soon"});
  const A = airTrip(T);
  out.push(A && !A.none ? {k: "air", mode: "air", name: "2035 flight", spec: true,
      segs: [{l: `to ${A.h1.name} hub`, m: A.access}, {l: "board", m: AIR.board}, {l: `fly to ${A.h2.name}`, m: A.fly}, {l: "on to your door", m: A.egress}],
      total: A.total, cost: money(A.cost), costWhy: "assumed fare + CTA", safe: "unknown · no data", A}
    : {k: "air", mode: "air", name: "2035 flight", spec: true, missing: A && A.none ? `both ends are closest to the same hub (${A.hub.name}), so no flight` : "pick a trip first"});
  return {W, T, rows: out};
}

/* ---------- 1. the race ---------- */
function drawRace(L) {
  const el = document.getElementById("bey-race");
  el.innerHTML = "";
  const rows = L.rows, ok = rows.filter((r) => !r.missing);
  const width = Math.max(320, el.clientWidth || 720), labelW = width < 560 ? 96 : 150, rowH = 66, top = 34;
  const max = d3.max(ok, (r) => r.total) || 60;
  const x = d3.scaleLinear().domain([0, max]).range([labelW, width - (width < 560 ? 80 : 150)]);
  const svg = d3.select(el).append("svg").attr("viewBox", `0 0 ${width} ${top + rows.length * rowH + 8}`).attr("width", "100%")
    .attr("role", "img").attr("aria-label", "Door-to-door minutes for each way of making this trip: " + ok.map((r) => `${r.name} ${mins(r.total)}`).join(", "));
  // hatching for the speculative lane
  svg.append("defs").append("pattern").attr("id", "hatch").attr("width", 6).attr("height", 6).attr("patternUnits", "userSpaceOnUse")
    .attr("patternTransform", "rotate(45)").append("line").attr("x1", 0).attr("y1", 0).attr("x2", 0).attr("y2", 6)
    .attr("stroke", MODE.air.color).attr("stroke-width", 2);
  // minute ticks
  const ticks = x.ticks(width < 560 ? 4 : 6);
  svg.append("g").selectAll("text").data(ticks).join("text").attr("class", "leg").attr("x", (d) => x(d)).attr("y", 14).attr("text-anchor", "middle").text((d) => d + " min");
  svg.append("g").selectAll("line").data(ticks).join("line").attr("x1", (d) => x(d)).attr("x2", (d) => x(d)).attr("y1", 20).attr("y2", top + rows.length * rowH)
    .attr("stroke", "var(--line)");
  const clock = svg.append("text").attr("class", "leg raceclock").attr("x", width).attr("y", 14).attr("text-anchor", "end").text("");

  const g = svg.append("g").selectAll("g").data(rows).join("g").attr("transform", (d, i) => `translate(0,${top + i * rowH})`);
  g.append("text").attr("class", "lane").attr("x", 0).attr("y", 22).attr("fill", (d) => MODE[d.mode].color).text((d) => d.name);
  g.filter((d) => d.spec).append("text").attr("class", "leg").attr("x", 0).attr("y", 40).text("speculative");
  g.filter((d) => d.missing).append("text").attr("class", "leg").attr("x", labelW).attr("y", 22).text((d) => d.missing);
  const lane = g.filter((d) => !d.missing);
  // each part of the trip is one block; the parts alternate full and lighter colour so you can tell them apart
  lane.each(function (d) {
    let at = 0;
    d.parts = d.segs.map((s, i) => { const p = {...s, from: at, i}; at += s.m; return p; });
  });
  lane.selectAll("rect").data((d) => d.parts.map((p) => ({...p, d}))).join("rect")
    .attr("x", (p) => x(p.from)).attr("y", 8).attr("height", 22).attr("width", (p) => Math.max(1, x(p.from + p.m) - x(p.from) - 1))
    .attr("fill", (p) => p.d.spec ? "url(#hatch)" : MODE[p.d.mode].color).attr("fill-opacity", (p) => p.d.spec ? 1 : p.i % 2 ? 0.5 : 1)
    .attr("stroke", (p) => p.d.spec ? MODE.air.color : "none").attr("stroke-dasharray", (p) => p.d.spec ? "4 3" : null)
    .append("title").text((p) => `${p.l}: ${mins(p.m)}`);
  // the parts in words, under the bar
  lane.append("text").attr("class", "leg").attr("x", labelW).attr("y", 46)
    .text((d) => d.segs.filter((s) => s.m > 0).map((s) => `${s.l} ${mins(s.m)}`).join(" · "));
  // the finish: minutes, price, safety
  const fin = lane.append("text").attr("class", "fin").attr("x", (d) => x(d.total) + 8).attr("y", 24);
  fin.append("tspan").attr("class", "tnum").text((d) => mins(d.total));
  fin.append("tspan").attr("class", "leg").attr("x", (d) => x(d.total) + 8).attr("dy", 16).text((d) => `${d.cost} · ${d.costWhy}`);
  fin.append("tspan").attr("class", "leg").attr("x", (d) => x(d.total) + 8).attr("dy", 14).text((d) => `safety: ${d.safe}`);
  // the runners: one dot per lane, at the start until Play
  const dot = lane.append("circle").attr("class", "runner").attr("cx", labelW).attr("cy", 19).attr("r", 7)
    .attr("fill", (d) => d.spec ? "#000" : MODE[d.mode].color).attr("stroke", (d) => d.spec ? MODE.air.color : "#000").attr("stroke-width", 2);

  const btn = document.createElement("button");
  btn.type = "button"; btn.className = "btn playbtn"; btn.textContent = "▶ Play the race";
  el.prepend(btn);
  btn.onclick = () => {
    const reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
    const dur = reduce ? 0 : 5000;   // the slowest lane takes 5 seconds; the rest finish in proportion
    dot.interrupt().attr("cx", labelW)
      .transition().duration((d) => dur * d.total / max).ease(d3.easeLinear).attr("cx", (d) => x(d.total));
    if (reduce) { clock.text(`all in by ${mins(max)}`); return; }
    const t0 = d3.now();
    const tm = d3.timer(() => {
      const e = Math.min(1, (d3.now() - t0) / dur);
      clock.text(`minute ${Math.round(e * max)}`);
      if (e >= 1) { tm.stop(); clock.text(`first in: ${ok.reduce((a, b) => a.total <= b.total ? a : b).name}`); }
    });
  };
}

/* ---------- 2. mix your week ---------- */
let mix = null;   // trips a week by each way, besides the CTA (which takes the rest)
function drawMix(L) {
  const el = document.getElementById("bey-mix");
  const n = S.habits.trips, T = L.T, W = L.W, P = S.meta.prices || {};
  const ways = L.rows.filter((r) => !r.missing && r.k !== "cta" && r.k !== "car");
  if (!mix || mix.n !== n) mix = {n, bike: 0, ride: 0, air: 0};
  ways.forEach((r) => { mix[r.k] = mix[r.k] || 0; });
  const used = d3.sum(ways, (r) => mix[r.k]), ctaK = n - used;
  const get = (k) => L.rows.find((r) => r.k === k);
  // a week of the mix: CTA fares capped at a 7-day pass, Divvy single rides or Annual, rideshare averages, flights
  const wk = {cta: Math.min(ctaK * T.fare, P.pass_7day || 20),
              bike: get("bike") && get("bike").B ? bikeWeek(get("bike").B, mix.bike) : 0,
              ride: get("ride") && get("ride").Rd ? mix.ride * get("ride").Rd.total : 0,
              air: get("air") && get("air").A ? mix.air * get("air").A.cost : 0};
  const mixWeek = d3.sum(Object.values(wk)), carWeek = W.car;
  const tMix = ctaK * T.transit + d3.sum(ways, (r) => mix[r.k] * r.total), tCar = n * T.car;
  const month = (w) => w * 52 / 12;
  const hm = (m) => m < 60 ? `${Math.round(m)} min` : `${Math.floor(m / 60)} h ${Math.round(m % 60)} min`;

  const step = (r) => `<div class="mixrow"><span class="lane" style="color:${MODE[r.mode].color}">${r.name}${r.spec ? ' <span class="leg">speculative</span>' : ""}</span>
      <span class="stepper"><button type="button" data-mix="${r.k}" data-d="-1" aria-label="One fewer ${r.name} trip"${mix[r.k] ? "" : " disabled"}>−</button>
      <b class="tnum" aria-live="polite">${mix[r.k]}</b>
      <button type="button" data-mix="${r.k}" data-d="1" aria-label="One more ${r.name} trip"${ctaK ? "" : " disabled"}>+</button></span>
      <span class="leg">${mix[r.k] ? `${d3.format("$,.0f")(month(wk[r.k]))} a month` : ""}</span></div>`;
  const bar = (label, v, max, color, txt, dashed) => `<div class="mbar"><span>${label}</span><span class="track"><i style="width:${(100 * v / max).toFixed(1)}%;background:${color}${dashed ? ";outline:1px dashed var(--ink-2)" : ""}"></i></span><b class="tnum">${txt}</b></div>`;
  const mMax = Math.max(month(mixWeek), month(carWeek)), tMax = Math.max(tMix, tCar);
  const save = month(carWeek) - month(mixWeek), dt = tMix - tCar;
  el.innerHTML = `
    <div class="mixrow head"><span class="lane" style="color:${MODE.l.color}">CTA</span><span class="stepper"><b class="tnum">${ctaK}</b></span><span class="leg">the rest of your ${n} trips</span></div>
    ${ways.map(step).join("")}
    <div class="presets"><span class="leg">Try:</span>
      ${get("ride") && get("ride").Rd ? `<button type="button" class="chipbtn" data-preset="night">2 rideshares at night</button>` : ""}
      ${get("bike") && get("bike").B ? `<button type="button" class="chipbtn" data-preset="summer">Bike half (summer)</button>` : ""}
      <button type="button" class="chipbtn" data-preset="cta">All CTA</button></div>
    <div class="mbars">
      <p class="leg">A month</p>
      ${bar("Your mix", month(mixWeek), mMax, MODE.l.color, d3.format("$,.0f")(month(mixWeek)), mix.air > 0)}
      ${bar("Own a car", month(carWeek), mMax, MODE.car.color, d3.format("$,.0f")(month(carWeek)))}
      <p class="leg">Travel time a week</p>
      ${bar("Your mix", tMix, tMax, MODE.l.color, hm(tMix), mix.air > 0)}
      ${bar("Own a car", tCar, tMax, MODE.car.color, hm(tCar))}
    </div>
    <p class="big mixsay">${save >= 0 ? `Your mix costs ${d3.format("$,.0f")(save)} a month less than owning a car` : `Your mix costs ${d3.format("$,.0f")(-save)} a month more than owning a car`}${Math.abs(dt) < 5 ? ", in about the same time." : dt > 0 ? `, and takes ${hm(dt)} longer a week.` : `, and saves ${hm(-dt)} a week.`}</p>
    ${mix.air > 0 ? `<p class="note">The flight is a 2035 idea with assumed numbers, not something you can buy today.</p>` : ""}`;
  el.onclick = (e) => {
    const b = e.target.closest("[data-mix]"), p = e.target.closest("[data-preset]");
    if (b) { mix[b.dataset.mix] = Math.max(0, mix[b.dataset.mix] + +b.dataset.d); }
    else if (p) {
      mix.bike = mix.ride = mix.air = 0;
      if (p.dataset.preset === "night") mix.ride = Math.min(2, n);
      if (p.dataset.preset === "summer") mix.bike = Math.floor(n / 2);
    } else return;
    drawMix(L);
  };
}

/* ---------- the page ---------- */
window.renderBeyond = renderBeyond;
function renderBeyond() {
  const head = document.getElementById("bey-head");
  if (!head) return;
  const L = lanes();
  const lead = document.getElementById("bey-lead"), fine0 = document.getElementById("bey-fine");
  if (!L) { lead.textContent = "Pick a start and a destination first."; document.getElementById("bey-race").innerHTML = ""; document.getElementById("bey-mix").innerHTML = ""; fine0.innerHTML = ""; return; }
  head.textContent = S.lastMyth === "depends" ? "Can't decide? You don't have to pick just one." : "Two isn't the only choice.";
  lead.innerHTML = `${tripName()}. The same trip, more ways. Each bar is door to door, split into its parts; the price is one way.`;
  drawRace(L);
  drawMix(L);
  const B = L.rows.find((r) => r.k === "bike" && r.B), Rd = L.rows.find((r) => r.k === "ride" && r.Rd), A = L.rows.find((r) => r.k === "air" && r.A);
  fine0.innerHTML = fine("What these numbers leave out", `<ul>
    <li><b>Safety</b> words compare each way with the rest of Chicago's trips of the same kind, not with each other: reports, crashes and rideshare roads measure different things. Low is better.</li>
    ${B ? `<li><b>Bike</b>: riding at ${(bike.meta && bike.meta.speed_kmh) || 14.3} km/h (the typical Divvy member's speed on weekday mornings, from Divvy's trip data) on calmer roads, plus ${DOCK_MIN} minutes we add for reaching a Divvy dock. Winter, snow and rain aren't counted. ${B.B.a ? `Along this route, ${fmt(B.B.a.severe)} crash${B.B.a.severe === 1 ? "" : "es"} between a vehicle and a cyclist killed or badly hurt someone in the last three years (police reports, Dec 2023 to Nov 2026, within 30 m). ` : ""}Chicago doesn't count how far people cycle, so this is a count, not a rate per rider.</li>
      <li>${esc(DIVVY.source)}</li>` : ""}
    ${Rd && ride.meta && ride.meta.formula ? `<li><b>Rideshare</b>: priced with Lyft's published Chicago rate card ($1.77 + $0.81 a mile + $0.29 a minute + $2.65 service fee + $0.65 City fee, lyft.com/pricing/CHI, checked 11 Dec 2026), on the car's route and rush-hour driving time. Surge pricing, tips, airport surcharges and waiting for a pickup aren't included, so real trips often cost more. Safety uses the car's crash rate: same roads.</li>` : ""}
    ${Rd && !(ride.meta && ride.meta.formula) ? `<li><b>Rideshare</b>: the average real trip between these two neighborhoods on weekday mornings (${esc((ride.meta && ride.meta.window) || "")}), City of Chicago data. The City rounds fares to $2.50 and tips to $1. Waiting for a pickup isn't recorded.${Rd.Rd.est ? " Few trips go between these two areas, so this one is estimated from the city-wide price per mile." : ""} Safety uses the car's crash rate: same roads.</li>` : ""}
    <li><b>2035 flight</b>: not real. It comes from my Complex Systems Innovation project, "Coordinating the Connection": passenger drones between hubs on CTA stations (${AIR.hubs.map((h) => h.name).join(", ")}). We assume ${AIR.mph} mph, ${AIR.board} minutes to board, and a $${AIR.fare} fare (the middle of that project's illustrative $40 to $60), plus the CTA to and from the hubs. It never counts in the verdict.</li>
    <li><b>Mix your week</b>: CTA fares stop at the 7-day pass; Divvy uses single rides or an Annual membership, whichever is cheaper; the car's month includes owning it, so it costs the same however few trips you drive.</li></ul>`);
}

// bike and rideshare load on their own; a missing file just leaves its lane empty
d3.json("data/bike.json").then((b) => { bike = b; bikeIx = new Map(b.ids.map((id, i) => [id, i])); renderBeyond(); }).catch(() => {});
d3.json("data/rideshare.json").then((r) => { ride = r; rideIx = new Map(r.ids.map((id, i) => [id, i])); renderBeyond(); }).catch(() => {});
window.addEventListener("resize", () => { clearTimeout(renderBeyond.t); renderBeyond.t = setTimeout(renderBeyond, 200); });
}
