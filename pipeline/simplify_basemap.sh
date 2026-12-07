#!/bin/sh
# Shrink the base map for the web (2 MB -> ~110 KB). Needs: npm i -g mapshaper
# community areas: keep only the area number as "id" (1-77), simplify to 8% of vertices
mapshaper data-raw/community_areas.geojson -each 'id=+area_numbe' -filter-fields id \
  -simplify 8% keep-shapes -o data/areas_geo.json precision=0.00001 format=geojson
# L lines: merge the 153 segments into one feature per legend (RD, BL, ... ML = shared Loop track)
mapshaper data-raw/l_lines.geojson -filter-fields legend -dissolve legend \
  -simplify 30% -o data/lines_geo.json precision=0.00001 format=geojson
# D3 wants clockwise outer rings (see the script for why)
python3 pipeline/rewind_for_d3.py data/areas_geo.json
