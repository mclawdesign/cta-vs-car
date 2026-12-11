// loader.js: the 000 → 100 counter shown while the site's data arrives.
// It runs before main.js and wraps fetch(): every request for a file in data/ is counted when it starts
// and again when its whole body has arrived. The number shown is "files finished / files started",
// so it is a real progress count, not a timer. The screen lifts once the files main.js needs first are in.
{
const el = document.getElementById("load"), num = document.getElementById("loadn");
let started = 0, finished = 0, shown = 0, done = false;
const realFetch = window.fetch.bind(window);
window.fetch = (url, opts) => {
  const counted = String(url).includes("data/");
  if (counted) started++;
  return realFetch(url, opts).then((res) => {
    if (!counted) return res;
    // clone() lets us wait for the full body without taking it away from main.js
    res.clone().arrayBuffer().then(() => { finished++; }, () => { finished++; });
    return res;
  }, (err) => { if (counted) finished++; throw err; });
};
// lift(): slide the loading screen up and away
function lift() {
  if (done) return;
  done = true;
  num.textContent = "100";
  setTimeout(() => el.classList.add("done"), 200);
  setTimeout(() => el.remove(), 1400);
}
// each frame, ease the shown number toward the real share of finished files
(function tick() {
  if (done) return;
  const target = started ? finished / started * 100 : 0;
  shown += (target - shown) * 0.15;
  num.textContent = String(Math.floor(shown)).padStart(3, "0");
  // main.js is ready (stations loaded): no need to wait for the large optional files (along.json)
  const ready = window.tripAPI && window.tripAPI.stations().length;
  if ((ready && shown > 60) || (started && finished === started && shown > 99)) lift();
  else requestAnimationFrame(tick);
})();
setTimeout(lift, 9000);   // never keep anyone waiting longer than this
}
