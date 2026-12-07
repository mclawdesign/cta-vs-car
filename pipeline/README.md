# 卡片數據 pipeline 同網站結構

## 核心原則：地圖只負責「揀」，卡片負責「講」
- 底圖（77 community areas + L lines + 144 stations）係一個 **selector**。用家揀咗一個站／一個區，網站就用 `id` 去 lookup 預先計好嘅 JSON，再將數字放落卡片。
- 原始點（13,334 個 crime points）**唔會**上網站。佢哋只喺 build 階段用嚟計數，網站只 load 幾十 KB 嘅結果。
- 同一份 JSON 俾兩個模式用：故事模式（scrollytelling，一次只顯示用家揀嗰個站）同自由探索模式（故事完咗之後，choropleth / 站點大細 encode 同一個 field）。

## 數據流
```
raw (Data Portal / CNT / ACS)
  → pipeline/build_cards.py   (Python，本機跑一次)
  → src/data/stations.json    key = MAP_ID      (station-level 卡：safety, time)
  → src/data/areas.json       key = 1–77        (area-level 卡：safety, cost, time, climate)
  → src/data/meta.json        citywide baseline、method、caveats
  → Observable: FileAttachment("stations.json").json()  → d3.index(stations, d => d.id)
```

## 每張卡用邊個 level
| 卡 | Level | 主要數字 | 比較基準 |
|---|---|---|---|
| Safety | 站（PLATFORM/STATION 點 snap 去最近站，≤250 m） | 3 年 incidents、per 100k entries、person-directed share、night share | 全市站 median／percentile |
| Safety（補充） | 區（所有 CTA incidents，用警方 record 嘅 Community Area） | by setting：train / bus / bus stop / platform | 全市 |
| Cost | 區 | H+T（CNT）：housing %、transport %、一架車每年成本 | Chicago 平均 |
| Time | 站 → 目的地（或區 median commute） | CTA vs 揸車門到門時間 | 同一 trip 兩個 mode |
| Climate | 區／trip | CO₂ per trip，車 vs CTA | 同一 trip |

## Safety 數字點樣先唔會誤導（data feminism + misinformation 角度）
1. **一定要 normalize**：Roosevelt、State/Lake、Clark/Lake 件數最多，因為人最多。冇 ridership 嘅話，卡片只可以講「件數」，唔可以講「危險」。要下載 CTA "L" Station Entries Daily Totals（Data Portal `5neh-572f`，CSV），然後 `python3 pipeline/build_cards.py ridership.csv`，就會多咗 `per_100k_entries` 同用 rate 計嘅 percentile。
2. **分類型**：Grand（Red）188 件，但 63% 係 DECEPTIVE PRACTICE（多數係逃票），person-directed 只有 18%。卡片應該拆開顯示，唔好一個總數。
3. **細樣本唔排名**：62 個站 3 年少過 10 件（`confidence: "low"`），卡片顯示「數據太少，唔做比較」。
4. **講清楚係 reported incidents**，唔係風險；policing 密度會影響數字。
5. **同揸車比**：safety 卡最有力嘅 framing 係將 CTA incident rate per trip 同 traffic crash injury rate per trip 放埋一齊（Data Portal Traffic Crashes），唔係淨係講 CTA 有幾危險。

## 網站結構
1. **Intro**：買車定搭 CTA？
2. **Pick**：底圖，用家揀區或者站（只有 areas + lines + stations，冇 crime 點）。
3. **Story（sticky 小地圖 + scroll cards）**：Cost → Time → Safety → Climate。每張卡：大數字 + 一句 plain-language 比較（「比全市 70% 嘅站低」）+ 一個細 chart（3 年 bar / 類型 stacked bar）+ 「呢個數字代表乜、唔代表乜」。小地圖只 highlight 已揀嗰個站／區。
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
`areas.json` 每個 record 有 `safety`（多咗 `by_setting`）、`stations`，同埋 `cost` / `time` / `climate` 三個 `null` placeholder，等其他數據接入時保持同一個 shape。

## 未做
- Ridership normalize（呢個環境連唔到 data.cityofchicago.org，要 Roger 下載 CSV）。
- `community_area_guess` 係用 snap 咗嘅 incidents 推出嚟，冇 incident 嘅站係 `null`；應該改用底圖 community-area polygon 做 point-in-polygon。
- Cost / time / climate 數據接入。
