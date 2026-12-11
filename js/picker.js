// picker.js: the From / To pickers on the "Your trip" page.
// Each picker has three tabs:
//   Address   - the address box (main.js geocodes it with OpenStreetMap)
//   L station - tap a line colour, then choose a station on that line
//   Bus stop  - type a route number, then choose a stop on that route
// Choosing a station or stop calls main.js through window.tripAPI (setStart / setDest),
// exactly as if the reader had tapped that point on the map.
{
// CTA line names (as in stations.json) and their colours, in the order CTA lists them
const LINES = [["Red", "#e0263f"], ["Blue", "#1fb0e8"], ["Brown", "#a8754f"], ["Green", "#1fbf5a"],
               ["Orange", "#ff6a3d"], ["Pink", "#f08fb6"], ["Purple", "#8e6fd6"], ["Yellow", "#f9e300"]];
const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
const api = () => window.tripAPI;

// alongLine(points, lonlat): sort stops so they read in order along a line.
// Lines that run north-south are sorted north to south; lines that run east-west, west to east.
function alongLine(items, lonlat) {
  const lons = items.map((d) => lonlat(d)[0]), lats = items.map((d) => lonlat(d)[1]);
  const ns = (Math.max(...lats) - Math.min(...lats)) * 1.33 > Math.max(...lons) - Math.min(...lons);
  return items.slice().sort((a, b) => ns ? lonlat(b)[1] - lonlat(a)[1] : lonlat(a)[0] - lonlat(b)[0]);
}

// choose(end, lonlat, label, station): send the pick to main.js
function choose(end, lonlat, label, station) {
  if (!api()) return;
  if (end === "from") api().setStart(lonlat, label, station);
  else api().setDest(lonlat, label);
}

document.querySelectorAll(".picker").forEach((pk) => {
  const end = pk.dataset.end;

  // tabs: show one panel at a time
  pk.querySelectorAll(".ptabs button").forEach((b) => b.addEventListener("click", () => {
    pk.querySelectorAll(".ptabs button").forEach((x) => x.setAttribute("aria-selected", x === b));
    pk.querySelectorAll(".ptab").forEach((t) => { t.hidden = t.dataset.tab !== b.dataset.tab; });
    if (b.dataset.tab === "bus") fillRoutes();
  }));

  // L station: one button per line colour; tapping one fills the station list for that line
  const linesEl = pk.querySelector(".lines"), stsel = pk.querySelector(".stsel");
  linesEl.innerHTML = LINES.map(([n, c]) => `<button type="button" data-line="${n}" aria-pressed="false" style="--c:${c}" title="${n} Line">${n}</button>`).join("");
  linesEl.addEventListener("click", (e) => {
    const b = e.target.closest("[data-line]"); if (!b || !api()) return;
    linesEl.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", x === b));
    const list = alongLine(api().stations().filter((s) => s.lines.includes(b.dataset.line)), (s) => s.lonlat);
    stsel.innerHTML = `<option value="">${list.length} ${b.dataset.line} Line stations: choose one</option>` +
      list.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join("");
    stsel.focus();
  });
  stsel.addEventListener("change", () => {
    const s = api().stations().find((d) => String(d.id) === stsel.value);
    if (s) choose(end, s.lonlat, s.name, s);
  });

  // Bus stop: type a route, then choose one of its stops
  const routein = pk.querySelector(".routein"), stopsel = pk.querySelector(".stopsel");
  routein.addEventListener("input", () => {
    const stops = api() && api().busStops();
    const r = routein.value.trim().toUpperCase().split(" ")[0];
    if (!stops) { stopsel.innerHTML = `<option value="">Bus stops are still loading…</option>`; return; }
    // each stop is listed once per direction in the CTA data: keep one per name
    const seen = new Set(), on = stops.filter((d) => d[4].includes(r) && !seen.has(d[1]) && seen.add(d[1]));
    if (!on.length) { stopsel.innerHTML = `<option value="">No route "${esc(r)}" found</option>`; return; }
    const list = alongLine(on, (d) => [d[2], d[3]]);
    stopsel.innerHTML = `<option value="">${list.length} stops on route ${esc(r)}: choose one</option>` +
      list.map((d) => `<option value="${d[0]}">${esc(d[1])}</option>`).join("");
  });
  stopsel.addEventListener("change", () => {
    const d = api().busStops().find((x) => String(x[0]) === stopsel.value);
    if (d) choose(end, [d[2], d[3]], `${d[1]} (bus stop)`);
  });
});

// the route suggestions ("9 Ashland", "66 Chicago" ...), filled once the bus data has loaded
function fillRoutes() {
  const dl = document.getElementById("routelist"), R = api() && api().busRoutes();
  if (!R || dl.children.length) return;
  dl.innerHTML = Object.keys(R).sort((a, b) => parseInt(a) - parseInt(b) || a.localeCompare(b))
    .map((id) => `<option value="${esc(id)} ${esc(R[id].name || "")}"></option>`).join("");
}

// keep the "From: … / To: …" labels in sync. main.js writes a new message into #pickmsg every time
// the start or destination changes (tap, address, station, Reset), so we watch that element.
const showPicks = () => {
  ["from", "to"].forEach((end) => {
    const v = document.getElementById("addr-" + end).value;
    document.getElementById("pval-" + end).textContent = v || "not set";
  });
};
new MutationObserver(showPicks).observe(document.getElementById("pickmsg"), {childList: true, characterData: true, subtree: true});
}
