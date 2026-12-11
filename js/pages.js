// pages.js: turns the <section class="page"> elements into a deck, one page at a time.
//   - Next / Back buttons ([data-go]), the progress dashes at the top, and the ← → keys move between pages.
//   - The address bar remembers the page (#trip, #safety ...), so a reload or a shared link opens the same page.
//   - A page with a .mapslot gets the story map: we MOVE the single #mapwrap element into that slot
//     and ask main.js to draw the map for the page's data-mode ("pick", "count" ...).
//   - The trip page won't let you go on until both From and To are set (window.tripAPI.ready() in main.js).
//   - The explore map and method (#extra) stay hidden until the story ends or the header menu opens them,
//     so the story starts clean and nothing waits below it.
// main.js does the data and the drawing; this file only decides what is on screen.
{
const pages = [...document.querySelectorAll(".page")];
const ids = pages.map((p) => p.id);
const dash = document.getElementById("dash");
const mapwrap = document.getElementById("mapwrap");
const extra = document.getElementById("extra");
const tripAt = ids.indexOf("trip");
let cur = 0;

// one small dash per page; the dashes up to the current page are filled in.
// Each page can take focus (tabindex -1) and is named by its title, so a screen reader announces it on arrival.
pages.forEach((p, i) => {
  p.tabIndex = -1;
  p.setAttribute("aria-label", p.dataset.title);
  const b = document.createElement("button");
  b.type = "button";
  b.title = p.dataset.title;
  b.setAttribute("aria-label", `Page ${i + 1}: ${p.dataset.title}`);
  b.addEventListener("click", () => go(i));
  dash.append(b);
});

// show(i): hide every page except page i, move the map if page i has one, update dashes and the URL
function show(i, {scroll = true, focus = true} = {}) {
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
  if (scroll) window.scrollTo(0, 0);
  // the Next button that was pressed is now hidden, so move keyboard and screen-reader focus to the new page
  if (focus) page.focus({preventScroll: true});
}

// go(i): like show(i), but you can't skip past the trip page without a trip
function go(i) {
  if (i > tripAt && window.tripAPI && !window.tripAPI.ready()) {
    show(tripAt);
    const m = document.getElementById("pickmsg");
    m.textContent = window.tripAPI.notReady();
    m.classList.remove("nudge"); void m.offsetWidth; m.classList.add("nudge");   // replay the little shake
    return;
  }
  show(i);
}

// openExtra(id): show the explore map + method and scroll to the part asked for
function openExtra(id) {
  extra.hidden = false;
  document.getElementById(id).scrollIntoView({block: "start"});
  document.querySelector(".menu").open = false;
}

// setMode(mode): tell main.js which story map to draw (main.js puts window.setStoryMode there)
function setMode(mode) {
  if (window.setStoryMode) window.setStoryMode(mode);
}

// Next / Back buttons anywhere on the page
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-go]");
  if (!b) return;
  go(b.dataset.go === "next" ? cur + 1 : cur - 1);
});

// arrow keys, but not while typing in an address box or moving a slider
document.addEventListener("keydown", (e) => {
  if (e.target.closest("input, textarea, select") || e.altKey || e.metaKey || e.ctrlKey) return;
  if (e.key === "ArrowRight") go(cur + 1);
  if (e.key === "ArrowLeft") go(cur - 1);
});

// open the page named in the URL (#safety), or the cover. #explore / #method are not pages: leave those alone.
function fromHash() {
  const h = location.hash.slice(1), i = ids.indexOf(h);
  if (h === "explore" || h === "method") openExtra(h);
  else if (i >= 0) { document.querySelector(".menu").open = false; extra.hidden = true; go(i); window.scrollTo(0, 0); }
}
window.addEventListener("hashchange", fromHash);
const start = ids.indexOf(location.hash.slice(1));
show(start >= 0 ? start : 0, {scroll: false, focus: false});
if (["explore", "method"].includes(location.hash.slice(1))) openExtra(location.hash.slice(1));
// the data loads after this file runs: once it has, re-check a deep link past the trip page (#safety with no trip -> trip page)
const recheck = setInterval(() => { if (window.tripAPI && window.tripAPI.stations().length) { clearInterval(recheck); if (cur > tripAt) go(cur); } }, 200);
}
