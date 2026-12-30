# OpenCamp

OpenCamp is a zero-cost, desktop-first hobby web app for exploring public campgrounds and saving campground watches. Its branding, copy, code and imagery are original.

## Included now

- Desktop campground list with search and filters
- Interactive OpenStreetMap map backed by government campground directories
- Honest live-search controls for exact stay dates, region, campground name, and the minimum number of simultaneously available sites
- Canadian campgrounds around a chosen place, each with a button that opens the operator's own booking search with as much of the stay filled in as that site allows, plus how to set its free official alert
- Live-result ordering by soonest opening, most sites, nearest to you, or name, with "Find me" / "Near me" distance on both the list and the map
- Campgrounds a provider checked and reported as full, listed and mapped with the check time and a one-click watch
- Expandable opening windows showing every date a provider returned, with loop and site numbers where the system publishes them
- Filters for the number of nights inside a single opening and for federal versus state/provincial park systems
- Campground detail and official booking links
- Refresh-safe campground detail links
- Live four-day campground weather with Open-Meteo attribution and a graceful unavailable state
- Private cell reports and camping tips, practical FAQs, and distance-sorted nearby parks
- Location-based sorting
- Shareable URL state for map, search, filters, and sort order
- Browser-persisted campground watches with preferred date ranges
- Watch preferences for consecutive nights, multiple nearby sites, site type, and weekends
- Browser-persisted whole-search/area watches with shareable filter URLs
- Direct handoff to Recreation.gov's free official availability-alert service
- Original practical camping guides linked to authoritative public sources
- Six ready-made camping routes plus a browser-only itinerary builder with shareable stop-order URLs
- Optional browser notifications while OpenCamp is open
- Optional email alerts that keep checking when OpenCamp is closed, for Recreation.gov and seven state park systems
- Map layers for active wildfires (U.S. and Canada) and public EV chargers (U.S. only)
- An activity filter for U.S. federal campgrounds, which keeps every campground whose activities aren't published
- Area pages ("Camping near Banff") for 26 destinations in Canada and the U.S.
- Vercel endpoints for official RIDB campground metadata, hosted watch storage, and email confirmations
- A cached map endpoint that paginates the official RIDB campground catalog and adds Parks Canada and BC Parks coordinates
- A Canada directory from Parks Canada, BC Parks, Nova Scotia and Quebec lists, with OpenStreetMap places elsewhere, a few example parks where neither has them, and a plain note that the list is partial
- State park campgrounds from Washington's and Michigan's own open data
- A safe integration-status endpoint that never exposes keys
- Vercel static deployment configuration

U.S. availability in Map and List comes from read-only government reservation-system checks for the exact selected stay. The map directory remains separate: RIDB, Parks Canada, provincial and state records identify places but are never counted as openings unless a connected reservation provider confirms availability. Canadian openings come from a separate source and are never called live; see "Canadian openings" below.

Large state-wide live searches run in progressive batches and update the map/list as each batch finishes. “Just opened” is derived only from a real closed-to-open change observed in the same browser for the same search; the first scan never invents a cancellation timestamp.

## Local development

```bash
npm install
npm run dev
```

## Build and serve as static files

```bash
npm install
npm run build
npx serve dist
```

`npm run build` writes three things: `dist/client` (the Vercel output directory), `dist/server/index.js` plus `dist/.openai/hosting.json` (the Sites handoff), and a copy of the client at the `dist` root so any plain static server can serve `dist` directly. Opening `dist/index.html` straight from disk will not work; serve the folder over HTTP. The `/api` endpoints only run on Vercel, so a static preview shows the app with its live scans disabled.

## Zero-cost service plan

| Capability | Free service | Environment values | Required now |
| --- | --- | --- | --- |
| Hosting and serverless API | [Vercel Hobby](https://vercel.com/signup) | None | Yes, when publishing |
| Official campground metadata | [Recreation.gov RIDB](https://ridb.recreation.gov/) | `RIDB_API_KEY` | Recommended |
| Washington and Michigan state parks | [Washington State Parks](https://geo.wa.gov/) and [Michigan DNR](https://gis-michigan.opendata.arcgis.com/) open data | None | Included |
| Canadian federal campgrounds | [Parks Canada Open Data](https://open.canada.ca/data/en/dataset/1f5d6e5a-5d40-4c3d-8c4a-5bb54ac5233a) | None | Included |
| BC, Nova Scotia and Quebec campgrounds | [BC Parks](https://bcparks.ca/), [Nova Scotia open data](https://data.novascotia.ca/d/c6mf-qy4u) and [Données Québec](https://www.donneesquebec.ca/recherche/dataset/sit-quebec-campings) | None | Included; other provinces are partial |
| Live availability search | Recreation.gov and connected government reservation systems | `RIDB_API_KEY` for U.S. federal directory discovery | Included |
| Canadian availability | Links to each operator's booking search | None | Included |
| Canadian openings seen earlier | [CampSage public API](https://campsage.app/camp/api) | `CAMPSAGE_FEED=on` | Optional, off by default |
| Email alerts | [Resend](https://resend.com/signup) | `RESEND_API_KEY`, `ALERT_FROM_EMAIL`, `ALERT_OWNER_EMAIL`, `ALERTS_SECRET`, `CRON_SECRET` | Optional |
| Email alert storage | [Upstash Redis](https://console.upstash.com/) | `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Optional |
| Map | OpenStreetMap | None | Included |
| Wildfires | [NIFC](https://data-nifc.opendata.arcgis.com/), [BC Wildfire Service](https://www2.gov.bc.ca/gov/content/safety/wildfire-status), [Natural Resources Canada CWFIS](https://cwfis.cfs.nrcan.gc.ca/) | None | Included |
| EV chargers | U.S. DOE and Bureau of Transportation Statistics (public domain, U.S. only) | None | Included |
| Four-day weather | [Open-Meteo](https://open-meteo.com/) | None | Included for the noncommercial hobby app |
| Browser-only watches | Browser local storage | None | Included |

Cell reports and camper tips are also browser-local in the hobby build. They are deliberately labelled private and are never presented as shared community data.

### Where campground places come from

No live OpenStreetMap search runs. Government lists are read when someone asks for that region and cached for 12 hours. Saved copies fill the gaps:

| Region | Source | Campground places on December 29, 2026 |
| --- | --- | --- |
| Canada, federal | Parks Canada open data | Every province with a national park campground in the layer. It has none for Prince Edward Island, Saskatchewan, the Northwest Territories and Yukon |
| British Columbia | BC Parks catalogue and park coordinates | 467 |
| Nova Scotia | Provincial open data, camping parks only | 20 |
| Quebec | [Tourism ministry's list](https://www.donneesquebec.ca/recherche/dataset/sit-quebec-campings), saved copy in `api/_data` | 1021, private and municipal included |
| Canada except Quebec and Nunavut | OpenStreetMap through [Overture Maps](https://overturemaps.org/), saved copy in `api/_data/overture`, marked "OpenStreetMap" | 1,587 in 11 provinces and territories, before official duplicates are removed |
| Nunavut | None that OpenCamp can use yet | 3 example parks, marked "Example" |
| Washington | State Parks campsite layer, grouped by park | 74 |
| Michigan | DNR recreation search points, campgrounds only | 312 |
| Wisconsin, Maryland and other states | None | None; the operator's site is linked where OpenCamp knows it |

The app says a list is partial wherever it is. Volunteer-mapped places are never shown as official, and an official entry replaces them. A list that doesn't load is reported and is never shown as "no campgrounds".

Quebec's live feed is too slow to read on a visit, so the app ships a shortened copy. To refresh it, download the CSV from the page above, run `node scripts/build-quebec-list.mjs <file.csv> <download date>`, and change the saved date in `src/App.jsx` and `api/canada-campgrounds.js`. The data is © Ministère du Tourisme du Québec under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), not this project's MIT licence. OpenCamp kept only names, towns, positions and websites, put names in lower case, and left out places with no campsites.

#### Refreshing the Overture list

The files in `api/_data/overture` are © OpenStreetMap contributors, Overture Maps Foundation, release 2026-12-16.0. They are a database under the [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/), not this project's MIT licence: anyone who shares a changed copy must keep the credit and the same licence.

This is a manual step, one province at a time. Overture's files are about 33 GB, and a query over many areas at once has downloaded 12.9 GiB, so always go through the capped proxy. It cuts the connection at the limit whatever the query does. These steps were written after the first extract and haven't been run in this form.

1. Start the cap in one terminal: `node scripts/capped-proxy.mjs 200 amazonaws.com`. If it stops, don't raise the limit; find out why first.
2. In another folder, install DuckDB (`npm install @duckdb/node-api`). It must not become one of the app's dependencies. Install its `httpfs` extension before the next step, because the proxy only lets Overture's host through.
3. Run this for one province, with its own west, south, east and north edges, once for `land_use` and once for `infrastructure`:

   ```sql
   LOAD httpfs;
   SET http_proxy = 'http://127.0.0.1:8899';
   SET s3_region = 'us-west-2';
   COPY (
     SELECT names.primary AS name, (bbox.xmin + bbox.xmax) / 2 AS lng, (bbox.ymin + bbox.ymax) / 2 AS lat,
            sources[1].record_id AS osm, source_tags AS tags
     FROM read_parquet('s3://overturemaps-us-west-2/release/<release>/theme=base/type=land_use/*.parquet')
     WHERE class = 'camp_site' AND bbox.xmin BETWEEN <west> AND <east> AND bbox.ymin BETWEEN <south> AND <north>
   ) TO 'rows.json' (FORMAT json, ARRAY true);
   ```

4. Get each province's simplified outline from Statistics Canada's [2021 boundary service](https://geo.statcan.gc.ca/geo_wa/rest/services/2021/Digital_boundary_files/MapServer/0) (`where=PRUID='11'`, `outSR=4326`, `maxAllowableOffset=0.001`, `f=geojson`). All 13 are 0.7 MB together. Save them as `b11.json` and so on.
5. Join the rows into one file, then run `node scripts/trim-overture-rows.mjs <rows.json> <borders folder> <trimmed.json>` and `node scripts/build-overture-lists.mjs <trimmed.json> <release>`. Joining matters: the last script writes only the provinces it is given.
6. Change the release in `src/App.jsx`, `api/_providers/place-lists.js` and this page.

Left out: unnamed, private, closed, group-only and backcountry sites, single pitches, children's, church and event camps, and points with nothing but a name. Parks Canada places are left out too, except the drive-in ones in Prince Edward Island, Saskatchewan and Yukon, which its own list lacks. Places that a rule couldn't judge are listed one by one in `REVIEWED_OUT` in `scripts/build-overture-lists.mjs`. Rows within 500 metres of a provincial border are dropped unless their address settles it. The outlines are from Statistics Canada, 2021 Census digital boundary files, and don't ship with the app.

To add a source, append an entry to `PLACE_LISTS` in `api/_providers/place-lists.js`. Earlier entries win when two lists hold the same place, so official lists go first. A new U.S. state also goes in `src/lib/placeLists.js`.


All integrations are optional. The app remains usable if only Vercel is connected. Open-Meteo's free noncommercial service currently permits up to 10,000 calls per day and requires attribution; OpenCamp caches production forecasts for 30 minutes. Free-tier limits can change, so review each provider's current allowance before opening the app to significant traffic.

### Live availability boundary

U.S. live results come only from read-only government reservation checks for the complete selected stay. Directory rows are never promoted to openings unless a reservation provider confirms inventory. Saved browser watches rescan while OpenCamp is open; email alerts need the setup below. Provider coverage is reported with every scan because reservation systems can be unavailable, rate-limited, or unsupported.

### Canadian campgrounds

OpenCamp doesn't check Canadian availability itself. The booking systems either refuse automated requests or forbid them, so each campground has a **Check official availability** button that opens the operator's own search. Next to it are the steps for the operator's free alert, where an official page confirms there is one.

What the button fills in, checked on each site on December 29, 2026:

| Where | Opens | Filled in | Official alert |
| --- | --- | --- | --- |
| Parks Canada | Booking search | Dates, nights, people. The park for two campgrounds only | Notify me |
| British Columbia | Booking search | Park, dates, nights for 103 parks. Others open the park's own page | Notify Me |
| Ontario | Booking search | Dates, nights, people | Yes |
| Manitoba | Booking search | Dates, nights, people | Yes |
| Nova Scotia | Booking search | Dates, nights, people | Notify Me |
| New Brunswick | Booking search | Dates, nights, people | Notify me |
| Newfoundland and Labrador | Booking search | Dates, nights, people | Not confirmed |
| Northwest Territories | Booking search | Dates, nights, people | Not confirmed |
| Alberta | Government booking page | Nothing | Spot Watch |
| Saskatchewan | Government booking page | Nothing | Yes |
| Quebec (Sépaq) | Booking page | Nothing | Not confirmed |
| Prince Edward Island, Yukon, Nunavut | Information page | Nothing | Not confirmed |

- The visitor always chooses the equipment. These links can change without notice; the formats are in `src/lib/officialBooking.js` and the BC park numbers in `src/data/bcParkBooking.js`.
- BC numbers come from the booking link on each park's bcparks.ca page. Parks Canada and the other provinces don't publish theirs that way.
- **Alberta and Saskatchewan have no direct check.** Both use Aspira. Their robots.txt files disallow the availability pages, and [Aspira Canada's terms](https://aspiracanada.ca/terms-of-use), which Saskatchewan's site links to, forbid automated retrieval and ask for permission before linking. OpenCamp links to the governments' own pages instead.
- These parks are left out of email alerts and browser rescans.
- For dates more than about 60 days ahead, the official search and its free alert become the main button, and OpenCamp doesn't ask the optional feed below, which doesn't reach that far.

### State parks in Washington, Wisconsin, Michigan and Maryland

OpenCamp can't check these state systems, so it opens their official sites the same way. Federal campgrounds in these states are still scanned live.

| State | Opens | Filled in | Official alert |
| --- | --- | --- | --- |
| Washington State Parks, Tacoma Power Parks | Booking search | Dates, nights, people | Notify me |
| Wisconsin | Booking search | Dates, nights, people | Notify Me |
| Michigan | Booking search | Dates, nights, people | Notify Me |
| Maryland | Government camping page | Nothing | Not confirmed |

Maryland moved its bookings to Aspira in February 2026, so OpenCamp links to the state's own page. Washington and Michigan state parks are listed near a chosen place. OpenCamp has found no list it can use for Wisconsin or Maryland, so only their booking pages are linked.

### Optional: openings from CampSage

Set `CAMPSAGE_FEED=on` to add openings in Canada and the four states above that [CampSage's public API](https://campsage.app/camp/api) saw earlier. It is off by default. When it is off, blocked or gone, the pages above keep working.

- Each search is one request around one place, up to 200 miles. CampSage doesn't allow bulk collection, so there is no province-wide search.
- Coordinates are rounded to 0.1 degree (about 11 km) before they leave the browser.
- An exact stay matches only when a single listed opening covers every night.
- The source lists openings only. A missing campground isn't necessarily full. It seemed to list about 60 days ahead and at most 6 openings per campground when checked on December 29, 2026.
- On December 29, 2026 it listed Washington state parks, but no state parks near the places tried in Wisconsin, Michigan and Maryland. The page then says the source may not cover them.
- It has no site types, group sizes or site numbers. The page says so when one of those filters is chosen.
- Booking links are shown only when they point to a known official site.
- Answers are cached for 5 minutes. OpenCamp stays under 20 requests a minute (CampSage allows 30) and pauses after a 429. With several server instances, that limit is shared only when Upstash is connected.

CampSage asks people building on its API to get in touch. The feed can be switched off at any time, and the app works without it.

### Direct GoingToCamp scanner

The older scanner for these systems, and its gateway, are still in the code but switched off. They send browser-like headers to systems that refuse automated checks, so leave them off unless the operator has given you permission. Washington, Wisconsin and Michigan state parks use the same system; see above.

## Email alerts

A person asks for an alert on a watch, confirms by email, and then hears only when a site goes from full to open. The first check records what's already open. Each address can have 5 alerts and each site 100, with daily limits so sign-ups can't use up the free email allowance.

1. Create a free Upstash Redis database and a free Resend account.
2. Set the variables listed in `.env.example` in Vercel, then redeploy.
3. To email anyone but yourself, verify a domain you own in Resend and use it in `ALERT_FROM_EMAIL`. Without one, Resend delivers only to its account owner; set `ALERT_OWNER_EMAIL` to that address and the app tells other people it can't email them.
4. Vercel's free cron runs the check once a day. For a check every 30 minutes, add a schedule in Upstash QStash (free for 1,000 messages a day; this uses 48):
   - Destination: `https://<your-site>/api/scan-watches`, method `POST`, retries `0`
   - Cron: `*/30 * * * *`
   - Header: `Upstash-Forward-Authorization` with the value `Bearer <CRON_SECRET>`

The app shows the delay it measures from recent runs, so an alert can arrive up to that long after a site opens.

Copy `.env.example` to `.env.local` for local values. Never commit real keys.

## Verification

```bash
npm run build
npm run test:api
npm run test:sites
npm run test:production -- https://your-production-domain.vercel.app
```

## Data and image notes

The campground photos in `public/assets` were made with OpenAI's image generator and are illustrations, not pictures of the places. The map is © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors. Government data belongs to the agencies named above and keeps its own terms, whatever licence covers this code.
