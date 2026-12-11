// pages.js: turns the <section class="page"> elements into a deck, one page at a time.
//   - The pages sit side by side in one row (#deck); showing page i slides the row left by i screen widths.
//   - Next / Back buttons ([data-go]), the step menu in the header, a sideways swipe and the ← → keys move between pages.
//   - The corner counter shows "03 // 08".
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
const deck = document.getElementById("deck");
const dash = document.getElementById("dash"), menuSteps = document.getElementById("menusteps");
const countn = document.getElementById("countn");
document.getElementById("counttot").textContent = String(pages.length).padStart(2, "0");
const mapwrap = document.getElementById("mapwrap");
const extra = document.getElementById("extra");
const tripAt = ids.indexOf("trip");
let cur = 0;

// the step menu: one button per page, by name, in the header and again in the Menu panel (for phones).
// Each page can take focus (tabindex -1) and is named by its title, so a screen reader announces it on arrival.
const stepButtons = [];
pages.forEach((p, i) => {
  p.tabIndex = -1;
  p.setAttribute("aria-label", p.dataset.title);
  [dash, menuSteps].forEach((where) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = p.dataset.title;
    b.addEventListener("click", () => { document.querySelector(".menu").open = false; closeExtra(); go(i); });
    where.append(b);
    stepButtons.push([b, i]);
  });
});

// show(i): hide every page except page i, move the map if page i has one, update dashes and the URL
function show(i, {scroll = true, focus = true} = {}) {
  cur = Math.max(0, Math.min(pages.length - 1, i));
  const page = pages[cur];
  // slide the row; pages off screen are made inert so Tab and screen readers skip them
  deck.style.transform = `translateX(${-cur * 100}%)`;
  pages.forEach((p, k) => { p.inert = k !== cur; p.classList.toggle("on", k === cur); });
  stepButtons.forEach(([b, k]) => {
    b.classList.toggle("done", k < cur);
    if (k === cur) b.setAttribute("aria-current", "step"); else b.removeAttribute("aria-current");
  });
  countn.textContent = String(cur + 1).padStart(2, "0");

  const slot = page.querySelector(".mapslot");
  if (slot) {
    slot.append(mapwrap);           // appendChild moves the element; it isn't copied
    mapwrap.hidden = false;
    setMode(page.dataset.mode);
  } else {
    mapwrap.hidden = true;          // this page has no map
  }

  history.replaceState(null, "", "#" + page.id);
  if (scroll) { window.scrollTo(0, 0); page.scrollTop = 0; }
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
// The From / To pickers move into Explore while it is open (one set of pickers, so they never disagree),
// and move back to the trip page when the story comes back.
const pickers = document.getElementById("pickers"), pickHome = pickers.parentNode, pickNext = pickers.nextSibling;
function openExtra(id) {
  document.getElementById("expick").appendChild(pickers);
  extra.hidden = false;
  document.body.classList.add("extra-open");
  document.getElementById(id).scrollIntoView({block: "start"});
  document.querySelector(".menu").open = false;
}

// closeExtra(): back to the clean story, nothing below it
function closeExtra() {
  pickHome.insertBefore(pickers, pickNext);
  extra.hidden = true;
  document.body.classList.remove("extra-open");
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

// swipe on phones: a mostly sideways drag of more than 60 px turns the page (not on the map, which you tap)
let touch = null;
deck.addEventListener("touchstart", (e) => {
  touch = e.target.closest(".mapslot, input, select, .ptab") ? null : [e.touches[0].clientX, e.touches[0].clientY];
}, {passive: true});
deck.addEventListener("touchend", (e) => {
  if (!touch) return;
  const dx = e.changedTouches[0].clientX - touch[0], dy = e.changedTouches[0].clientY - touch[1];
  if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) go(cur + (dx < 0 ? 1 : -1));
  touch = null;
});

// open the page named in the URL (#safety), or the cover. #explore / #method are not pages: leave those alone.
function fromHash() {
  const h = location.hash.slice(1), i = ids.indexOf(h);
  if (h === "explore" || h === "method") openExtra(h);
  else if (i >= 0) { document.querySelector(".menu").open = false; closeExtra(); go(i); window.scrollTo(0, 0); }
}
window.addEventListener("hashchange", fromHash);
const start = ids.indexOf(location.hash.slice(1));
show(start >= 0 ? start : 0, {scroll: false, focus: false});
if (["explore", "method"].includes(location.hash.slice(1))) openExtra(location.hash.slice(1));
// the data loads after this file runs: once it has, re-check a deep link past the trip page (#safety with no trip -> trip page)
const recheck = setInterval(() => { if (window.tripAPI && window.tripAPI.stations().length) { clearInterval(recheck); if (cur > tripAt) go(cur); } }, 200);
}

// Start over (header Menu): forget the trip and the sliders, and go back to the cover with a clean map
document.getElementById("startover").addEventListener("click", () => {
  try { sessionStorage.clear(); } catch (e) {}
  location.hash = "#cover";
  location.reload();
});
