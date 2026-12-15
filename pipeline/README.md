# 卡片數據 pipeline 同網站結構

## 核心原則：地圖只負責「揀」，卡片負責「講」
- 底圖（77 community areas + L lines + 144 stations）係一個 **selector**。用家揀咗一個站／一個區，網站就用 `id` 去 lookup 預先計好嘅 JSON，再將數字放落卡片。
- 原始點（13,334 個 crime points）**唔會**上網站。佢哋只喺 build 階段用嚟計數，網站只 load 幾十 KB 嘅結果。
- 同一份 JSON 俾兩個模式用：故事模式（一頁一頁嘅 deck，Back/Next，一次只顯示用家揀嘅 trip）同自由探索模式（故事完咗之後，choropleth / 站點大細 encode 同一個 field）。

## 數據流
```
raw (Data Portal / CNT / ACS)
  → pipeline/build_cards.py   (Python，本機跑一次)
  → data/stations.json    key = MAP_ID      (station-level 卡：safety, time)
  → data/areas.json       key = 1–77        (area-level 卡：safety, cost, time)
  → data/meta.json        citywide baseline、method、caveats
  → js/main.js: d3.json("data/stations.json") → Map by id → card HTML
```

## 每張卡用邊個 level
| 卡 | Level | 主要數字 | 比較基準 |
|---|---|---|---|
| Safety | 站（PLATFORM/STATION 點 snap 去最近站，≤250 m） | 3 年 incidents、per 100k entries、person-directed share、night share | 全市站 median／percentile |
| Safety（補充） | 區（所有 CTA incidents，用警方 record 嘅 Community Area） | by setting：train / bus / bus stop / platform | 全市 |
| Cost | 區 | H+T（CNT）：housing %、transport %、一架車每年成本 | Chicago 平均 |
| Time | 站 → 目的地（或區 median commute） | CTA vs 揸車門到門時間 | 同一 trip 兩個 mode |

## Safety 數字點樣先唔會誤導（data feminism + misinformation 角度）
1. **一定要 normalize**：Roosevelt、State/Lake、Clark/Lake 件數最多，因為人最多。已經用 CTA "L" Station Entries Daily Totals（`data-raw/cta_L_entries_daily_2023_2026.csv`，只計 2023–2025）計 `per_100k_entries`；percentile 只喺 82 個夠樣本嘅站之間排。
2. **分類型**：Grand（Red）188 件，但 63% 係 DECEPTIVE PRACTICE（多數係逃票），person-directed 只有 18%。卡片應該拆開顯示，唔好一個總數。
3. **細樣本唔排名**：62 個站 3 年少過 10 件（`confidence: "low"`），卡片顯示「數據太少，唔做比較」。
4. **講清楚係 reported incidents**，唔係風險；policing 密度會影響數字。
5. **同揸車比**：safety 卡最有力嘅 framing 係將 CTA incident rate per trip 同 traffic crash injury rate per trip 放埋一齊（Data Portal Traffic Crashes），唔係淨係講 CTA 有幾危險。

## 網站結構
1. **Intro**：買車定搭 CTA？
2. **Pick**：底圖，用家揀區或者站（只有 areas + lines + stations，冇 crime 點）。
3. **Story（sticky 小地圖 + scroll cards）**：Cost → Time → Safety。每張卡：大數字 + 一句 plain-language 比較（「比全市 70% 嘅站低」）+ 一個細 chart（3 年 bar / 類型 stacked bar）+ 「呢個數字代表乜、唔代表乜」。小地圖只 highlight 已揀嗰個站／區。
4. **Your trade-off**：四張卡匯總，買車 vs CTA。
5. **(Future) Aerial option**：標明 speculative。
6. **Explore（故事完咗先出）**：全屏地圖，toggle 揀 layer（safety rate / cost / time），區用 choropleth，站用 circle size；click 任何站／區打開同一張卡。點分佈圖可以作為 debug layer，唔係主角。

## Schema（stations.json 一個 record）
```json
{"id":40330,"name":"Grand","lines":["Red"],"ada":true,"lonlat":[-87.628,41.892],
 "community_area_guess":8,
 "safety":{"incidents":188,"per_year":{"2023":82,"2024":40,"2025":66},
           "top_types":[{"type":"DECEPTIVE PRACTICE","n":119}],
           "person_share":0.176,"night_share":0.197,"confidence":"ok",
           "city_percentile":0.979,"percentile_basis":"incidents"}}
```
`areas.json` 每個 record 有 `safety`（多咗 `by_setting`）、`stations`，同埋 `cost` / `time` 兩個 slot，等其他數據接入時保持同一個 shape。

## 未做
- Time 數據接入（trip A→B）。Climate 已刪（Roger 2026-12-10）。

## Ghost buses（巴士可靠度，2024 snapshot）
- 來源：Chi Hack Night "Ghost Buses"（github.com/chihacknight/chn-ghost-buses）。佢哋用 CTA Bus Tracker realtime 位置對 GTFS schedule，計每條 route 每日「預定幾多班 vs 實際行咗幾多班」。Project 2024-09 停咗，所以只有 **Dec 2023 – Sep 2024**，唔係 36 個月 window，卡片寫明 "2024"。
- `data-raw/ghost_buses_route_day.csv`：route × day 嘅 `trip_count_sched`, `trip_count_rt`（由佢哋 frontend 嘅 `schedule_vs_realtime_all_day_types_routes.json` 截取）。
- `data-raw/bus_routes_shapes_2022.geojson`：每條 route 嘅線（佢哋 repo 嘅 GTFS shapes）。
- `python3 pipeline/build_ghost_buses.py` → `data/ghost_buses.json`：route 經過某區（每 ~100 m 取一點做 point-in-polygon）就算服務嗰區；每區 ghost % = 1 − 所有經過 routes 實際班次 ÷ 預定班次（大 route 份量大啲）。全市 ≈ 6%。
- 網站用法：Time card 一段 "If you take the bus"、Trade-off 表 "Reliability" 一行、Explore toggle "Ghost buses, by neighborhood"。

## build_intro.py → data/intro.json
Numbers for the 3 intro pages (cover, "Both are true" map, "Your life"): % households with no car and % commuters
who drive, per community area and citywide, from CMAP Community Data Snapshots 2026 (ACS 2020-24),
`data-raw/cmap_cca_2026_full.geojson`. Run `python3 pipeline/build_intro.py`.

## Drone（A new idea 頁，Roger 嘅 CSI Phase 1）
```
data-raw/drone/links-and-hubs.json + timetable-weekday.csv   (CSI plan v3.5：10 個 hub、33 條航線)
  → pipeline/build_aerial.py        (幾秒) → data/aerial.json（77×77 最快 drone trip）+ data/drone_timetable.csv
  → pipeline/build_aerial_legs.py   (r5py，雲端都跑得，大約 20 分鐘) → data/aerial_legs.json（去／離 hub 搭邊條線）
  → js/aerial.js：Verdict 嘅「A new way?」卡、New idea 地圖、See all the data
```
- Drone 一程 = CTA 去 hub（od.json）+ 8 分鐘 check-in + 班次間隔 ÷ 2 + 飛行 + CTA 離 hub。試晒 33 條航線，揀最快；要快過 CTA 最少 5 分鐘先算。
- 票價目標 = 兩個 hub 社區之間 Lyft 價 × 1.25（Roger 2026-12-15），再加 CTA 車費。
- 社區級精度：「CTA 去 hub」用嘅係去 hub 所在社區中心嘅時間。
