"""Pull bicycle crashes out of the City's full Traffic Crashes CSV (too big for the repo).

Input : Traffic_Crashes_-_Crashes CSV from the Chicago Data Portal (dataset 85ca-t3if)
Output: data-raw/bike_crashes_36mo.csv, one row per crash where a car hit a cyclist
        (FIRST_CRASH_TYPE = PEDALCYCLIST), Dec 2023 - Nov 2026, the same 36 months as the other cards.
Run   : python3 pipeline/extract_bike_crashes.py /path/to/Traffic_Crashes_-_Crashes.csv
"""
import csv, sys

src = sys.argv[1]
keep = 0
with open(src, newline="") as f, open("data-raw/bike_crashes_36mo.csv", "w", newline="") as out:
    w = csv.writer(out)
    w.writerow(["date", "severity", "fatal", "lat", "lon"])
    for r in csv.DictReader(f):
        if r["FIRST_CRASH_TYPE"] != "PEDALCYCLIST" or not r["LATITUDE"]:
            continue
        d = r["CRASH_DATE"]                       # "MM/DD/YYYY hh:mm:ss AM"
        ym = d[6:10] + d[0:2]
        if not "202312" <= ym <= "202611":
            continue
        sev = r["MOST_SEVERE_INJURY"]
        # "severe" = fatal or incapacitating, the same rule the car card uses
        level = "severe" if sev in ("FATAL", "INCAPACITATING INJURY") else ("injury" if sev in ("NONINCAPACITATING INJURY", "REPORTED, NOT EVIDENT") else "no_injury")
        w.writerow([d[6:10] + "-" + d[0:2] + "-" + d[3:5], level, r["INJURIES_FATAL"] or 0, r["LATITUDE"], r["LONGITUDE"]])
        keep += 1
print("wrote data-raw/bike_crashes_36mo.csv:", keep, "crashes")
