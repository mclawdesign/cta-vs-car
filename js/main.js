// main.js: everything the page does, in four parts
//   1. load data/stations.json + data/meta.json (precomputed by pipeline/build_cards.py)
//   2. drawMap(): draw every L station as a dot with D3 (same function for the story map and the explore map)
//   3. safetyCard() / pendingCard(): turn ONE station record into card HTML
//   4. Scrollama: when a .step scrolls into view, change storyMode and redraw the map for that card
// The whole file is wrapped in { } so its variables don't leak into the page.
{
// CTA line colours, brightened a little so they read on black
const LINE_COLOR = {Red:"#e0263f", Blue:"#1fb0e8", Brown:"#a8754f", Green:"#1fbf5a", Orange:"#ff6a3d", Pink:"#f08fb6", Purple:"#8e6fd6", Yellow:"#f9e300"};
// esc(): make text from the data safe to put inside HTML (a station name can't break the page)
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const pct = (x) => x == null ? "–" : Math.round(x * 100) + "%";
const fmt = d3.format(",");
const label = (s) => `${s.name} (${s.lines.join(", ") || "L"})`;

// App state: the data, the station the user picked, and which card/layer each map is showing
let stations = [], meta = {}, byId = new Map(), byLabel = new Map();
let selected = null, storyMode = "pick", exMode = "rate";

function store(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
function recall(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }

/* ---------- map ---------- */
// drawMap(el, mode): el = the <div> to draw in, mode = which card is on screen
//   "pick"            dots coloured by line
//   "safety"/"incidents"/"person"  dots sized by a safety number (sqrt scale, so AREA ~ value)
//   "cost"/"time"/... dots dimmed, only the chosen station stands out
function drawMap(el, mode) {
  const W = el.clientWidth, H = el.clientHeight;
  if (!W || !H) return;
  const pad = W < 520 ? 14 : 28;
  // Projection: turns [longitude, latitude] into [x, y] pixels, fitted so all stations fill the box
  const proj = d3.geoMercator().fitExtent([[pad, pad], [W - pad, H - pad]],
    {type: "MultiPoint", coordinates: stations.map((d) => d.lonlat)});
  const sized = ["safety", "rate", "incidents", "person"].includes(mode);
  // which number sets dot size: share against a person, raw count, or (default) rate per 100k entries
  const val = mode === "person" ? (d) => d.safety.person_share || 0
            : mode === "incidents" ? (d) => d.safety.incidents
            : (d) => d.safety.per_100k_entries ?? 0;
  const r = d3.scaleSqrt().domain([0, d3.max(stations.filter((d) => d.safety.confidence !== "low"), val)]).range([1.5, W < 520 ? 12 : 18]);
  const dim = ["cost", "time", "climate", "tradeoff"].includes(mode);

  // D3 data join: one <circle> per station. .join() adds missing circles, updates existing ones, removes extras,
  // so calling drawMap again (new mode, new selection, window resize) just updates the same circles.
  const svg = d3.select(el).selectAll("svg").data([0]).join("svg");
  svg.attr("viewBox", `0 0 ${W} ${H}`).attr("role", "img").attr("aria-label", "Map of Chicago L stations");
  const data = stations.slice().sort((a, b) => sized ? val(b) - val(a) : 0);
  svg.selectAll("circle.stn").data(data, (d) => d.id).join("circle")
    .attr("class", "stn")
    .attr("cx", (d) => proj(d.lonlat)[0]).attr("cy", (d) => proj(d.lonlat)[1])
    // unranked stations (<10 incidents) stay small grey dots so a noisy rate can't look big
    .attr("r", (d) => sized ? (d.safety.confidence === "low" ? 2.5 : r(val(d))) : (d === selected ? 7 : 3.2))
    .attr("fill", (d) => sized ? (d.safety.confidence === "low" ? "#3a3a3a" : "#ff7f7f") : (LINE_COLOR[d.lines[0]] || "#888"))
    .attr("fill-opacity", (d) => d === selected ? 1 : dim ? .25 : sized ? .55 : .9)
    .attr("stroke", (d) => d === selected ? "#fff" : sized ? "#000" : "none")
    .attr("stroke-width", (d) => d === selected ? 2.5 : .5)
    .on("click", (ev, d) => choose(d))
    .selectAll("title").data((d) => [d]).join("title").text((d) => label(d));
  svg.selectAll("circle.stn").filter((d) => d === selected).raise();
  const lab = svg.selectAll("text.sel").data(selected ? [selected] : []).join("text").attr("class", "sel").raise();
  lab.each(function (d) {
    const [x, y] = proj(d.lonlat), left = x > W * .6;
    d3.select(this).attr("x", left ? x - 12 : x + 12).attr("y", y + 4)
      .attr("text-anchor", left ? "end" : "start").attr("font-weight", 600).text(d.name);
  });
}

/* ---------- cards: one station record -> HTML string ---------- */
function bars(rows, total) {
  const max = d3.max(rows, (d) => d.n) || 1;
  return `<div class="bars">${rows.map((d) => `<div class="bar"><span class="t" title="${esc(d.type)}">${esc(d.type.toLowerCase())}</span>
    <span class="track"><span class="fill ${PERSON.has(d.type) ? "" : "other"}" style="width:${(d.n / max * 100).toFixed(1)}%;display:block"></span></span>
    <span class="n">${fmt(d.n)}</span></div>`).join("")}</div>`;
}
const PERSON = new Set(["BATTERY","ASSAULT","ROBBERY","CRIMINAL SEXUAL ASSAULT","SEX OFFENSE","HOMICIDE","KIDNAPPING","HUMAN TRAFFICKING","INTIMIDATION","STALKING"]);

function caveats() {
  return `<details><summary>What this number does and doesn't mean</summary><ul>${(meta.caveats || []).map((c) => `<li>${esc(c)}</li>`).join("")}</ul></details>`;
}

function safetyCard(s) {
  if (!s) return `<h3>Safety</h3><p class="big">Pick a station first</p>`;
  const f = s.safety, yrs = Object.entries(f.per_year);
  const head = `<h3>Safety · ${esc(label(s))}</h3>`;
  if (f.confidence === "low") {
    return `${head}<p class="big tnum">${fmt(f.incidents)} <small>reported incidents, 2023–2025</small></p>
      <p>That is too few to compare with other stations, so this station is not ranked.</p>${caveats()}`;
  }
  const normalized = f.percentile_basis === "per_100k_entries";
  // per_100k_entries -> "1 incident for every N entries", easier to picture than a rate
  const oneIn = normalized && f.per_100k_entries ? d3.format(",.2r")(1e5 / f.per_100k_entries) : null;
  const big = normalized ? `${f.per_100k_entries} <small>reported incidents per 100,000 entries (city median ${meta.city_station_median})</small>`
                         : `${fmt(f.incidents)} <small>reported incidents on the platform or in the station, 2023–2025</small>`;
  return `${head}<p class="big tnum">${big}</p>
    ${normalized ? `<p>About <b>1 reported incident for every ${oneIn} entries</b>: ${fmt(f.incidents)} incidents over ${fmt(f.entries)} entries, 2023–2025.</p>` : ""}
    <div class="yrs">${yrs.map(([y, n]) => `<span>${y} <b class="tnum">${fmt(n)}</b></span>`).join("")}</div>
    <p>${normalized ? "Per rider, higher" : "Higher in total"} than ${pct(f.city_percentile)} of the ${meta.ranked_stations} ranked L stations${normalized ? "" : ", partly because busy stations simply see more people"}.
      <b>${pct(f.person_share)}</b> were against a person (coral bars); <b>${pct(f.night_share)}</b> happened between 8 pm and 6 am.</p>
    ${bars(f.top_types)}${caveats()}`;
}

function pendingCard(title, what) {
  return `<h3>${title}${selected ? " · " + esc(selected.name) : ""}</h3><p class="big">Data in progress</p><p class="muted">${what}</p>`;
}

const MAPTEXT = {
  pick: "Each dot is an L station, coloured by its line.",
  cost: "Cost will be shown for the community area around your station.",
  time: "Time will compare a door-to-door trip by car and by CTA.",
  safety: "Dot size: reported incidents per 100,000 entries, 2023–2025. Grey: too few incidents to rank.",
  climate: "Climate will compare CO₂ per trip by car and by CTA.",
  tradeoff: ""
};

// render(): redraw everything that depends on the selected station
function render() {
  document.getElementById("card-cost").innerHTML = pendingCard("Cost", "Housing + transportation cost for your community area, and what owning a car adds per year.");
  document.getElementById("card-time").innerHTML = pendingCard("Time", "Door-to-door minutes by car and by CTA for a typical trip from your station.");
  document.getElementById("card-safety").innerHTML = safetyCard(selected);
  document.getElementById("card-climate").innerHTML = pendingCard("Climate", "Carbon per trip by car and by CTA.");
  document.querySelectorAll(".card").forEach((c) => c.classList.toggle("pending", !!c.querySelector(".big") && c.querySelector(".big").textContent === "Data in progress"));
  document.getElementById("maplabel").textContent = MAPTEXT[storyMode];
  drawMap(storyEl, storyMode);
  drawMap(exEl, exMode);
  if (selected) document.getElementById("excard").innerHTML = safetyCard(selected);
}

// choose(d): the user picked station d (typed it, or clicked a dot); remember it and re-render
function choose(d) {
  selected = d;
  store("cta-station", d.id);
  const input = document.getElementById("pick");
  input.value = label(d);
  document.getElementById("pickmsg").textContent = `Scroll down to see what ${d.name} means for you.`;
  render();
}

/* ---------- setup ---------- */
const storyEl = document.getElementById("storymap"), exEl = document.getElementById("exmap");

Promise.all([d3.json("data/stations.json"), d3.json("data/meta.json")]).then(([s, m]) => {
  stations = s; meta = m;
  stations.forEach((d) => { byId.set(d.id, d); byLabel.set(label(d).toLowerCase(), d); });
  document.getElementById("stationlist").innerHTML = stations.slice().sort((a, b) => a.name.localeCompare(b.name))
    .map((d) => `<option value="${esc(label(d))}"></option>`).join("");
  document.getElementById("pick").addEventListener("change", (e) => {
    const v = e.target.value.trim().toLowerCase();
    const d = byLabel.get(v) || stations.find((x) => x.name.toLowerCase() === v);
    if (d) choose(d); else document.getElementById("pickmsg").textContent = "No station by that name. Pick one from the list.";
  });
  document.getElementById("methodtext").innerHTML =
    `<p>${esc(m.source)}, ${esc(m.window)}.</p><p>${esc(m.station_method)}</p><ul>${m.caveats.map((c) => `<li>${esc(c)}</li>`).join("")}</ul>` +
    (m.normalized ? "" : "<p>Not yet adjusted for ridership: station counts will be divided by CTA entries in the next version.</p>");
  document.querySelectorAll(".toggle button").forEach((b) => b.addEventListener("click", () => {
    exMode = b.dataset.m;
    document.querySelectorAll(".toggle button").forEach((x) => x.setAttribute("aria-pressed", x === b));
    drawMap(exEl, exMode);
  }));
  const saved = byId.get(+recall("cta-station"));
  if (saved) choose(saved); else render();

  // Scrollama watches each .step; when one crosses 55% of the screen height, onStepEnter fires
  // and we read its data-step attribute (pick / cost / time / safety / climate / tradeoff)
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
