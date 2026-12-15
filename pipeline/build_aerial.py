"""
The drone ("A new idea") as a travel mode between Chicago's 77 community areas.

Roger's CSI project "Coordinating the Connection", Phase 1 network (plan v3.4 hubs and links, v3.5 timetable,
decided with Roger on 2026-12-15): 10 hubs, 33 links, 6-seat aircraft. A drone trip has three parts:

    CTA to a hub  ->  fly to another hub  ->  CTA from that hub to where you're going
(solve("ride") tries a rideshare to and from the hubs instead. Checked 2026-12-15: it beats a direct Lyft on only
91 pairs at 2-3x its price, so the site uses CTA access only, as Roger chose.)

  access  = CTA minutes from your neighborhood to the hub's neighborhood (data/od.json, weekday 8-9 am, already
            includes walking, waiting and transfers). If the hub is in your own neighborhood: HUB_WALK minutes.
  at hub  = HUB_PROCESS minutes (check in, board; get off at the other end) + half the morning headway (the
            average wait for the next flight when you just turn up).
  flight  = the link's block time from the plan: 3 min taxi/climb + km x 1.15 (route detour) at 150 km/h.
  egress  = CTA minutes from the other hub's neighborhood to your destination (same rule as access).

For every pair of neighborhoods we try all 33 links in both directions and keep the fastest. The result is kept
only if it beats the CTA by at least MIN_SAVE minutes; otherwise the cell is null ("the drone doesn't help here").

Fare (Roger, 2026-12-15): the target is FARE_X_LYFT (1.25) times a Lyft between the two hubs' neighborhoods
(data/rideshare.json, Lyft's Chicago rate card at rush hour), averaged over both directions, plus the CTA fare for
the ground legs (the site adds that). Real-world prices are far higher today (see meta.references); this is the
price the design aims for, for people who would otherwise drive.

Precision: neighborhood to neighborhood, like the rest of the site. "CTA to the hub" is CTA to the hub's
neighborhood centre, not to the exact station.

Inputs:  data/od.json, data/rideshare.json, data-raw/drone/links-and-hubs.json (plan v3.5), data-raw/drone/timetable-weekday.csv
Output:  data/aerial.json, data/drone_timetable.csv (the full weekday timetable, for the "See all data" panel)
Run:     python3 pipeline/build_aerial.py
"""
import json, csv, shutil

HUB_WALK = 10        # minutes to walk to a hub in your own neighborhood
HUB_PROCESS = 8      # check in + board + get off (plan §1)
FARE_X_LYFT = 1.25   # the target fare, times a Lyft between the hubs
MIN_SAVE = 5         # a drone trip must beat the CTA by at least this to count
HEADWAY = {"A": {"peak": 15, "mid": 30, "eve": 60},      # minutes between flights, each direction (plan §24)
           "B": {"peak": 20, "mid": 40, "eve": 60},
           "C": {"peak": 30, "mid": 60, "eve": None}}    # C = pooled, no evening service
PERIODS = [["AM peak", "07:00", "09:30", "peak"], ["Midday", "09:30", "16:00", "mid"],
           ["PM peak", "16:00", "19:00", "peak"], ["Evening", "19:00", "22:00", "eve"]]

# The 10 hubs: the plan's key -> short name, the station (or site) it sits on, its community area, and where it is.
HUBS = {
  "Clark/Lake|Blue":                       dict(name="Clark/Lake", site="Clark/Lake station (Loop gateway: airports only)", ca=32, ll=[-87.630886, 41.885737]),
  "Cumberland|Blue":                       dict(name="Cumberland", site="Cumberland Blue Line (O'Hare side)", ca=76, ll=[-87.838028, 41.984246]),
  "Midway|Orange":                         dict(name="Midway", site="Midway Orange Line (airport)", ca=56, ll=[-87.737875, 41.78661]),
  "Belmont|Red":                           dict(name="Belmont", site="Belmont Red/Brown/Purple", ca=6, ll=[-87.65338, 41.939751]),
  "Cicero|Green":                          dict(name="Cicero", site="Cicero Green Line (Austin)", ca=25, ll=[-87.744698, 41.886519]),
  "95th/Dan Ryan|Red":                     dict(name="95th/Dan Ryan", site="95th/Dan Ryan Red Line", ca=49, ll=[-87.624342, 41.722377]),
  "Howard|Red":                            dict(name="Howard", site="Howard Red/Purple/Yellow", ca=1, ll=[-87.672892, 42.019063]),
  "Illinois Medical District|Blue":        dict(name="Medical District", site="Illinois Medical District Blue Line", ca=28, ll=[-87.673932, 41.875706]),
  "Hyde Park (Metra 59th, no L)|Metra":    dict(name="Hyde Park", site="UChicago / Metra 59th St (no L)", ca=41, ll=[-87.5880, 41.7882]),
  "Portage Park (Six Corners, no L)|none": dict(name="Portage Park", site="Six Corners (no L; buses)", ca=15, ll=[-87.7632, 41.95334]),
}

od = json.load(open("data/od.json"))
plan = json.load(open("data-raw/drone/links-and-hubs.json"))
ids = od["ids"]; ix = {a: i for i, a in enumerate(ids)}; T = od["transit"]
ride = json.load(open("data/rideshare.json")); rix = {a: i for i, a in enumerate(ride["ids"])}
def lyft(a, b):
    """Lyft price between two areas, averaged over both directions."""
    return (ride["total"][rix[a]][rix[b]] + ride["total"][rix[b]][rix[a]]) / 2

def cta(a, b):
    """CTA minutes between two areas; HUB_WALK when they are the same area."""
    if a == b:
        return HUB_WALK
    v = T[ix[a]][ix[b]]
    return v

hub_keys = list(HUBS)
links = []
for L in plan["links"]:
    hw = HEADWAY[L["tier"]]
    links.append(dict(id=L["id"], a=hub_keys.index(L["a"]), b=hub_keys.index(L["b"]), tier=L["tier"],
                      corridor=L["corridor"], km=L["km"], block=L["block"], headway=hw,
                      flights_day=L["flights_day"], seats_day=L["seats_day"],
                      fare=round(FARE_X_LYFT * lyft(HUBS[L["a"]]["ca"], HUBS[L["b"]]["ca"]), 2)))

RIDE_WAIT = 5        # minutes waiting for a rideshare pickup (not in the data; our allowance)

def ride_min(a, b):
    """Rideshare minutes between two areas (rush-hour driving, data/rideshare.json) + pickup wait; HUB_WALK if same area."""
    return HUB_WALK if a == b else ride["minutes"][rix[a]][rix[b]] + RIDE_WAIT

def ride_cost(a, b):
    return 0.0 if a == b else ride["total"][rix[a]][rix[b]]

def solve(leg):
    """Fastest drone trip for every pair, reaching and leaving the hubs by `leg` (cta or ride)."""
    best = [[None] * len(ids) for _ in ids]
    helped = 0
    for o in ids:
        for d in ids:
            if o == d:
                continue
            direct = T[ix[o]][ix[d]]
            top = None
            for k, L in enumerate(links):
                wait = L["headway"]["peak"] / 2
                for fr, to, dirn in ((L["a"], L["b"], 0), (L["b"], L["a"], 1)):
                    ho, hd = HUBS[hub_keys[fr]]["ca"], HUBS[hub_keys[to]]["ca"]
                    acc, egr = (cta(o, ho), cta(hd, d)) if leg == "cta" else (ride_min(o, ho), ride_min(hd, d))
                    if acc is None or egr is None:
                        continue
                    tot = acc + HUB_PROCESS + wait + L["block"] + egr
                    if top is None or tot < top[0]:
                        top = (tot, k, dirn, acc, wait, egr, ho, hd)
            if top and direct is not None and direct - top[0] >= MIN_SAVE:
                tot, k, dirn, acc, wait, egr, ho, hd = top
                legs_cost = 0.0 if leg == "cta" else round(ride_cost(o, ho) + ride_cost(hd, d), 2)
                # [link index, direction (0 = a->b, 1 = b->a), access min, hub min (process + wait), flight min,
                #  egress min, total min, flight fare $, ground legs $ (0 for CTA: the site adds the CTA fare)]
                best[ix[o]][ix[d]] = [k, dirn, round(acc, 1), round(HUB_PROCESS + wait, 1), links[k]["block"],
                                      round(egr, 1), round(tot, 1), links[k]["fare"], legs_cost]
                helped += 1
    return best, helped

best, helped = solve("cta")
hubs_out = []
for key, h in HUBS.items():
    p = plan["hubs"][key]
    hubs_out.append(dict(key=key, name=h["name"], site=h["site"], ca=h["ca"], ll=h["ll"],
                         pads=p["pads"], flights_day=p["flights"], dep_peak_h=p["dep_peak_h"], links=p["links"]))

pairs = len(ids) * (len(ids) - 1)
out = dict(ids=ids, hubs=hubs_out, links=links, best=best, periods=PERIODS,
  totals=dict(plan["totals"], hubs=len(hubs_out), links=len(links), pairs_helped=helped, pairs=pairs),
  meta=dict(
    version="Phase 1 (plan v3.4 network, v3.5 timetable), 2026-12-15",
    service="Weekdays 07:00-22:00. Peak 07:00-09:30 and 16:00-19:00. 6-seat aircraft, 14-minute turnaround.",
    assumptions=dict(hub_walk=HUB_WALK, ride_wait=RIDE_WAIT, hub_process=HUB_PROCESS, min_save=MIN_SAVE, fare_x_lyft=FARE_X_LYFT, speed_kmh=150, detour=1.15, taxi_climb_min=3),
    method=("Door to door = CTA to the hub's neighborhood (od.json, weekday 8-9 am, includes walking and waiting; "
            f"{HUB_WALK} min walk if the hub is in your own neighborhood) + {HUB_PROCESS} min to check in and board + "
            "half the morning headway as the average wait + the flight + CTA from the other hub to your destination. "
            "All 33 links are tried both ways and the fastest kept; it is shown only if it beats the CTA by "
            f"at least {MIN_SAVE} minutes."),
    link_rules="A link must be at least 6 km, save at least 20 minutes against the CTA for the neighborhoods around its hubs, and avoid the Loop's airspace (flying over the lake where needed). The Clark/Lake gateway links only to the two airports.",
    fare=f"Target: {FARE_X_LYFT} times a Lyft between the two hubs' neighborhoods (Lyft's Chicago rate card at rush hour, no surge or tip), plus the CTA fare for the ground legs.",
    demand="Links were chosen with Census LODES 2024 home-to-work flows and City of Chicago rideshare trips (Sep 12-18, 2026), aggregated to neighborhoods.",
    references=[
      "Blade (New York): Manhattan-JFK helicopter seats from $195, about 5 minutes in the air (blade.com/jfk, Dec 2026).",
      "Joby (Dubai): test flights DXB-Dubai Marina in Dec 2026; passenger service expected 2027; fare not published, aim 'close to an Uber' after a few years.",
      "EHang EH216-S (Guangzhou, Hefei): pilotless 2-seat sightseeing hops of 3-5 minutes; analysts expect about 300 yuan a ride, with subsidies.",
      "Shenzhen: about 2,250 cargo-drone flights a day (2025), the busiest low-altitude network running."]))
json.dump(out, open("data/aerial.json", "w"), separators=(",", ":"))
shutil.copy("data-raw/drone/timetable-weekday.csv", "data/drone_timetable.csv")
print(f"wrote data/aerial.json: the drone beats the CTA on {helped} of {pairs} neighborhood pairs")
