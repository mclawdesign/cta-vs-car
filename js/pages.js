// pages.js: turns the <section class="page"> elements into a deck, one page at a time.
//   - Next / Back buttons ([data-go]), the progress dashes at the top, and the ← → keys move between pages.
//   - The address bar remembers the page (#trip, #safety ...), so a reload or a shared link opens the same page.
//   - A page with a .mapslot gets the story map: we MOVE the single #mapwrap element into that slot
//     and ask main.js to draw the map for the page's data-mode ("pick", "count" ...).
// main.js does the data and the drawing; this file only decides what is on screen.
{
const pages = [...document.querySelectorAll(".page")];
const ids = pages.map((p) => p.id);
const dash = document.getElementById("dash");
const mapwrap = document.getElementById("mapwrap");
let cur = 0;

// one small dash per page; the dashes up to the current page are filled in
pages.forEach((p, i) => {
  const b = document.createElement("button");
  b.type = "button";
  b.title = p.dataset.title;
  b.setAttribute("aria-label", `Page ${i + 1}: ${p.dataset.title}`);
  b.addEventListener("click", () => show(i));
  dash.append(b);
});

// show(i): hide every page except page i, move the map if page i has one, update dashes and the URL
function show(i, {scroll = true} = {}) {
  cur = Math.max(0, Math.min(pages.length - 1, i));
  const page = pages[cur];
  pages.forEach((p, k) => { p.hidden = k !== cur; });
  [...dash.children].forEach((b, k) => {
    b.classList.toggle("on", k <= cur);
    if (k === cur) b.setAttribute("aria-current", "step"); else b.removeAttribute("aria-current");
  });

  const slot = page.querySelector(".mapslot");
  if (slot) {
    slot.append(mapwrap);           // appendChild moves the element; it isn't copied
    mapwrap.hidden = false;
    setMode(page.dataset.mode);
  } else {
    mapwrap.hidden = true;          // this page has no map
  }

  history.replaceState(null, "", "#" + page.id);
  if (scroll) document.getElementById("deck").scrollIntoView({block: "start"});
}

// setMode(mode): tell main.js which story map to draw (main.js puts window.setStoryMode there)
function setMode(mode) {
  if (window.setStoryMode) window.setStoryMode(mode);
}

// Next / Back buttons anywhere on the page
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-go]");
  if (!b) return;
  show(b.dataset.go === "next" ? cur + 1 : cur - 1);
});

// the "Total reports / Per 100,000 riders" switch on the map-that-lies page
document.querySelectorAll(".switch button").forEach((b) => b.addEventListener("click", () => {
  b.parentElement.querySelectorAll("button").forEach((x) => x.setAttribute("aria-checked", x === b));
  b.closest(".page").dataset.mode = b.dataset.mode;   // remembered if the reader comes back to this page
  setMode(b.dataset.mode);
}));

// arrow keys, but not while typing in an address box or moving a slider
document.addEventListener("keydown", (e) => {
  if (e.target.closest("input, textarea, select") || e.altKey || e.metaKey || e.ctrlKey) return;
  if (e.key === "ArrowRight") show(cur + 1);
  if (e.key === "ArrowLeft") show(cur - 1);
});

// open the page named in the URL (#safety), or the cover. #explore / #method are not pages: leave those alone.
function fromHash() {
  const i = ids.indexOf(location.hash.slice(1));
  if (i >= 0) show(i, {scroll: false});
}
window.addEventListener("hashchange", fromHash);
const start = ids.indexOf(location.hash.slice(1));
show(start >= 0 ? start : 0, {scroll: start >= 0});
}
