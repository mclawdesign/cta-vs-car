// beyond.js: the "Other ways" page, after the verdict. The story compares the CTA with buying a car;
// here the same trip gets three more ways (Roger, 2026-12-11):
//   1. a SCOREBOARD: each way scores 0-100 on time, cost and safety, RELATIVE to the best and worst way in this
//      comparison, and an overall score weighted by the reader's "how much do you care" sliders (Roger, 2026-12-11:
//      not a time scale, because not everyone cares about time; and not stars).
//   2. MIX YOUR WEEK: split your trips a week between the ways, and compare the month's cost and time with a car.
// Ways and data:
//   bike       data/bike.json      (pipeline/build_bike.py: r5py bike minutes + miles, cyclist crashes along the route)
//   rideshare  data/rideshare.json (pipeline/build_rideshare.py: City of Chicago TNP trips, averages per area pair)
//   flight     NOT on this page any more: it has its own page, "A new idea" (renderFly below). NO data. Work in progress from Roger's CSI project "Coordinating the Connection": until its speeds and
//              timetable are designed, it uses placeholder targets (faster than a rideshare, priced a little under one).
//              It is drawn dashed, kept out of the best/worst range the others are scored on, and never counts in the verdict.
// main.js owns the trip and shares it through window.storyAPI (S below); it calls renderBeyond() from render().
{
const S = window.storyAPI;
const {week, modeRisk, mins, levelShort, pctRank, fine, esc, fmt, tripName, MODE} = S;

let bike = null, bikeIx = new Map(), ride = null, rideIx = new Map();
const mget = (data, ix, key, f, t) => { if (!data || !data[key]) return null; const i = ix.get(f), j = ix.get(t); return i == null || j == null ? null : data[key][i][j]; };

// Divvy prices, checked 2026-12-11 on divvybikes.com/pricing and divvybikes.com/pricing/annual
const DIVVY = {unlock: 1, perMin: 0.20, annual: 143.90, freeMin: 45, memberOver: 0.19,
  source: "Divvy, checked 11 Dec 2026: a single ride is $1 to unlock + $0.20 a minute on a classic bike; Annual is $143.90 a year, with the first 45 minutes of every classic ride included, then $0.19 a minute (divvybikes.com/pricing). E-bikes cost more."};
const DOCK_MIN = 5;   // our allowance to walk to a Divvy dock and from one at the other end (not measured)

// The flight ("A new idea" page) is WORK IN PROGRESS: placeholder starting targets the reader can move, not a model. Roger's expectation (2026-12-11): much faster
// than the CTA, faster than a rideshare, priced around a rideshare and ideally a little under it.
const AIR = {timeVsRide: 0.6,   // door to door, 60% of the rideshare's time
             costVsRide: 0.9};  // 90% of the rideshare's price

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

// lanes(): one row per way of making the trip, each with its parts in minutes, its price and its safety
function lanes() {
  const W = week();
  if (!W) return null;
  const T = W.T, f = S.selArea.id, t = S.destArea.id, R = modeRisk(), money = d3.format("$,.2f");
  const ctaP = d3.max([R.l, R.bus].filter(Boolean), (r) => r.p);
  const out = [
    {k: "cta", mode: "l", name: "CTA", segs: [{l: "walk, wait and ride", m: T.transit}], total: T.transit,
     costN: T.fare, cost: money(T.fare), costWhy: "fare", p: ctaP, safe: "reports on the CTA"},
    {k: "car", mode: "car", name: "Your own car", segs: [{l: "drive at rush hour", m: T.drive}, {l: "find parking", m: T.car - T.drive}], total: T.car,
     costN: W.perTrip, cost: money(W.perTrip), costWhy: "keeping, running and parking a car, per trip", p: R.car ? R.car.p : null, safe: "serious crashes on the drive"}
  ];
  const B = bikeTrip(f, t);
  out.push(B ? {k: "bike", mode: "bike", name: "Bike / Divvy", segs: [{l: "to and from a dock", m: DOCK_MIN}, {l: `ride ${d3.format(".1f")(B.miles)} mi`, m: B.min}],
                total: B.min + DOCK_MIN, costN: B.single, cost: money(B.single), costWhy: "Divvy single ride", p: B.p, safe: "crashes with cyclists on the route", B}
             : {k: "bike", mode: "bike", name: "Bike / Divvy", missing: bike ? "no bike route for this trip" : "bike data loading"});
  const Rd = rideTrip(f, t);
  out.push(Rd ? {k: "ride", mode: "ride", name: "Rideshare", segs: [{l: "ride (waiting for pickup not in the data)", m: Rd.min}], total: Rd.min,
                 costN: Rd.total, cost: money(Rd.total), costWhy: ride.meta && ride.meta.formula ? "Lyft rate card, before surge and tip" : "average with tip and fees",
                 p: R.car ? R.car.p : null, safe: "same roads as the car", Rd}
              : {k: "ride", mode: "ride", name: "Rideshare", missing: "rideshare data coming soon"});
  return {W, T, rows: out};
}

/* ---------- 1. the scoreboard ---------- */
// Each way gets a score from 0 to 100 on time, cost and safety. The scores are RELATIVE to this trip:
// the best of the real ways scores 100, the worst 0, the rest in between (lower minutes, dollars or risk = better).
// The overall score is the weighted average, using the reader's "how much do you care" sliders.
// The flight is scored against the same range (clamped to 0-100) but never sets it, because its numbers are placeholders.
const METRICS = [
  {k: "time", name: "Time", val: (r) => r.total, show: (r) => mins(r.total), why: (r) => r.segs.filter((s) => s.m > 0).map((s) => `${s.l} ${mins(s.m)}`).join(" · ")},
  {k: "cost", name: "Cost", val: (r) => r.costN, show: (r) => r.cost, why: (r) => r.costWhy},
  {k: "safety", name: "Safety", val: (r) => r.p, show: (r) => r.p == null ? "–" : `${levelShort(r.p)} for Chicago`, why: (r) => r.safe}
];
function scoreRows(L) {
  const real = L.rows.filter((r) => !r.missing && !r.spec), care = S.habits.care;
  METRICS.forEach((m) => {
    const v = real.map(m.val).filter((x) => x != null), lo = d3.min(v), hi = d3.max(v);
    L.rows.forEach((r) => {
      const x = r.missing ? null : m.val(r);
      r.sc = r.sc || {};
      r.sc[m.k] = x == null ? null : hi === lo ? 100 : Math.max(0, Math.min(100, 100 * (hi - x) / (hi - lo)));
    });
  });
  L.rows.forEach((r) => {
    const got = METRICS.filter((m) => r.sc[m.k] != null), w = d3.sum(got, (m) => care[m.k] ** 2);   // squared, like the verdict (1-5 slider: 1, 4, 9, 16, 25)
    // the flight gets no overall: with no safety data it would win just by skipping a test
    r.overall = r.missing || r.spec || !w ? null : d3.sum(got, (m) => care[m.k] ** 2 * r.sc[m.k]) / w;
  });
  // real ways by overall score, then the flight, then anything without data
  return [...real.sort((a, b) => b.overall - a.overall), ...L.rows.filter((r) => r.spec && !r.missing), ...L.rows.filter((r) => r.missing)];
}
function drawScores(L) {
  const el = document.getElementById("bey-score"), rows = scoreRows(L), care = S.habits.care;
  const best = rows[0];
  const bar = (v, color, spec) => `<span class="sbar${spec ? " spec" : ""}"><i style="width:${v == null ? 0 : v.toFixed(0)}%;${spec ? "" : `background:${color}`}"></i></span>`;
  const num = (v) => v == null ? "–" : Math.round(v);
  el.innerHTML = `
    <p class="lead">For what you care about, <b style="color:${MODE[best.mode].color}">${esc(best.name)}</b> scores highest on this trip.</p>
    <div class="scoreboard" role="table" aria-label="Scores out of 100 for each way of making this trip">
      <div class="scrow schead" role="row"><span role="columnheader"></span><span role="columnheader">Overall</span>
        ${METRICS.map((m) => `<span role="columnheader">${m.name}<small>you care ${care[m.k]}/5</small></span>`).join("")}</div>
      ${rows.map((r) => r.missing ? `<div class="scrow" role="row"><span class="sname" role="cell" style="color:${MODE[r.mode].color}">${esc(r.name)}</span><span class="leg" role="cell">${esc(r.missing)}</span></div>` : `
      <div class="scrow${r.spec ? " specrow" : ""}" role="row">
        <span class="sname" role="cell" style="color:${MODE[r.mode].color}">${esc(r.name)}${r.spec ? `<small class="wip">Work in progress</small>` : ""}</span>
        <span class="scell overall" role="cell" data-k="Overall"><b class="tnum">${num(r.overall)}</b>${bar(r.overall, MODE[r.mode].color, r.spec)}</span>
        ${METRICS.map((m) => `<span class="scell" role="cell" data-k="${m.name}"><b class="tnum">${num(r.sc[m.k])}</b>${bar(r.sc[m.k], MODE[r.mode].color, r.spec)}
          <span class="sval">${esc(m.show(r))}</span><span class="leg">${esc(m.why(r) || "")}</span></span>`).join("")}
      </div>`).join("")}
    </div>
    <p class="note">Scores out of 100 compare these ways on this trip only: the best scores 100 and the worst 0 on each. Change how much you care on the About you page and the overall score and order change.</p>`;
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
              air: get("air") && get("air").costN != null ? mix.air * get("air").costN : 0};
  const mixWeek = d3.sum(Object.values(wk)), carWeek = W.car;
  const tMix = ctaK * T.transit + d3.sum(ways, (r) => mix[r.k] * r.total), tCar = n * T.car;
  const month = (w) => w * 52 / 12;
  const hm = (m) => m < 60 ? `${Math.round(m)} min` : `${Math.floor(m / 60)} h ${Math.round(m % 60)} min`;

  const step = (r) => `<div class="mixrow"><span class="lane" style="color:${MODE[r.mode].color}">${r.name}${r.spec ? ' <span class="leg">work in progress</span>' : ""}</span>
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
    ${mix.air > 0 ? `<p class="note">The flight is a work-in-progress idea with placeholder numbers, not something you can buy today.</p>` : ""}`;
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
  renderFly();
  const head = document.getElementById("bey-head");
  if (!head) return;
  const L = lanes();
  const lead = document.getElementById("bey-lead"), fine0 = document.getElementById("bey-fine");
  if (!L) { lead.textContent = "Pick a start and a destination first."; document.getElementById("bey-score").innerHTML = ""; document.getElementById("bey-mix").innerHTML = ""; fine0.innerHTML = ""; return; }
  head.textContent = S.lastMyth === "depends" ? "Can't decide? You don't have to pick just one." : "Two isn't the only choice.";
  lead.innerHTML = `${tripName()}. The same trip, more ways. Each way scores out of 100 on time, cost and safety.`;
  drawScores(L);
  drawMix(L);
  const B = L.rows.find((r) => r.k === "bike" && r.B), Rd = L.rows.find((r) => r.k === "ride" && r.Rd);
  fine0.innerHTML = fine("What these numbers leave out", `<ul>
    <li><b>Safety</b> words compare each way with the rest of Chicago's trips of the same kind, not with each other: reports, crashes and rideshare roads measure different things. Low is better.</li>
    ${B ? `<li><b>Bike</b>: riding at ${(bike.meta && bike.meta.speed_kmh) || 14.3} km/h (the typical Divvy member's speed on weekday mornings, from Divvy's trip data) on calmer roads, plus ${DOCK_MIN} minutes we add for reaching a Divvy dock. Winter, snow and rain aren't counted. ${B.B.a ? `Along this route, ${fmt(B.B.a.severe)} crash${B.B.a.severe === 1 ? "" : "es"} between a vehicle and a cyclist killed or badly hurt someone in the last three years (police reports, Dec 2023 to Nov 2026, within 30 m). ` : ""}Chicago doesn't count how far people cycle, so this is a count, not a rate per rider.</li>
      <li>${esc(DIVVY.source)}</li>` : ""}
    ${Rd && ride.meta && ride.meta.formula ? `<li><b>Rideshare</b>: priced with Lyft's published Chicago rate card ($1.77 + $0.81 a mile + $0.29 a minute + $2.65 service fee + $0.65 City fee, lyft.com/pricing/CHI, checked 11 Dec 2026), on the car's route and rush-hour driving time. Surge pricing, tips, airport surcharges and waiting for a pickup aren't included, so real trips often cost more. Safety uses the car's crash rate: same roads.</li>` : ""}
    ${Rd && !(ride.meta && ride.meta.formula) ? `<li><b>Rideshare</b>: the average real trip between these two neighborhoods on weekday mornings (${esc((ride.meta && ride.meta.window) || "")}), City of Chicago data. The City rounds fares to $2.50 and tips to $1. Waiting for a pickup isn't recorded.${Rd.Rd.est ? " Few trips go between these two areas, so this one is estimated from the city-wide price per mile." : ""} Safety uses the car's crash rate: same roads.</li>` : ""}

    <li><b>Scores</b>: for each of time, cost and safety, the best of CTA, car, bike and rideshare on this trip scores 100 and the worst scores 0; the rest sit in between. The overall score weights the three by how much you care about each (About you page), squared like the verdict, so a 5 counts 25 times as much as a 1. A score only compares these ways on this trip; it isn't a grade for the city.</li>
    <li><b>Mix your week</b>: CTA fares stop at the 7-day pass; Divvy uses single rides or an Annual membership, whichever is cheaper; the car's month includes owning it, so it costs the same however few trips you drive.</li></ul>`);
}

/* ---------- the "A new idea" page: low-altitude flight (work in progress) ---------- */
// Roger's CSI project "Coordinating the Connection": passenger drones between hubs built on CTA stations,
// with each neighborhood under a route setting its own rules. Nothing here is measured. The reader moves two
// sliders (how fast and how pricey, compared with a rideshare on the same trip) and sees where a flight would land.
const fly = {timeVsRide: AIR.timeVsRide, costVsRide: AIR.costVsRide};
function renderFly() {
  const el = document.getElementById("fly-try");
  if (!el) return;
  const W = week();
  if (!W) { el.innerHTML = `<p class="lead">Pick a start and a destination first, and the flight is priced for your trip.</p>`; return; }
  const T = W.T, Rd = rideTrip(S.selArea.id, S.destArea.id);
  if (!Rd) { el.innerHTML = `<p class="lead">The rideshare prices are still loading.</p>`; return; }
  const ft = Math.max(5, Math.round(Rd.min * fly.timeVsRide)), fc = Rd.total * fly.costVsRide, money = d3.format("$,.2f");
  const rows = [
    {name: "CTA", mode: "l", t: T.transit, c: T.fare},
    {name: "Your own car", mode: "car", t: T.car, c: W.perTrip},
    {name: "Rideshare", mode: "ride", t: Rd.min, c: Rd.total},
    {name: "Low-altitude flight", mode: "air", t: ft, c: fc, spec: true}];
  const tMax = d3.max(rows, (r) => r.t), cMax = d3.max(rows, (r) => r.c);
  const bar = (r, v, max, txt) => `<div class="mbar"><span style="color:${MODE[r.mode].color}">${r.name}</span><span class="track"><i style="width:${(100 * v / max).toFixed(1)}%;${r.spec ? "background:repeating-linear-gradient(45deg,var(--ink-2) 0 2px,transparent 2px 6px);outline:1px dashed var(--ink-2)" : `background:${MODE[r.mode].color}`}"></i></span><b class="tnum">${txt}</b></div>`;
  const saved = T.transit - ft;
  el.innerHTML = `
    <p class="lead">${tripName()}, priced against a rideshare on the same trip. Move the sliders: these are targets to design for, not facts.</p>
    <div class="flyctl">
      <label><span>Door-to-door time: <b>${Math.round(fly.timeVsRide * 100)}%</b> of a rideshare's</span>
        <input type="range" min="30" max="100" step="5" value="${Math.round(fly.timeVsRide * 100)}" data-fly="timeVsRide" aria-label="Flight time as a share of the rideshare's time"></label>
      <label><span>Fare: <b>${Math.round(fly.costVsRide * 100)}%</b> of a rideshare's</span>
        <input type="range" min="40" max="200" step="5" value="${Math.round(fly.costVsRide * 100)}" data-fly="costVsRide" aria-label="Flight fare as a share of the rideshare's price"></label>
    </div>
    <div class="mbars"><p class="leg">Each way, door to door</p>${rows.map((r) => bar(r, r.t, tMax, mins(r.t))).join("")}
      <p class="leg">One-way price</p>${rows.map((r) => bar(r, r.c, cMax, money(r.c))).join("")}</div>
    <p class="big mixsay">At these settings a flight saves ${mins(Math.max(0, saved))} compared with the CTA and costs ${money(fc - T.fare)} more, ${fc < Rd.total ? `${money(Rd.total - fc)} less than a rideshare` : `${money(fc - Rd.total)} more than a rideshare`}.</p>
    <p class="note">${fc > Rd.total ? "Priced above a rideshare, most people would just call a car: the design has to bring the fare down." : "Under a rideshare's price is the goal: pooled seats and hubs on stations the city already owns are how the design tries to get there."}</p>`;
  el.oninput = (e) => {
    const s = e.target.closest("[data-fly]");
    if (!s) return;
    fly[s.dataset.fly] = +s.value / 100;
    const keep = s.dataset.fly;
    renderFly();
    el.querySelector(`[data-fly="${keep}"]`).focus();
  };
}
window.renderFly = renderFly;

// bike and rideshare load on their own; a missing file just leaves its lane empty
d3.json("data/bike.json").then((b) => { bike = b; bikeIx = new Map(b.ids.map((id, i) => [id, i])); renderBeyond(); }).catch(() => {});
d3.json("data/rideshare.json").then((r) => { ride = r; rideIx = new Map(r.ids.map((id, i) => [id, i])); renderBeyond(); }).catch(() => {});
window.addEventListener("resize", () => { clearTimeout(renderBeyond.t); renderBeyond.t = setTimeout(renderBeyond, 200); });
}
