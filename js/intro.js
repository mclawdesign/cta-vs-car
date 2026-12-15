// intro.js: page 2 of the intro ("It depends where you live").
// Two maps of Chicago's 77 community areas, side by side (Roger 2026-12-15: no toggle, compare at a glance):
//   no_car      = % of homes with no car            green → blue  (the "live without one" answer)
//   car_commute = % of commuters who drive to work  yellow → red  (the "you need a car" answer)
// Each map uses 5 colour steps (d3.scaleThreshold) whose lightness changes a lot from step to step,
// so you can tell the high areas from the low ones. Hyde Park and Clearing are labelled as the two ends.
// Hover or tap an area for its name and both numbers. Data: CMAP Community Data Snapshots (ACS 2020-24).
{
const MAPS = {
  no_car:      {breaks: [10, 20, 30, 40], colors: ["#d9f7c4", "#8fe0a6", "#3fbfae", "#2a86d1", "#2546c9"]},
  car_commute: {breaks: [50, 60, 70, 80], colors: ["#fff1a8", "#ffc94a", "#f78b2b", "#ec4a22", "#c8001f"]},
};
const MARK = ["Hyde Park", "Clearing"];
const tip = document.getElementById("ibtip");
let geo, data;

Promise.all([d3.json("data/areas_geo.json"), d3.json("data/intro.json")]).then(([g, d]) => {
  geo = g; data = d;
  document.getElementById("ib-nocar").textContent = Math.round(d.city.no_car) + "%";
  document.getElementById("ib-nocarn").textContent = d3.format(",")(Math.round(d.city.households_no_car / 1000) * 1000);
  Object.keys(MAPS).forEach((k) => { document.getElementById("ib-cap-" + k).textContent = Math.round(d.city[k]) + "%"; });
  document.querySelectorAll(".ibmap").forEach((fig) => {
    draw(fig);
    new ResizeObserver(() => draw(fig)).observe(fig.querySelector(".ibsvg"));
  });
});

const area = (f) => data.areas[String(f.properties.id)];

// draw(fig): (re)build one map to fit its box, plus its stepped legend
function draw(fig) {
  const k = fig.dataset.k, m = MAPS[k], box = fig.querySelector(".ibsvg");
  const w = box.clientWidth, h = box.clientHeight;
  if (!w || !h) return;
  const color = d3.scaleThreshold().domain(m.breaks).range(m.colors);
  const path = d3.geoPath(d3.geoMercator().fitExtent([[4, 4], [w - 4, h - 4]], geo));
  d3.select(box).select("svg").remove();
  const svg = d3.select(box).append("svg").attr("width", w).attr("height", h).attr("role", "img")
    .attr("aria-label", fig.querySelector("figcaption span").textContent + ", by community area");
  svg.append("g").selectAll("path").data(geo.features).join("path")
    .attr("d", path).attr("fill", (f) => color(area(f)[k])).attr("stroke", "#000").attr("stroke-width", 0.5)
    .on("pointermove", (e, f) => showTip(e, f)).on("pointerleave", () => { tip.hidden = true; });
  const lab = svg.append("g").selectAll("g").data(geo.features.filter((f) => MARK.includes(area(f).name))).join("g")
    .attr("transform", (f) => `translate(${path.centroid(f)})`);
  lab.append("circle").attr("r", 3.5).attr("fill", "#fff").attr("stroke", "#000");
  // Hyde Park is on the lake edge, so its label goes to the left of the dot
  const west = (f) => area(f).name === "Hyde Park";
  lab.append("text").attr("class", "iblabel").attr("x", (f) => west(f) ? -7 : 7).attr("y", 4)
    .attr("text-anchor", (f) => west(f) ? "end" : "start")
    .text((f) => `${area(f).name} ${Math.round(area(f)[k])}%`);
  // legend: one swatch per step, with its range under it
  const b = m.breaks;
  const ranges = [`<${b[0]}%`, ...b.slice(0, -1).map((x, i) => `${x}–${b[i + 1]}`), `${b[b.length - 1]}%+`];
  fig.querySelector(".iblegend").innerHTML = m.colors.map((c, i) => `<div><i style="background:${c}"></i><span class="tnum">${ranges[i]}</span></div>`).join("");
}

function showTip(e, f) {
  const a = area(f), r = tip.parentNode.getBoundingClientRect();
  tip.hidden = false;
  tip.innerHTML = `<b>${a.name}</b><br>No car at home: ${a.no_car}%<br>Drive to work: ${a.car_commute}%`;
  tip.style.left = Math.min(e.clientX - r.left + 12, r.width - 190) + "px";
  tip.style.top = (e.clientY - r.top + 12) + "px";
}
}
