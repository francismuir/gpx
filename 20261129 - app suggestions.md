Here are some high-impact enhancements tailored to how you use GPX Builder (especially for cycling and multi-day trips like your **Nice circular** tour), split into **OpenStreetMap ecosystem APIs** and **route-planning features**. All of these can run directly in the browser on GitHub Pages with no backend server.

---

### 1. OpenStreetMap Ecosystem APIs (Direct Browser Integration)

1. **Snap-to-Road / Cycling Auto-Routing *(Biggest upgrade for route planning)***
   - Instead of only clicking point-by-point in straight lines, you can toggle **Auto-Route (Follow Roads/Cycleways)** when creating or extending a track (while keeping straight-line mode as an option for off-road gaps).
   - **Best OSM routing APIs:**
     - **BRouter (`brouter.de`)** — Built specifically on OSM data for cyclists and hikers, free/no API key required, with dedicated profiles like *Road Bike (low traffic)*, *Trekking/Touring*, *MTB*, and *Walking*.
     - **OpenRouteService** — Built on OSM (free API key, generous quota) with cycling/road/MTB/hiking profiles, **avoid steep hills / ferries / unpaved roads**, and turn-by-turn cue sheets.
     - **OSRM** — Fast public OSM router (no key needed) for basic cycling/walking/driving snapping.

2. **Overpass API — Find Cycling POIs Along Your Route *(No API key needed)***
   - OSM's **Overpass API** lets you query real OSM map features within the current map view or within e.g. 500 m of your active track:
     - **Cafés & pubs** (`amenity=cafe`, `amenity=pub`) — ideal for finding stops like *Mecycle café*
     - **Drinking water & public toilets** (`amenity=drinking_water`, `amenity=toilets`)
     - **Bike shops & repair stations/pumps** (`shop=bicycle`, `amenity=bicycle_repair_station`)
     - **Train stations, supermarkets, campsites, hotels & viewpoints**
   - Clicking any discovered POI could offer a one-click **"Add as GPX Waypoint (`<wpt>`)"** button to save it straight into your track.

3. **Road Surface & Way-Type Breakdown (OSM Tags)**
   - OSM tracks detailed surface tags (`asphalt`, `paved`, `gravel`, `unpaved`, `cobblestone`) and road classes (`cycleway`, `residential`, `primary`).
   - Routing via **BRouter** or **OpenRouteService** can return a **Surface Summary** (e.g., *84% paved, 11% cycleway, 5% gravel*) and highlight unpaved segments in a different colour on the map — very useful so a road bike route doesn't unexpectedly hit a rough track.

4. **OSM Live Map Notes Overlay**
   - The core **OSM API** (`api.openstreetmap.org/api/0.6/notes.json`) lets you display community-reported map notes in the current viewport (often flagging temporary path closures, washed-out bridges, or new cycleways).

---

### 2. Route-Planning Enhancements (Using Data You Already Have)

1. **Add, Edit & Delete Custom GPX Waypoints (`<wpt>`)**
   - You can already view and preserve `<wpt>` pins from GPX files; the natural next step is clicking anywhere on the map and choosing **"Add Waypoint (`<wpt>`)"** (with name, description, and category icon like Café, Water, Hotel, Summit, Bike Shop) and being able to drag, edit, or delete them.

2. **Direct Share Links for Your `gpx/` Routes & Tours**
   - Add URL query support like `https://francismuir.github.io/gpx/?load=Nice%20circular` plus a **Copy Link** button in the **Load tracks** box — so when you send a link to friends, the app opens with that exact route or 7-day tour already loaded and framed on the map.

3. **Gradient Colouring, Climb Stats & Hover Sync on Elevation Profile**
   - Since you already decode accurate terrain elevation via AWS Terrarium DEM tiles:
     - Shade the elevation profile (and optionally the route line) by **gradient %** (green < 3%, amber 3–6%, orange 6–9%, red > 9%).
     - Hovering along the elevation profile moves a live tracking dot along the route on the map.
     - Show **estimated riding time** (with an adjustable average speed + climb factor).

4. **Reverse Track, Merge Tracks & Simplify Track**
   - **Reverse Direction** — flip a route end-to-end with one click.
   - **Merge / Join Tracks** — complement your existing *Split Track* feature to combine stages or edited segments.
   - **Simplify Track (Douglas-Peucker)** — reduce dense recorded tracks (e.g. 900+ points down to ~150) while preserving shape, making manual editing faster and keeping older GPS devices happy.

5. **Multi-Day Trip Summary & Distance Markers**
   - Show a **Combined Totals** summary (total miles/km and total ascent) across all visible tracks when viewing a multi-day folder like `Nice circular`.
   - Optional **mile / km distance markers** (every 5 mi / 10 km) along the active route, plus **out-and-back / loop closure** helper.

---

If you'd like to tackle any of these next, a great high-value combination to start with would be:
1. **BRouter snap-to-road cycling auto-routing** (toggleable road/touring/gravel/straight-line),
2. **Add/edit custom `<wpt>` waypoints + Overpass POI search** (cafés, water, bike shops), and
3. **Shareable `?load=...` links** for sharing your `gpx/` routes directly with friends.

Let me know which ones sound most useful to you!

Implement: 
1.2. Overpass API — Find Cycling POIs Along Your Route (No API key needed). 
2.1 Add, Edit & Delete Custom GPX Waypoints (`<wpt>`)
2.2 Direct Share Links for Your `gpx/` Routes & Tours
2.3 Gradient Colouring, Climb Stats & Hover Sync on Elevation Profile
2.5 Multi-Day Trip Summary & Distance Markers
Leave the rest for. now.
