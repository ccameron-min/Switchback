# Switchback

Offline-first maps and routing for backpacking, 4x4ing and travel in BC and Alberta. There is no server: everything runs on your device, and saved areas stay there. It runs in a browser, or as an Android app that also records tracks with the screen off.

- **Try it in a browser:** https://ccameron-min.github.io/Switchback/
- **Get the Android app:** https://github.com/ccameron-min/Switchback/releases/latest
- **Report a problem or suggest something:** [private form, no account needed](https://docs.google.com/forms/d/e/1FAIpQLSfeQf6ne991Eo81L4GcEsa4fBq-Fiv489RKhSbj4S4sack06g/viewform), or [public GitHub issues](https://github.com/ccameron-min/Switchback/issues)

```
npm install
npm run build
npm run preview     # http://localhost:4173
npm test
npm run land -- CACHE_FOLDER   # refresh BC land ownership (1.5 million parcels), then rebuild
npm run places      # refresh camps, outhouses, water and cabins from OpenStreetMap (slow), then rebuild
npm run paddle      # refresh rapids, waterfalls, dams and boat launches from OpenStreetMap, then rebuild
npm run water -- FOLDER   # rebuild the paddling network, after scripts/network.py, from the same Geofabrik files (needs numpy, scipy, shapely and osmium)
npm run official    # refresh official trails that OpenStreetMap lacks, after scripts/network.py (needs Python with numpy and shapely), then rebuild
npm run closures -- FOLDER   # rebuild BC no-hunting and no-shooting areas from a folder of the province's PDF maps (needs Python with numpy, shapely, pyproj and pymupdf)
npm run zones       # refresh the built-in zone boundaries from the official servers, then rebuild
```

The public trial is on GitHub Pages. `npm run build:trial` makes it in `dist-trial/`, and `.github/workflows/trial.yml` publishes it on every push to `main`. It differs from the app in `src/trial.ts`:

- It loads only what is looked at. The app itself is saved for offline use only when somebody asks, or once it is on a home screen.
- BC's no-hunting and no-shooting areas are left out until the province agrees to them, and the Rules tab says so.
- Salmon and saltwater limits are the copy that shipped, with its date, because GitHub Pages can't pass requests on to the federal site.

The full web version is hosted on Netlify's free plan, for development and testing. Its address is kept out of this page so that traffic stays within the plan's limits, and the plan adds a "Powered by Netlify" badge. Only the contents of `dist/` are uploaded. Phones pick up a new version the next time the app is opened online, and show an update button. Anyone with the link can open the app, and search engines are asked not to list it.

Location and offline install need `https://` or `localhost`. On iPhone, the installed app keeps its own storage, so install it before saving maps.

## Android app

`android/` is a small Java wrapper around the same web app, with no libraries and no Google services. It needs JDK 17 and the Android SDK (platform 35):

```
npm ci
npm run build
cd android
./gradlew assembleDebug     # app/build/outputs/apk/debug/app-debug.apk
```

On Windows, use a folder with a short path, because the Android tools fail on very long ones.

- It works on Android 8 and later, in a phone's own Android System WebView, so keep that up to date. The map files are inside the app, which makes it about 100 MB.
- Recording uses Android's GPS directly and writes each position to a file, so it carries on with the screen off or the app swiped away. A notification shows while it runs. It never asks for background location.
- `src/native.ts` is the web end of the connection and `MainActivity.java` the Android end. `tests/android.test.ts` checks that they match and that the version numbers agree.
- The app keeps its own storage. To move everything from the web version, use Back up there and Restore here. Saved map areas have to be downloaded again.
- Uninstalling the app deletes everything in it. Use Back up in the Saved tab first and keep the file somewhere else. Maps are not in the backup.
- Photos are taken with the phone's own camera app, so Switchback needs no camera permission.

### Releases

Signed copies of the Android app are on https://github.com/ccameron-min/Switchback/releases. Every release from 0.4.0 on is signed with the same key, and Android refuses an update signed with any other. The key's SHA-256 fingerprint is:

```
C4:0E:A8:39:76:07:91:A5:17:8F:02:7D:66:22:C8:80:BD:FE:40:E4:24:87:62:2A:D0:DF:A8:E1:EE:68:EC:CD
```

Version 0.3.0 used an earlier key whose password was lost, so it can't be updated in place: export, uninstall, then install the new version. Its fingerprint started with `3C:78:59:84`.

To make one, bump the version in `package.json` and `android/app/build.gradle`, run `./gradlew assembleRelease`, sign `app/build/outputs/apk/release/app-release-unsigned.apk` with `apksigner sign --ks KEYSTORE --ks-key-alias switchback`, and attach it to a new release. The key never goes in this repository.

## How it fits together

| File | Job |
| --- | --- |
| `src/download.ts` | Saves an area: tiles, terrain, road and trail network, public layers, conditions |
| `src/sources.ts` | Catalogue of public data layers. Add an ArcGIS layer by adding one entry |
| `src/feedback.ts`, `src/project.ts` | Feedback form, and where it sends people |
| `src/zones.ts` | Hunting, fishing, vehicle and closure layers |
| `src/land.ts` | Land ownership tiles, owner types and lease, reserve and municipality layers |
| `src/closures.ts` | BC no-hunting and no-shooting layers, built by `scripts/closures.py` |
| `src/places.ts` | Camps, outhouses, cabins, water and other stops, built by `scripts/places.mjs` |
| `src/waypoints.ts` | Waypoint types, activities and the activity filter |
| `src/trail.ts` | Trail details: finds the road or trail under a tap in the routing network and puts its OpenStreetMap grades in plain words. Gaps say so |
| `src/reports.ts` | Trip reports: rating, date, conditions and comment, about a mapped trail or a saved line. Shared as GPX with an extension; an import skips copies and never replaces your own |
| `src/climbing.ts` | Climbing areas with climb counts and grades, from OpenBeta |
| `scripts/water.py` | Builds the paddling network in `public/water`: rivers cut at hazards, lines across lakes, and portages found from the trail network. Used by the `paddle` profile in `src/routing/` |
| `src/paddle.ts` | Rapids, waterfalls, dams, weirs and boat launches, built by `scripts/paddle.mjs` |
| `src/rivers.ts` | River gauges: level, flow, trend and the last two days |
| `src/sightings.ts` | Animals, fish and mushrooms seen nearby, from iNaturalist |
| `src/photos.ts` | Waypoint photos: shrunk to 1,600 pixels, which also drops the location stored in them, and kept on the device |
| `src/backup.ts` | Back up and Restore: one compressed file with waypoints, photos, routes, tracks and settings. Restoring merges and never deletes |
| `src/wind.ts` | Hunting wind: hourly forecast for a spot, the scent cone, and the last 20 spots kept for offline |
| `src/modes.ts` | The Hike, 4x4, Hunt, Fish and Winter map modes |
| `src/trial.ts` | The public trial: its bar, and what it leaves out |
| `src/trip.ts` | Multi-day trips: splitting a route at overnight stops, suggesting camps, one route per day for sharing |
| `src/tides.ts` | Tide predictions: fetched on request, saved by station and month |
| `src/netfiles.ts`, `src/routing/pack.ts` | The hosted road and trail network: which squares a route or area needs, and unpacking them |
| `src/majors.ts` | The ready-made regions in the Offline tab |
| `scripts/network.py` | Builds that network into `public/net` from Geofabrik's BC and Alberta files (needs `pip install osmium numpy`). Usage: `python scripts/network.py FOLDER YYYY-MM-DD` |
| `scripts/stage.mjs` | Prepares a build for upload to Netlify, leaving out map data that is already live |
| `src/tidal.ts` | Beach sections the tide cuts off: where they are, published limits, finding them on a route, passable times |
| `src/share.ts` | Sharing through the device share menu, with copy and download as fallbacks |
| `scripts/land-fetch.mjs`, `scripts/land-build.mjs` | Read BC's parcels and turn them into tiles in `public/land` |
| `src/rules.ts` | The Rules tab: which zones and official rulebooks apply at a spot, closures along a route, rulebooks kept offline |
| `src/seasons.ts`, `src/salt.ts` | Seasons and limits: what is open on a day in a unit, reading the federal saltwater pages |
| `scripts/seasons-ab.py`, `scripts/seasons-bc.py`, `scripts/salt.mjs`, `scripts/fresh.mjs`, `scripts/fish-ab.py` | Build the season and limit files that ship with the app |
| `src/changelog.ts` | What changed in each version, shown when the version number in the search bar is tapped. Add an entry for every release: a test fails without one |
| `src/official.ts`, `scripts/official.py` | Official trails that OpenStreetMap lacks. The script compares the BC, Alberta and Parks Canada lists, plus old federal topographic maps and historic trails in BC provincial parks, with `public/net` and keeps the stretches with nothing mapped within 60 m. The app draws them, and joins them to the trail network when a route needs it. Uses come only from a trail's name |
| `scripts/snapshot.mjs` | Copies zone boundaries into `public/data` so they ship with the app |
| `src/routing/profiles.ts` | Rules for each activity: what is allowed, how fast, what is preferred |
| `src/routing/router.ts` | A* routing, snapping, alternatives, loops, warnings, directions |
| `src/worker.ts` | Runs routing and elevation off the main thread |
| `src/map.ts` | Map style, day, night and bright sun colours, grouped pins, contours, slope shading |
| `src/gps.ts` | Recording and route following |
| `src/sw.js` | Keeps the app itself available offline. Updates only download files that changed |
| `src/native.ts` | What the Android app adds: recording, sharing, saving files, spoken directions |
| `src/install.ts` | Home screen install steps, offline status, update button |

### Seasons and limits

Seasons and limits are shown for BC saltwater fishing, for salmon in BC rivers and lakes, for fishing in seven national parks, and for hunting in BC and Alberta, always with the date they were checked and a link to the source.

Freshwater fishing comes in three parts, in `src/fresh.ts`:

- **BC salmon**: `public/data/fresh.json`, made by `scripts/fresh.mjs` from the federal page for each region. The app refreshes it when online, like the saltwater limits.
- **National parks**: typed by hand from Parks Canada's pages into `PARKS`, and good until March 31, 2027. Update the entries and `PARKS_CHECKED` each April. Don't use the regulations on their own: superintendents close waters by order. Mount Revelstoke and Glacier show only the stream ban, because their pages have old dates. Elk Island, Wood Buffalo and the coastal parks only get a link.
- **Alberta**: `public/data/fish_ab.json`, made by `scripts/fish-ab.py`, lists which waters have rules of their own, roughly where they are and the guide page to open. Rebuild it when a new guide comes out, and change `ABGUIDE` in `src/rules.ts`.

Limits for trout, walleye, pike and other fish in the two provinces are not in the app. The law only holds placeholder limits, the real ones are set by orders printed in the BC synopsis and the Alberta guide, and neither may be copied without written permission.

| | Alberta hunting | BC saltwater |
|---|---|---|
| File | `public/data/seasons_ab.json` | `public/data/salt.json` |
| Made by | `scripts/seasons-ab.py`, from the law's PDF | `scripts/salt.mjs`, from the federal page for each area |
| Refreshed | By hand: once a year when new seasons come out, and after any amendment | By the app itself when it is online, through `public/_redirects` |
| Shown by | `src/seasons.ts` | `src/salt.ts` and `src/seasons.ts` |
| Terms | Alberta King's Printer allows copies made with care and credited | Fisheries and Oceans Canada allows free non-commercial copies that name the source and link to it |

BC hunting is in `public/data/seasons_bc.json`, made by `scripts/seasons-bc.py` from Schedules 1 to 8 of B.C. Reg. 190/84 under the King's Printer Licence – British Columbia, whose notice must stay on the card. The script compares every animal in every unit, day by day, with the rulebook PDFs and leaves out any that differ, listing them under `changed`.

- **The BC law copy is old.** BC Laws was down in December 2026, so the schedules came from the Internet Archive (current to July 2025, Region 1 to January 2026). When bclaws.gov.bc.ca works again, download schedules `190_84_02` to `190_84_09`, read Part 2 of each for changes to `WHO_ROW`, `TEXT` and `NOTES`, and run the script with `--report`. The `changed` list should shrink to almost nothing.
- The moving dates (`MOVING`) are worked out for 2026-2027 and need redoing each year.
- The readers stop with an error when a table isn't laid out as expected. Don't work around that: look at what changed.
- Alberta's printed guide and BC's hunting synopsis can't be copied without permission. Use them only to compare. `DIFFER` in `scripts/seasons-ab.py` lists where Alberta's law and guide give different dates.
- Table 4 of the Alberta law is typed in by hand in the same script. Compare it with the PDF every time.
- When seasons pass their `until` date the app stops saying what is open and shows a warning.

When a new rulebook edition comes out, update the links, `until` dates and `CHECKED` in `src/rules.ts`.

Map lookups go to saved areas first, then recently viewed tiles, then the network.

## Data and terms

| Source | Used for | Terms to know |
| --- | --- | --- |
| OpenFreeMap / OpenMapTiles / OpenStreetMap | Base map | Offline downloads limited to 3,000 tiles, 50 MB and 4 parallel requests each, started by the user. Enforced in `download.ts` |
| Fisheries and Oceans Canada, freshwater salmon pages | Salmon limits by BC region | Non-commercial copying with the source named, as for saltwater |
| Parks Canada fishing pages | Seasons and limits in national parks | Non-commercial copying, naming the page and saying it is a version of the one at Parks Canada |
| Natural Resources Canada | National park boundaries | Open Government Licence – Canada |
| Alberta fisheries regulations map service | Where listed waters are | Open Government Licence – Alberta |
| OpenStreetMap via Geofabrik | Routing network for BC and Alberta, hosted with the app | ODbL. A snapshot: rerun `scripts/network.py` to update it |
| OpenStreetMap via Geofabrik, built in | Rivers, lakes and portages for paddling routes in BC and Alberta | ODbL. A snapshot: rerun `scripts/water.py` to update it |
| OpenStreetMap via Overpass | Routing network and places outside BC and Alberta | ODbL. Shared volunteer servers, often busy |
| AWS Terrain Tiles | Elevation, contours, hill shading, slope | Attribution |
| NRCan Toporama | Government topo | Open Government Licence - Canada |
| DataBC | Forest roads, recreation sites, road notices, wildfires, evacuations | Open Government Licence - BC |
| Recreation Sites and Trails BC, Alberta provincial trails, Parks Canada trails (built in) | About 12,400 km of trails that OpenStreetMap lacks | Open Government Licences - BC, Alberta and Canada. BC marks this dataset as replaced by one that is not openly licensed, so check that it is still kept up before refreshing |
| CanVec topographic maps, Natural Resources Canada, and Historic Trails of British Columbia (built in) | About 1,400 km of trails in and around BC provincial parks that OpenStreetMap lacks | Open Government Licences - Canada and British Columbia |
| Alberta GeoSpatial | Cutlines and trails | Open Government Licence - Alberta |
| ParcelMap BC (about 37 MB served with the app, saved per area) | BC parcels by owner type | Open Government Licence - BC. Not a legal survey |
| Government of Alberta (built in) | Green and White Areas, which show where most land is public or private | Open Government Licence - Alberta. The province's parcel ownership data is for government use only, so the app must not use it |
| DataBC (built in) | Management units, limited entry zones, motor vehicle closures, snowmobile areas, sturgeon areas | Open Government Licence - BC |
| Government of Alberta (built in) | Wildlife units, fish zones, public land use zones, whirling disease zones, Kananaskis pass area | Open Government Licence - Alberta |
| Fisheries and Oceans Canada map server (built in) | Tidal areas, rockfish conservation areas | No licence is stated on the service, so the department's general terms apply: non-commercial copying with the source named |
| BC hunting synopsis and closed area maps (built in) | Outlines and pins for no-hunting and no-shooting areas | Redrawn from the province's maps and place names by `scripts/closures.py`. The maps carry no open licence, so ask BC before an F-Droid or other wide release |
| BC Wildfire Service, BC Parks, Alberta fire bans (live) | Fire bans, area restrictions, park closures, off-highway vehicle restrictions | Open Government Licences |
| Canadian Hydrographic Service tide predictions | High and low tides at 339 BC stations | Own licence: non-commercial, not for navigation, notice must be shown, data not to be passed on. So none ships with the app and tides are left out of shared files. 3 requests a second, 30 a minute, one month each. Enforced in `tides.ts` |
| ECCC CPCAD | Parks and protected areas | Open Government Licence - Canada |
| EOX Sentinel-2 cloudless 2020 | Satellite | Non-commercial only |
| Open-Meteo, Avalanche Canada | Conditions, and wind at a spot | Open-Meteo's free tier is non-commercial. Wind lookups round the spot to about 1 km before sending it |
| iNaturalist (live, and saved per area) | Sightings of game, birds, fish and fungi | Off until turned on. Only confirmed sightings under CC0 or CC BY, with the observer credited on each. Hidden and obscured places are left out. No photos, which have their own licences. One request at a time, 1.2 seconds apart, waiting a minute if told to slow down. The box around the map view is sent to iNaturalist |
| OpenBeta (live, and saved per area) | Climbing areas, number of climbs, kinds and grades | Off until turned on. Its [About page](https://openbeta.io/about) puts all climbing content except photos in the public domain, so no photos are used. No request limits are published: the app asks once per view and keeps the answer for 10 minutes. The box around the map view is sent to OpenBeta |
| OpenStreetMap via Overpass, built in | Rapids, waterfalls, dams, weirs and boat launches in BC and Alberta | ODbL. A snapshot: rerun `npm run paddle` to update it |
| Environment and Climate Change Canada river gauges (live, and saved per area) | Level and flow at about 870 gauges in BC and Alberta | [Data servers licence](https://eccc-msc.github.io/open-data/en/licence/): free to use and adapt with the source named. Heavy use, about 86,400 requests a day, needs their agreement. The app keeps each answer for 5 minutes |
| Nominatim | Online search | No search-as-you-type, so it only runs on request |

Satellite, Open-Meteo, the tide predictions and possibly others would need replacing or licensing before this became a commercial product.

## Licence

The code is free software under the GNU General Public License, version 3 or later (see `LICENSE`). The data is not covered by it: each source above keeps its own terms, and some allow non-commercial use only. On F-Droid that means the Non-Free Assets and Non-Free Network Services labels. `npm run build` writes `public/licences.txt` with the notice of every library and font in the app.

## Feedback

The form is in `src/feedback.ts`, opened from the Offline and Rules tabs. The app sends nothing by itself and never adds a location. **Open the feedback form** opens a [private form](https://docs.google.com/forms/d/e/1FAIpQLSfeQf6ne991Eo81L4GcEsa4fBq-Fiv489RKhSbj4S4sack06g/viewform) with the text filled in. It needs no account. The form is hosted by Google, which gets the text in the link when the page opens; the report reaches the project once the person presses Submit. Reports can also go to https://github.com/ccameron-min/Switchback/issues, which is public and needs a GitHub account, or through the share menu. The addresses are in `src/project.ts`.

## Known limits

- Seasons and limits are copies for planning. Openings change mid-season, and a phone that has been offline shows its last copy with the date.
- Alberta seasons leave out pronghorn, bison, non-trophy sheep, furbearers, wolves and coyotes, youth and falconry days, and weapon limits that apply to part of a unit.
- BC hunting leaves out limited entry hunts, and any animal and unit where the archived law and the 2026-2028 rulebook differ (376 of 5,017). Those point to the rulebook. Deer and turkey limits are shared across seasons, so no number is shown.
- Roads and trails are a snapshot from the date shown in the Offline tab. Edits to OpenStreetMap after that need a rebuild.
- Very long routes load every trail near the points, and only main roads in between where the rest won't fit on a phone.
- Whole regions are saved with a coarser map to stay inside OpenFreeMap's 3,000 tile limit. Routing data in them is complete, but terrain is coarser too, so climb on long routes through valleys reads high.
- Routing uses OpenStreetMap only. BC forest road and Alberta cutline layers are drawn on the map but not routed on.
- BC publishes parcels, not Crown land itself. Land in BC with no non-Crown parcel is shown as likely Crown land.
- Alberta has no parcel ownership in the app, only the Green and White Areas. Routes get one general warning for the White Area.
- Official trails have not been confirmed on the ground. Some are only reserved on paper, and winter trails are recognized by name alone, so one with a plain name can turn up in a summer route. BC Parks has no open, province-wide trail map, so trails in BC provincial parks come mostly from federal topographic maps with data from the 1950s to 1990s. They have no names, about 4 in 10 km don't connect to a mapped road or trail, and some will be gone.
- BC grazing leases are mapped. Grazing licences on open range and other Crown tenures are not.
- BC publishes no data file of no-hunting and no-shooting areas. `scripts/closures.py` builds one from the province's georeferenced PDF maps, the highways named in the hunting synopsis, and ecological reserves. Closures that BC only sketches (listed in `scripts/closures.json`) are pins, not outlines. Check both against each new synopsis.
- City and regional district firearm bylaws, and closures for a single species, are not included. Alberta publishes no equivalent layer that we found.
- Camps, outhouses, cabins and water come from OpenStreetMap volunteers, so some are missing or out of date.
- Land lines are good to a few metres and are not a survey.
- Vehicle closures produce route warnings. Routes are not steered around them.
- No-hunting and no-shooting areas, shellfish closures, per-lake fishing and boating limits, and drone airspace are linked, not mapped.
- Built-in zone boundaries are simplified, so they are not reliable right at an edge.
- Each coastal day of a trip shows one tide station, the closest to most of that day's shoreline. Tide times use a fixed UTC-7 because BC stopped changing its clocks in March 2026.
- Beach sections (`tidal.ts`) cover the West Coast, Juan de Fuca and North Coast trails. West Coast limits are from Parks Canada and Juan de Fuca limits from BC Parks. The two North Coast limits come from hiker guides because BC Parks gives none. Other North Coast beaches have no published limit, so the app shows low tides instead of passable times. Elsewhere the app can only warn where OpenStreetMap marks a path as tidal, which is rare, and areas downloaded before this was added need downloading again for that.
- Passable times are estimated from the high and low tide with a cosine curve, kept to daylight and lowered by 0.2 m. Against the official 15-minute predictions at four stations for two months, the estimate was within 0.2 m except for a few winter readings, the worst 0.37 m. Swell and storms are not included. Juan de Fuca cut-offs are placed from BC Parks' kilometre figures, so they are approximate.
- Suggested camps are places mapped within 1 km of the route (2.5 km for vehicles). Bookings, permits and closures are not checked.
- Wind is a forecast for the wider area. Valleys, slopes and time of day bend the real wind.
- Measured distances are straight lines on a flat map, so the ground distance is longer.
- Most trails have no grades yet: of the BC and Alberta trails in the network, about 12% have a difficulty and 12% a visibility, and about 12% of tracks say anything about 4WD. The app shows "Not rated" for the rest.
- Trip reports only travel in files people send each other. There is no server, so there are no public reviews. A report on a trail that is later renamed and redrawn in OpenStreetMap keeps its pin but may stop showing in that trail's details.
- Sightings show the newest 200 of each kind in view, or the newest 600 of each in a saved area, so busy places leave out older ones. They show where people looked, not where animals are.
- Climbing areas are only as complete as OpenBeta: about 1,600 in BC and Alberta. It has no ice grades, about 6% of climbs have no grade, and about a fifth of the areas share a location with others, so the app joins those into one pin. Closures only show if someone put them in the area's name.
- Paddling routes are for planning. They cover lakes and rivers, not the ocean or small streams. They can't see logjams, unmapped rapids, water levels or wind, and they trust the direction a river is drawn in. A portage marked as not confirmed is only a trail that joins two waters.
- Rapids, falls, dams and launches are only what OpenStreetMap has. Most rapids have no name or grade, some hazards are missing, and long rapids get one pin at the middle with their length.
- River readings are unchecked and can be hours late. Levels are heights on each gauge, not depths. Some gauges have no flow, and ice can throw readings off. The app never says a river is safe. Rising or falling means a change in flow of 5% or more over about 3 hours, or 2 cm where only the level is measured.
- Photos are not included when a waypoint is shared or exported as GPX, only in backups.
- Turn restrictions are not applied, so it is not a replacement for a city driving app.
- Straight-line segments ignore climb in their time estimate.
- Terrain data is roughly 25 m, so slope shading misses small cliffs and rolls.
- In a browser, GPS recording stops when the phone screen locks. The Android app keeps going, though some phones' battery savers may stop it unless Switchback is set to unrestricted.

