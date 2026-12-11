// intro.js: page 2 of the intro ("Same city. Different realities.").
// Draws Chicago's 77 community areas, coloured by one number from data/intro.json:
//   no_car      = % of households with no car        (CTA blue: the "live without one" answer)
//   car_commute = % of commuters who drive to work   (car red:  the "you need a car" answer)
// The toggle swaps the number; Hyde Park and Clearing are always labelled, as the two ends of the city.
// Hover or tap an area to see its name and number. Data: CMAP Community Data Snapshots (ACS 2020-24).
{
const fig = document.getElementById("ibmap");
const tip = document.getElementById("ibtip"), legend = document.getElementById("iblegend");
const note = document.getElementById("ib-note");
const SHOW = {
  no_car:      {color: "#41B6E6", label: "Households with no car", max: 55},
  car_commute: {color: "#E4002B", label: "Commuters who drive to work", max: 95},
};
const MARK = ["Hyde Park", "Clearing"];   // the two ends, named in the note text
let key = "no_car", geo, data, svg, paths, labels;

Promise.all([d3.json("data/areas_geo.json"), d3.json("data/intro.json")]).then(([g, d]) => {
  geo = g; data = d;
  const fmt = d3.format(",");
  document.getElementById("ib-nocar").textContent = Math.round(d.city.no_car) + "%";
  document.getElementById("ib-nocarn").textContent = fmt(Math.round(d.city.households_no_car / 1000) * 1000);
  document.getElementById("ib-carc").textContent = Math.round(d.city.car_commute) + "%";
  draw();
  new ResizeObserver(() => draw()).observe(fig);
});

// draw(): (re)build the map to fit the figure's current size
function draw() {
  const w = fig.clientWidth, h = fig.clientHeight;
  if (!w || !h) return;
  const proj = d3.geoMercator().fitExtent([[8, 8], [w - 8, h - 40]], geo);
  const path = d3.geoPath(proj);
  d3.select(fig).select("svg").remove();
  svg = d3.select(fig).insert("svg", ":first-child").attr("width", w).attr("height", h).attr("role", "img");
  paths = svg.append("g").selectAll("path").data(geo.features).join("path")
    .attr("d", path).attr("stroke", "#000").attr("stroke-width", 0.6)
    .on("pointermove", (e, f) => showTip(e, f)).on("pointerleave", () => { tip.hidden = true; });
  labels = svg.append("g").selectAll("g").data(geo.features.filter((f) => MARK.includes(area(f).name))).join("g")
    .attr("transform", (f) => `translate(${path.centroid(f)})`);
  labels.append("circle").attr("r", 3.5).attr("fill", "#f4f1ea");
  // Hyde Park is on the lake edge, so its label goes to the left of the dot
  const west = (f) => area(f).name === "Hyde Park";
  labels.append("text").attr("x", (f) => west(f) ? -8 : 8).attr("y", 4).attr("text-anchor", (f) => west(f) ? "end" : "start").attr("class", "iblabel");
  colour(false);
}

const area = (f) => data.areas[String(f.properties.id)];

// colour(animate): paint the areas for the current key and rewrite the legend + labels
function colour(animate = true) {
  const s = SHOW[key];
  const scale = d3.scaleLinear().domain([0, s.max]).range(["#191917", s.color]).clamp(true);
  (animate ? paths.transition().duration(600) : paths).attr("fill", (f) => scale(area(f)[key]));
  labels.select("text").text((f) => `${area(f).name} ${Math.round(area(f)[key])}%`);
  svg.attr("aria-label", `${s.label}, by community area`);
  legend.innerHTML = `<span>${s.label}</span><i style="background:linear-gradient(90deg,#191917,${s.color})"></i><span class="tnum">0%</span><span class="tnum">${s.max}%+</span>`;
  const hp = Object.values(data.areas).find((a) => a.name === "Hyde Park"), cl = Object.values(data.areas).find((a) => a.name === "Clearing");
  note.textContent = key === "no_car"
    ? `Hyde Park: ${Math.round(hp.no_car)}% of homes have no car. Clearing, near Midway: ${Math.round(cl.no_car)}%. Where you live changes the answer.`
    : `In Hyde Park, ${Math.round(hp.car_commute)}% drive to work. In Clearing, ${Math.round(cl.car_commute)}%. Same city, different realities.`;
}

function showTip(e, f) {
  const a = area(f), r = fig.getBoundingClientRect();
  tip.hidden = false;
  tip.innerHTML = `<b>${a.name}</b><br>No car at home: ${a.no_car}%<br>Drive to work: ${a.car_commute}%`;
  tip.style.left = Math.min(e.clientX - r.left + 12, r.width - 190) + "px";
  tip.style.top = (e.clientY - r.top + 12) + "px";
}

// the toggle: two radio-style buttons
document.querySelectorAll(".ibtoggle button").forEach((b) => b.addEventListener("click", () => {
  key = b.dataset.k;
  document.querySelectorAll(".ibtoggle button").forEach((x) => x.setAttribute("aria-checked", String(x === b)));
  if (paths) colour();
}));
}
