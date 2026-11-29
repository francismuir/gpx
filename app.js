/**
 * GPX Builder — OpenStreetMap & GPX Track Planner / Editor
 * Supports desktop & mobile browsers.
 */

(function () {
  'use strict';

  // ==================== STATE ====================
  const TRACK_COLORS = [
    '#3b82f6', // Blue
    '#ec4899', // Pink
    '#8b5cf6', // Purple
    '#f97316', // Orange
    '#14b8a6', // Teal
    '#eab308'  // Yellow
  ];

  const state = {
    mode: 'idle', // 'idle' | 'creating' | 'editing' | 'extending_after' | 'extending_before'
    tracks: [],
    activeTrackId: null,
    renamingTrackId: null,
    movingWaypoint: null, // { trackId, index } when positioning a newly inserted waypoint in edit mode
    selectedWaypoint: null, // { trackId, index } when a waypoint is selected via map click or elevation profile
    selectedPoi: null, // { trackId, index } when a standalone GPX <wpt> marker is selected
    inspectorRequestId: 0,
    nextTrackNumber: 1,
    inspectorMarker: null,
    searchMarker: null,
    previewLine: null, // Rubber-band line while creating/extending
    suppressNextMapClick: false,
    undoStack: []
  };

  // ==================== MAP INITIALIZATION & LAYERS ====================
  // Default center: UK
  const map = L.map('map', {
    center: [53.477, -3.025],
    zoom: 12,
    zoomControl: false,
    doubleClickZoom: false // Prevent accidental zoom while clicking waypoints rapidly
  });

  L.control.zoom({ position: 'topright' }).addTo(map);
  L.control.scale({ imperial: true, metric: true, position: 'bottomright' }).addTo(map);

  // Base Layers
  const baseLayers = {
    osm: L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    }),
    cyclosm: L.tileLayer('https://{s}.tile-cyclosm.openstreetmap.fr/cyclosm/{z}/{x}/{y}.png', {
      maxZoom: 20,
      attribution: '&copy; OpenStreetMap contributors, Tiles style by <a href="https://www.cyclosm.org">CyclOSM</a>'
    }),
    cyclemap: L.layerGroup([
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
      }),
      L.tileLayer('https://tile.waymarkedtrails.org/cycling/{z}/{x}/{y}.png', {
        maxZoom: 18,
        opacity: 0.9,
        attribution: '&copy; <a href="https://cycling.waymarkedtrails.org">Waymarked Trails: Cycling</a>'
      })
    ]),
    transport: L.tileLayer('https://tileserver.memomaps.de/tilegen/{z}/{x}/{y}.png', {
      maxZoom: 18,
      attribution: 'Map <a href="https://memomaps.de/">memomaps.de</a> <a href="http://creativecommons.org/licenses/by-sa/2.0/">CC-BY-SA</a>, map data &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    }),
    opentopo: L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {
      maxZoom: 17,
      attribution: 'Map data: &copy; OpenStreetMap contributors, SRTM | Map style: &copy; <a href="https://opentopomap.org">OpenTopoMap</a>'
    }),
    humanitarian: L.tileLayer('https://{s}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors, Tiles courtesy of Humanitarian OpenStreetMap Team'
    })
  };

  // Start with standard OSM layer
  baseLayers.osm.addTo(map);

  // Switchable Overlays
  const overlayLayers = {
    cycling: L.tileLayer('https://tile.waymarkedtrails.org/cycling/{z}/{x}/{y}.png', {
      maxZoom: 18,
      opacity: 0.85,
      attribution: '&copy; <a href="https://cycling.waymarkedtrails.org">Waymarked Trails: Cycling</a>'
    }),
    hiking: L.tileLayer('https://tile.waymarkedtrails.org/hiking/{z}/{x}/{y}.png', {
      maxZoom: 18,
      opacity: 0.85,
      attribution: '&copy; <a href="https://hiking.waymarkedtrails.org">Waymarked Trails: Hiking</a>'
    }),
    scaleGrid: createCoordinateGridLayer()
  };

  // Leaflet layer switcher on top-right of map
  L.control.layers(
    {
      'OpenStreetMap Standard': baseLayers.osm,
      'CyclOSM (Cycle Map)': baseLayers.cyclosm,
      'Cycle Map': baseLayers.cyclemap,
      'Transport Map': baseLayers.transport,
      'OpenTopoMap (Topographic)': baseLayers.opentopo,
      'OSM Humanitarian': baseLayers.humanitarian
    },
    {
      'Waymarked Cycling Routes': overlayLayers.cycling,
      'Waymarked Hiking Trails': overlayLayers.hiking,
      'Lat/Lon Coordinate Grid': overlayLayers.scaleGrid
    },
    { position: 'topright', collapsed: true }
  ).addTo(map);

  // Coordinate Grid Layer Generator
  function createCoordinateGridLayer() {
    const GridLayer = L.GridLayer.extend({
      createTile: function (coords) {
        const tile = document.createElement('canvas');
        const tileSize = this.getTileSize();
        tile.width = tileSize.x;
        tile.height = tileSize.y;
        const ctx = tile.getContext('2d');

        const nwPoint = coords.scaleBy(tileSize);
        const nw = map.unproject(nwPoint, coords.z);

        ctx.strokeStyle = 'rgba(30, 41, 59, 0.35)';
        ctx.lineWidth = 1;
        ctx.strokeRect(0, 0, tileSize.x, tileSize.y);

        ctx.fillStyle = 'rgba(15, 23, 42, 0.75)';
        ctx.font = '10px JetBrains Mono, monospace';
        ctx.fillText(`${nw.lat.toFixed(3)}, ${nw.lng.toFixed(3)}`, 6, 14);
        return tile;
      }
    });
    return new GridLayer({ opacity: 0.9 });
  }

  // ==================== DOM ELEMENTS ====================
  const el = {
    sidebar: document.getElementById('sidebar'),
    sidebarToggle: document.getElementById('sidebar-toggle'),
    searchInput: document.getElementById('place-search-input'),
    searchClearBtn: document.getElementById('search-clear-btn'),
    searchResults: document.getElementById('search-results'),
    btnNewTrack: document.getElementById('btn-new-track'),
    btnLoadGpx: document.getElementById('btn-load-gpx'),
    gpxFileInput: document.getElementById('gpx-file-input'),
    gpxDropOverlay: document.getElementById('gpx-drop-overlay'),
    btnSaveGpx: document.getElementById('btn-save-gpx'),
    btnGpxView: document.getElementById('btn-gpx-view'),
    gpxViewBtnLabel: document.getElementById('gpx-view-btn-label'),
    gpxViewIconCode: document.getElementById('gpx-view-icon-code'),
    gpxViewIconMap: document.getElementById('gpx-view-icon-map'),
    btnUndo: document.getElementById('btn-undo'),
    btnPrintMap: document.getElementById('btn-print-map'),
    // GPX XML Panel
    gpxXmlPanel: document.getElementById('gpx-xml-panel'),
    btnCloseGpxView: document.getElementById('btn-close-gpx-view'),
    gpxXmlTrackBadge: document.getElementById('gpx-xml-track-badge'),
    btnCopyGpxXml: document.getElementById('btn-copy-gpx-xml'),
    copyGpxXmlLabel: document.getElementById('copy-gpx-xml-label'),
    btnResetGpxXml: document.getElementById('btn-reset-gpx-xml'),
    btnApplyGpxXml: document.getElementById('btn-apply-gpx-xml'),
    gpxXmlError: document.getElementById('gpx-xml-error'),
    gpxXmlTextarea: document.getElementById('gpx-xml-textarea'),
    gpxXmlStatus: document.getElementById('gpx-xml-status'),
    btnThemeToggle: document.getElementById('btn-theme-toggle'),
    themeIconMoon: document.getElementById('theme-icon-moon'),
    themeIconSun: document.getElementById('theme-icon-sun'),
    themeToggleLabel: document.getElementById('theme-toggle-label'),
    gpxLibraryList: document.getElementById('gpx-library-list'),
    btnRefreshLibrary: document.getElementById('btn-refresh-library'),
    modeBanner: document.getElementById('mode-banner'),
    modeTitle: document.getElementById('mode-title'),
    modeDesc: document.getElementById('mode-description'),
    modeActions: document.getElementById('mode-actions'),
    btnFinishMode: document.getElementById('btn-finish-mode'),
    floatingBanner: document.getElementById('map-floating-banner'),
    floatingBannerText: document.getElementById('floating-banner-text'),
    floatingBannerBtn: document.getElementById('floating-banner-btn'),
    elevationStatus: document.getElementById('elevation-status'),
    activeTrackName: document.getElementById('active-track-name'),
    activeTrackPts: document.getElementById('active-track-pts'),
    statDistance: document.getElementById('stat-distance'),
    statDistanceMi: document.getElementById('stat-distance-mi'),
    statElevGain: document.getElementById('stat-elev-gain'),
    statElevLoss: document.getElementById('stat-elev-loss'),
    statElevRange: document.getElementById('stat-elev-range'),
    elevProfileContainer: document.getElementById('elevation-profile-container'),
    elevPanelProgress: document.getElementById('elev-panel-progress'),
    elevPanelError: document.getElementById('elev-panel-error'),
    elevCanvas: document.getElementById('elevation-canvas'),
    elevHoverReadout: document.getElementById('elev-hover-readout'),
    trackCount: document.getElementById('track-count'),
    trackList: document.getElementById('track-list'),
    pointInspector: document.getElementById('point-inspector'),
    btnClearInspector: document.getElementById('btn-clear-inspector'),
    cursorCoords: document.getElementById('cursor-coords'),
    copyCursorCoordsBtn: document.getElementById('copy-cursor-coords-btn'),
    mapEl: document.getElementById('map'),
    // Save Modal
    saveModal: document.getElementById('save-modal'),
    saveModalClose: document.getElementById('save-modal-close'),
    saveModalCancel: document.getElementById('save-modal-cancel'),
    saveModalConfirm: document.getElementById('save-modal-confirm'),
    saveSameNamePreview: document.getElementById('save-same-name-preview'),
    newNameInputGroup: document.getElementById('new-name-input-group'),
    saveTrackNameInput: document.getElementById('save-track-name-input'),
    saveSummaryPts: document.getElementById('save-summary-pts'),
    saveSummaryDist: document.getElementById('save-summary-dist'),
    saveSummaryElev: document.getElementById('save-summary-elev')
  };

  // Mobile Sidebar Toggle & Swipe-Left to Close
  el.sidebarToggle.addEventListener('click', () => {
    el.sidebar.classList.toggle('open');
  });

  if (el.sidebar) {
    let sidebarTouchStartX = 0;
    let sidebarTouchStartY = 0;
    let sidebarTouchCurrentX = 0;
    let sidebarTouchCurrentY = 0;
    let isSidebarTouchTracking = false;

    el.sidebar.addEventListener('touchstart', (e) => {
      if (!el.sidebar.classList.contains('open') || e.touches.length !== 1) {
        isSidebarTouchTracking = false;
        return;
      }
      const touch = e.touches[0];
      sidebarTouchStartX = touch.clientX;
      sidebarTouchStartY = touch.clientY;
      sidebarTouchCurrentX = touch.clientX;
      sidebarTouchCurrentY = touch.clientY;
      isSidebarTouchTracking = true;
    }, { passive: true });

    el.sidebar.addEventListener('touchmove', (e) => {
      if (!isSidebarTouchTracking || e.touches.length !== 1) return;
      const touch = e.touches[0];
      sidebarTouchCurrentX = touch.clientX;
      sidebarTouchCurrentY = touch.clientY;
    }, { passive: true });

    el.sidebar.addEventListener('touchend', () => {
      if (!isSidebarTouchTracking) return;
      isSidebarTouchTracking = false;

      const deltaX = sidebarTouchCurrentX - sidebarTouchStartX;
      const deltaY = sidebarTouchCurrentY - sidebarTouchStartY;
      if (deltaX < -45 && Math.abs(deltaX) > Math.abs(deltaY) * 1.2) {
        el.sidebar.classList.remove('open');
      }
    }, { passive: true });

    el.sidebar.addEventListener('touchcancel', () => {
      isSidebarTouchTracking = false;
    }, { passive: true });
  }

  // Theme Toggle (Light / Dark Mode, defaults to Light)
  function applyTheme(theme) {
    const normalized = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', normalized);
    if (el.themeIconMoon && el.themeIconSun) {
      if (normalized === 'light') {
        el.themeIconMoon.classList.remove('hidden');
        el.themeIconSun.classList.add('hidden');
        if (el.themeToggleLabel) el.themeToggleLabel.textContent = 'Dark';
        if (el.btnThemeToggle) el.btnThemeToggle.title = 'Switch to Dark Mode';
      } else {
        el.themeIconMoon.classList.add('hidden');
        el.themeIconSun.classList.remove('hidden');
        if (el.themeToggleLabel) el.themeToggleLabel.textContent = 'Light';
        if (el.btnThemeToggle) el.btnThemeToggle.title = 'Switch to Light Mode';
      }
    }
    try {
      localStorage.setItem('gpx_builder_theme', normalized);
    } catch (e) {
      // Ignore storage errors
    }
  }

  let initialTheme = 'light';
  try {
    const savedTheme = localStorage.getItem('gpx_builder_theme');
    if (savedTheme === 'dark' || savedTheme === 'light') {
      initialTheme = savedTheme;
    }
  } catch (e) {
    // Ignore storage errors
  }
  applyTheme(initialTheme);

  if (el.btnThemeToggle) {
    el.btnThemeToggle.addEventListener('click', () => {
      const current = document.documentElement.getAttribute('data-theme') || 'light';
      applyTheme(current === 'light' ? 'dark' : 'light');
    });
  }

  // ==================== GEOMETRY & HAVERSINE HELPERS ====================
  function formatLatLon5(lat, lng) {
    return `${Number(lat).toFixed(5)}, ${Number(lng).toFixed(5)}`;
  }

  function buildGoogleMapsUrl(lat, lng) {
    return `https://www.google.com/maps/search/?api=1&query=${Number(lat).toFixed(6)},${Number(lng).toFixed(6)}`;
  }

  function buildGoogleStreetViewUrl(lat, lng) {
    return `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${Number(lat).toFixed(6)},${Number(lng).toFixed(6)}`;
  }

  function buildExternalMapLinksHtml(lat, lng) {
    const gmapsUrl = buildGoogleMapsUrl(lat, lng);
    const svUrl = buildGoogleStreetViewUrl(lat, lng);
    return `
      <div class="external-map-links">
        <a href="${gmapsUrl}" target="_blank" rel="noopener noreferrer" class="popup-btn external-map-btn" title="Open location in Google Maps in a new window">
          Google Maps &#8599;
        </a>
        <a href="${svUrl}" target="_blank" rel="noopener noreferrer" class="popup-btn external-map-btn" title="Open location in Google Street View in a new window">
          Street View &#8599;
        </a>
      </div>
    `;
  }

  async function copyCoordinatesToClipboard(lat, lng, btnEl) {
    const formatted = formatLatLon5(lat, lng);
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(formatted);
      } else {
        const ta = document.createElement('textarea');
        ta.value = formatted;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      if (btnEl) {
        const origHtml = btnEl.dataset.origHtml || btnEl.innerHTML;
        btnEl.dataset.origHtml = origHtml;
        btnEl.textContent = 'Copied!';
        btnEl.classList.add('copied');
        setTimeout(() => {
          btnEl.innerHTML = origHtml;
          btnEl.classList.remove('copied');
        }, 1400);
      }
    } catch (err) {
      console.warn('Clipboard copy failed:', err);
    }
  }

  // Global delegated click listener for any .copy-coords-btn with data-lat & data-lng
  document.addEventListener('click', (e) => {
    const copyBtn = e.target.closest('.copy-coords-btn[data-lat][data-lng]');
    if (!copyBtn) return;
    e.stopPropagation();
    const lat = parseFloat(copyBtn.dataset.lat);
    const lng = parseFloat(copyBtn.dataset.lng);
    if (!isNaN(lat) && !isNaN(lng)) {
      copyCoordinatesToClipboard(lat, lng, copyBtn);
    }
  });

  function haversineDistanceMeters(lat1, lon1, lat2, lon2) {
    const R = 6371000; // Earth radius in meters
    const toRad = (deg) => (deg * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
  }

  /**
   * Finds the segment index (between i and i+1) closest to the clicked LatLng
   * in screen pixel coordinates so inserting between waypoints is accurate.
   */
  function findClosestSegmentIndex(waypoints, clickLatLng) {
    if (waypoints.length < 2) return 0;
    const p = map.latLngToLayerPoint(clickLatLng);
    let bestIdx = 0;
    let minDist = Infinity;

    for (let i = 0; i < waypoints.length - 1; i++) {
      const p1 = map.latLngToLayerPoint([waypoints[i].lat, waypoints[i].lng]);
      const p2 = map.latLngToLayerPoint([waypoints[i + 1].lat, waypoints[i + 1].lng]);
      const dist = L.LineUtil.pointToSegmentDistance(p, p1, p2);
      if (dist < minDist) {
        minDist = dist;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  /**
   * Computes total distance (meters), elevation gain (m), elevation loss (m), min/max elevation
   */
  function computeTrackStats(waypoints) {
    let totalDistanceMeters = 0;
    let elevGain = 0;
    let elevLoss = 0;
    let minElev = Infinity;
    let maxElev = -Infinity;
    let hasElev = false;

    let prevValidElev = null;

    for (let i = 0; i < waypoints.length; i++) {
      const wp = waypoints[i];
      if (i > 0) {
        const prev = waypoints[i - 1];
        totalDistanceMeters += haversineDistanceMeters(prev.lat, prev.lng, wp.lat, wp.lng);
      }

      if (typeof wp.ele === 'number' && !isNaN(wp.ele)) {
        hasElev = true;
        if (wp.ele < minElev) minElev = wp.ele;
        if (wp.ele > maxElev) maxElev = wp.ele;

        if (prevValidElev !== null) {
          const diff = wp.ele - prevValidElev;
          if (diff > 0) elevGain += diff;
          else if (diff < 0) elevLoss += Math.abs(diff);
        }
        prevValidElev = wp.ele;
      }
    }

    return {
      distanceMeters: totalDistanceMeters,
      distanceKm: totalDistanceMeters / 1000,
      distanceMiles: totalDistanceMeters / 1609.344,
      elevGain: Math.round(elevGain),
      elevLoss: Math.round(elevLoss),
      minElev: hasElev ? Math.round(minElev) : null,
      maxElev: hasElev ? Math.round(maxElev) : null,
      hasElev
    };
  }

  function computeWaypointTrackDistances(waypoints, targetIndex) {
    let fromStartMeters = 0;
    let fromEndMeters = 0;

    if (Array.isArray(waypoints) && waypoints.length > 0 && targetIndex >= 0 && targetIndex < waypoints.length) {
      for (let i = 1; i <= targetIndex; i++) {
        fromStartMeters += haversineDistanceMeters(
          waypoints[i - 1].lat,
          waypoints[i - 1].lng,
          waypoints[i].lat,
          waypoints[i].lng
        );
      }
      for (let i = targetIndex + 1; i < waypoints.length; i++) {
        fromEndMeters += haversineDistanceMeters(
          waypoints[i - 1].lat,
          waypoints[i - 1].lng,
          waypoints[i].lat,
          waypoints[i].lng
        );
      }
    }

    const fromStartMiles = fromStartMeters / 1609.344;
    const fromStartKm = fromStartMeters / 1000;
    const fromEndMiles = fromEndMeters / 1609.344;
    const fromEndKm = fromEndMeters / 1000;

    return {
      fromStartMeters,
      fromEndMeters,
      fromStartText: `${fromStartMiles.toFixed(2)} mi (${fromStartKm.toFixed(2)} km)`,
      fromEndText: `${fromEndMiles.toFixed(2)} mi (${fromEndKm.toFixed(2)} km)`
    };
  }

  // ==================== ELEVATION SERVICE (AWS Terrarium DEM Tiles + Open-Meteo Fallback) ====================
  const DEM_TILE_ZOOM = 13;
  const terrariumTileCache = new Map(); // key "z/x/y" -> Promise<Uint8ClampedArray | null>

  function delayMs(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function latLngToTileAndPixel(lat, lng, zoom = DEM_TILE_ZOOM) {
    const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, Number(lat)));
    const normalizedLng = ((((Number(lng) + 180) % 360) + 360) % 360) - 180;
    const n = Math.pow(2, zoom);
    const xFloat = ((normalizedLng + 180) / 360) * n;
    const latRad = (clampedLat * Math.PI) / 180;
    const yFloat = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;

    const tileX = Math.max(0, Math.min(n - 1, Math.floor(xFloat)));
    const tileY = Math.max(0, Math.min(n - 1, Math.floor(yFloat)));
    const pixelX = Math.max(0, Math.min(255, Math.floor((xFloat - tileX) * 256)));
    const pixelY = Math.max(0, Math.min(255, Math.floor((yFloat - tileY) * 256)));

    return { zoom, tileX, tileY, pixelX, pixelY, key: `${zoom}/${tileX}/${tileY}` };
  }

  function decodeTerrariumPixel(pixelData, pixelX, pixelY) {
    if (!pixelData) return null;
    const idx = (pixelY * 256 + pixelX) * 4;
    const r = pixelData[idx];
    const g = pixelData[idx + 1];
    const b = pixelData[idx + 2];
    const elev = r * 256 + g + b / 256 - 32768;
    if (isNaN(elev) || elev < -500 || elev > 9000) return null;
    return Math.round(elev * 10) / 10;
  }

  function fetchTerrariumTileOnce(url) {
    return new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = 256;
          canvas.height = 256;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, 256, 256);
          const data = ctx.getImageData(0, 0, 256, 256).data;
          resolve(data);
        } catch (err) {
          console.warn('Error decoding Terrarium tile canvas:', err);
          resolve(null);
        }
      };
      img.onerror = () => resolve(null);
      img.src = url;
    });
  }

  async function loadTerrariumTileData(zoom, tileX, tileY) {
    const key = `${zoom}/${tileX}/${tileY}`;
    if (terrariumTileCache.has(key)) {
      return terrariumTileCache.get(key);
    }

    const tilePromise = (async () => {
      const url = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${zoom}/${tileX}/${tileY}.png`;
      for (let attempt = 1; attempt <= 3; attempt++) {
        if (attempt > 1) {
          await delayMs(attempt * 400);
        }
        const data = await fetchTerrariumTileOnce(url);
        if (data) return data;
      }
      return null;
    })();

    terrariumTileCache.set(key, tilePromise);
    const result = await tilePromise;
    if (!result) {
      terrariumTileCache.delete(key);
    }
    return result;
  }

  function updateOpenWaypointPopupIfNeeded(track) {
    if (!track) return;
    const popupElevEl = document.getElementById('active-wp-popup-elev');
    if (popupElevEl && popupElevEl.dataset.trackId === track.id) {
      const idx = parseInt(popupElevEl.dataset.wpIndex, 10);
      const wp = track.waypoints[idx];
      if (wp && typeof wp.ele === 'number' && !isNaN(wp.ele)) {
        popupElevEl.textContent = `Elevation: ${wp.ele} m`;
      }
    }
    const inspElevEl = document.getElementById('insp-elev');
    if (inspElevEl && inspElevEl.dataset.trackId === track.id) {
      const idx = parseInt(inspElevEl.dataset.wpIndex, 10);
      const wp = track.waypoints[idx];
      if (wp && typeof wp.ele === 'number' && !isNaN(wp.ele)) {
        inspElevEl.textContent = `${wp.ele} m (${Math.round(wp.ele * 3.28084)} ft)`;
      }
    }
  }

  /**
   * Fetches elevations for waypoints missing `ele` (or a single waypoint that moved).
   * Uses AWS Open Data Terrarium DEM tiles (scales to thousands of waypoints without API rate limits),
   * with Open-Meteo fallback if a tile cannot be loaded.
   */
  async function fetchElevationsForWaypoints(waypointsToFetch, trackId) {
    const pendingWps = (waypointsToFetch || []).filter(
      (w) => w && (w.ele === null || typeof w.ele !== 'number' || isNaN(w.ele))
    );
    if (pendingWps.length === 0) return;

    const initialTrack = getTrackById(trackId);
    if (!initialTrack) return;

    // Group waypoints by DEM tile so each 256x256 terrain tile is fetched only once
    const tileGroupsMap = new Map();
    pendingWps.forEach((wp) => {
      const info = latLngToTileAndPixel(wp.lat, wp.lng, DEM_TILE_ZOOM);
      if (!tileGroupsMap.has(info.key)) {
        tileGroupsMap.set(info.key, {
          zoom: info.zoom,
          tileX: info.tileX,
          tileY: info.tileY,
          items: []
        });
      }
      tileGroupsMap.get(info.key).items.push({
        wp,
        pixelX: info.pixelX,
        pixelY: info.pixelY
      });
    });

    const tileGroups = Array.from(tileGroupsMap.values());
    const totalToFetch = pendingWps.length;
    const totalTiles = tileGroups.length;

    initialTrack.elevState.isFetching = true;
    initialTrack.elevState.errorText = '';
    let hadError = false;

    for (let tileIdx = 0; tileIdx < totalTiles; tileIdx++) {
      const currentTrack = getTrackById(trackId);
      if (!currentTrack) return; // Track was deleted

      const tileNum = tileIdx + 1;
      const group = tileGroups[tileIdx];
      const completedBefore = pendingWps.filter((w) => typeof w.ele === 'number' && !isNaN(w.ele)).length;
      const pctBefore = Math.round((completedBefore / totalToFetch) * 100);

      currentTrack.elevState.progressText =
        `Fetching elevation data: terrain tile ${tileNum} of ${totalTiles} (${completedBefore} / ${totalToFetch} waypoints, ${pctBefore}%)...`;
      if (state.activeTrackId === trackId) {
        el.elevationStatus.textContent = `Fetching (${tileNum}/${totalTiles})`;
        drawElevationProfile(currentTrack);
      }

      if (tileIdx > 0) {
        await delayMs(35);
        if (!getTrackById(trackId)) return;
      }

      const pixelData = await loadTerrariumTileData(group.zoom, group.tileX, group.tileY);
      if (pixelData) {
        group.items.forEach(({ wp, pixelX, pixelY }) => {
          const elev = decodeTerrariumPixel(pixelData, pixelX, pixelY);
          if (elev !== null) {
            wp.ele = elev;
          } else {
            hadError = true;
          }
        });
      } else {
        // Fallback to Open-Meteo if the terrain tile could not be loaded
        for (const { wp } of group.items) {
          const fallbackElev = await fetchOpenMeteoSingleElevation(wp.lat, wp.lng);
          if (fallbackElev !== null) {
            wp.ele = fallbackElev;
          } else {
            hadError = true;
          }
        }
      }

      const trackAfterTile = getTrackById(trackId);
      if (!trackAfterTile) return;

      updateOpenWaypointPopupIfNeeded(trackAfterTile);

      const completedAfter = pendingWps.filter((w) => typeof w.ele === 'number' && !isNaN(w.ele)).length;
      const pctAfter = Math.round((completedAfter / totalToFetch) * 100);
      trackAfterTile.elevState.progressText =
        `Loaded terrain tile ${tileNum} of ${totalTiles} (${completedAfter} / ${totalToFetch} waypoints, ${pctAfter}%)`;

      if (state.activeTrackId === trackId) {
        updateTrackStatsAndUI(trackId, true);
      } else {
        trackAfterTile.stats = computeTrackStats(trackAfterTile.waypoints);
        renderSidebarTrackList();
      }
    }

    const finalTrack = getTrackById(trackId);
    if (!finalTrack) return;

    finalTrack.elevState.isFetching = false;
    finalTrack.elevState.progressText = '';

    const missingWaypoints = finalTrack.waypoints.filter(
      (w) => w.ele === null || typeof w.ele !== 'number' || isNaN(w.ele)
    );

    if (missingWaypoints.length > 0 || hadError) {
      finalTrack.elevState.errorText =
        missingWaypoints.length > 0
          ? `Elevation error: Could not retrieve elevation data for ${missingWaypoints.length} of ${finalTrack.waypoints.length} waypoint${missingWaypoints.length === 1 ? '' : 's'}.`
          : 'Elevation error: There was an issue retrieving elevation data.';
      if (state.activeTrackId === trackId) {
        el.elevationStatus.textContent = 'Elev. Error';
      }
    } else {
      finalTrack.elevState.errorText = '';
      if (state.activeTrackId === trackId) {
        el.elevationStatus.textContent = 'Ready';
      }
    }

    if (state.activeTrackId === trackId) {
      updateTrackStatsAndUI(trackId, true);
    } else {
      renderSidebarTrackList();
    }
  }

  async function fetchOpenMeteoSingleElevation(lat, lng) {
    try {
      const resp = await fetch(`https://api.open-meteo.com/v1/elevation?latitude=${lat.toFixed(6)}&longitude=${lng.toFixed(6)}`);
      if (resp.ok) {
        const data = await resp.json();
        if (Array.isArray(data.elevation) && typeof data.elevation[0] === 'number') {
          return Math.round(data.elevation[0] * 10) / 10;
        }
      }
    } catch (e) {
      // Ignore network errors
    }
    return null;
  }

  async function fetchSinglePointElevation(lat, lng) {
    try {
      const info = latLngToTileAndPixel(lat, lng, DEM_TILE_ZOOM);
      const pixelData = await loadTerrariumTileData(info.zoom, info.tileX, info.tileY);
      if (pixelData) {
        const elev = decodeTerrariumPixel(pixelData, info.pixelX, info.pixelY);
        if (elev !== null) return elev;
      }
    } catch (e) {
      // Fall back to Open-Meteo
    }
    return fetchOpenMeteoSingleElevation(lat, lng);
  }

  // ==================== TRACK DATA MODEL & RENDERING ====================
  function formatWaypointName(oneBasedIndex) {
    return `WP${String(oneBasedIndex).padStart(4, '0')}`;
  }

  function renumberTrackWaypoints(track) {
    if (!track || !Array.isArray(track.waypoints)) return;
    track.waypoints.forEach((wp, idx) => {
      wp.name = formatWaypointName(idx + 1);
    });
  }

  function clonePoiWaypoint(p) {
    return {
      lat: p.lat,
      lng: p.lng,
      ele: typeof p.ele === 'number' && !isNaN(p.ele) ? p.ele : null,
      time: p.time || '',
      name: p.name || '',
      cmt: p.cmt || '',
      desc: p.desc || '',
      sym: p.sym || '',
      type: p.type || '',
      extraXml: p.extraXml || ''
    };
  }

  function createTrackObject(name, waypoints = [], poiWaypoints = []) {
    const id = 'trk_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
    const color = TRACK_COLORS[(state.tracks.length) % TRACK_COLORS.length];
    const track = {
      id,
      name: name || `Track ${state.nextTrackNumber++}`,
      color,
      visible: true,
      showWaypoints: true,
      waypoints, // [{ lat, lng, ele, name }]
      poiWaypoints: Array.isArray(poiWaypoints) ? poiWaypoints.map(clonePoiWaypoint) : [], // Standalone GPX <wpt> POIs
      polyline: null,
      hitPolyline: null, // Wider invisible polyline for easier clicking on mobile/desktop
      markers: [],
      poiMarkers: [],
      stats: computeTrackStats(waypoints),
      elevState: {
        isFetching: false,
        progressText: '',
        errorText: ''
      }
    };
    renumberTrackWaypoints(track);
    return track;
  }

  function getActiveTrack() {
    return state.tracks.find((t) => t.id === state.activeTrackId) || null;
  }

  function getTrackById(id) {
    return state.tracks.find((t) => t.id === id) || null;
  }

  const MAX_UNDO_STEPS = 50;

  function updateUndoButtonUI() {
    if (!el.btnUndo) return;
    const hasUndo = state.undoStack.length > 0;
    el.btnUndo.disabled = !hasUndo;
    if (hasUndo) {
      const latest = state.undoStack[state.undoStack.length - 1];
      el.btnUndo.title = `Undo ${latest.actionLabel} (Ctrl/Cmd+Z)`;
    } else {
      el.btnUndo.title = 'Nothing to undo (Ctrl/Cmd+Z)';
    }
  }

  function pushUndoState(actionLabel = 'last action') {
    const snapshot = {
      actionLabel,
      activeTrackId: state.activeTrackId,
      mode: state.mode,
      nextTrackNumber: state.nextTrackNumber,
      selectedWaypoint: state.selectedWaypoint ? { ...state.selectedWaypoint } : null,
      selectedPoi: state.selectedPoi ? { ...state.selectedPoi } : null,
      tracks: state.tracks.map((t) => ({
        id: t.id,
        name: t.name,
        color: t.color,
        visible: t.visible,
        showWaypoints: t.showWaypoints,
        waypoints: t.waypoints.map((w) => ({
          lat: w.lat,
          lng: w.lng,
          ele: w.ele,
          name: w.name
        })),
        poiWaypoints: (t.poiWaypoints || []).map(clonePoiWaypoint)
      }))
    };

    state.undoStack.push(snapshot);
    if (state.undoStack.length > MAX_UNDO_STEPS) {
      state.undoStack.shift();
    }
    updateUndoButtonUI();
  }

  async function performUndo() {
    if (state.undoStack.length === 0) return;

    const snapshot = state.undoStack.pop();
    updateUndoButtonUI();

    map.closePopup();
    state.movingWaypoint = null;

    // Remove all existing Leaflet layers for current tracks
    state.tracks.forEach((t) => {
      if (t.polyline && map.hasLayer(t.polyline)) map.removeLayer(t.polyline);
      if (t.hitPolyline && map.hasLayer(t.hitPolyline)) map.removeLayer(t.hitPolyline);
      t.markers.forEach((m) => map.removeLayer(m));
      (t.poiMarkers || []).forEach((m) => map.removeLayer(m));
    });

    const tracksNeedingElev = [];
    state.tracks = snapshot.tracks.map((saved) => {
      const waypoints = saved.waypoints.map((w) => ({
        lat: w.lat,
        lng: w.lng,
        ele: w.ele,
        name: w.name
      }));
      const restored = {
        id: saved.id,
        name: saved.name,
        color: saved.color,
        visible: saved.visible,
        showWaypoints: saved.showWaypoints,
        waypoints,
        poiWaypoints: (saved.poiWaypoints || []).map(clonePoiWaypoint),
        polyline: null,
        hitPolyline: null,
        markers: [],
        poiMarkers: [],
        stats: computeTrackStats(waypoints),
        elevState: {
          isFetching: false,
          progressText: '',
          errorText: ''
        }
      };
      renumberTrackWaypoints(restored);
      const missingWps = restored.waypoints.filter(
        (w) => w.ele === null || typeof w.ele !== 'number' || isNaN(w.ele)
      );
      if (missingWps.length > 0) {
        tracksNeedingElev.push({ trackId: restored.id, missingWps });
      }
      return restored;
    });

    state.activeTrackId = snapshot.activeTrackId;
    state.nextTrackNumber = snapshot.nextTrackNumber;
    state.selectedWaypoint = snapshot.selectedWaypoint ? { ...snapshot.selectedWaypoint } : null;
    state.selectedPoi = snapshot.selectedPoi ? { ...snapshot.selectedPoi } : null;

    const restoredMode = snapshot.activeTrackId && getTrackById(snapshot.activeTrackId) ? snapshot.mode : 'idle';
    setMode(restoredMode, snapshot.activeTrackId);

    const selTrack = state.selectedWaypoint ? getTrackById(state.selectedWaypoint.trackId) : null;
    const selPoiTrack = state.selectedPoi ? getTrackById(state.selectedPoi.trackId) : null;
    if (selTrack && selTrack.waypoints[state.selectedWaypoint.index]) {
      state.selectedPoi = null;
      inspectSelectedWaypoint(selTrack, state.selectedWaypoint.index);
    } else if (selPoiTrack && selPoiTrack.poiWaypoints[state.selectedPoi.index]) {
      state.selectedWaypoint = null;
      inspectGpxWaypoint(selPoiTrack, state.selectedPoi.index);
    } else {
      state.selectedWaypoint = null;
      state.selectedPoi = null;
      if (!state.inspectorMarker) {
        clearPointInspector();
      }
    }

    for (const item of tracksNeedingElev) {
      await fetchElevationsForWaypoints(item.missingWps, item.trackId);
    }
  }

  function suppressMapClickThisTick() {
    state.suppressNextMapClick = true;
    setTimeout(() => {
      state.suppressNextMapClick = false;
    }, 0);
  }

  function createPoiMarkerIcon(isSelected = false) {
    return L.divIcon({
      className: `gpx-wpt-marker${isSelected ? ' selected' : ''}`,
      html: `<svg class="gpx-wpt-pin-svg" width="24" height="32" viewBox="0 0 24 32" aria-hidden="true">
        <path d="M12 1.5C6.201 1.5 1.5 6.201 1.5 12c0 7.875 10.5 18.2 10.5 18.2S22.5 19.875 22.5 12C22.5 6.201 17.799 1.5 12 1.5z" fill="#f59e0b" stroke="#ffffff" stroke-width="2" />
        <circle cx="12" cy="11.5" r="4" fill="#ffffff" />
      </svg>`,
      iconSize: [24, 32],
      iconAnchor: [12, 32],
      popupAnchor: [0, -28]
    });
  }

  /**
   * Renders or updates a track's semi-transparent polyline, standalone <wpt> markers, and track waypoint markers
   */
  function renderTrackOnMap(track) {
    renumberTrackWaypoints(track);

    // Clear existing waypoint markers & standalone <wpt> markers first
    track.markers.forEach((m) => map.removeLayer(m));
    track.markers = [];
    (track.poiMarkers || []).forEach((m) => map.removeLayer(m));
    track.poiMarkers = [];

    // 5.1 If track is hidden, remove polylines and associated markers from map and return
    if (track.visible === false) {
      if (track.polyline && map.hasLayer(track.polyline)) {
        map.removeLayer(track.polyline);
      }
      if (track.hitPolyline && map.hasLayer(track.hitPolyline)) {
        map.removeLayer(track.hitPolyline);
      }
      return;
    }

    const latlngs = track.waypoints.map((w) => [w.lat, w.lng]);
    const isActive = track.id === state.activeTrackId;

    // 1. Polyline (semi-transparent line between points as requested)
    if (!track.polyline) {
      track.polyline = L.polyline(latlngs, {
        color: track.color,
        weight: isActive ? 5 : 4,
        opacity: 0.62, // Semi-transparent line between points
        lineCap: 'round',
        lineJoin: 'round'
      }).addTo(map);

      // Wide transparent hit area for comfortable clicking
      track.hitPolyline = L.polyline(latlngs, {
        color: track.color,
        weight: 18,
        opacity: 0.01
      }).addTo(map);

      const onLineClick = (e) => {
        L.DomEvent.stopPropagation(e);
        suppressMapClickThisTick();
        handleTrackLineClick(track, e.latlng);
      };

      track.polyline.on('click', onLineClick);
      track.hitPolyline.on('click', onLineClick);
    } else {
      if (!map.hasLayer(track.polyline)) {
        track.polyline.addTo(map);
      }
      if (!map.hasLayer(track.hitPolyline)) {
        track.hitPolyline.addTo(map);
      }
      track.polyline.setLatLngs(latlngs);
      track.hitPolyline.setLatLngs(latlngs);
      track.polyline.setStyle({
        color: track.color,
        weight: isActive ? 5 : 4,
        opacity: isActive ? 0.68 : 0.48
      });
    }

    // Standalone GPX <wpt> POI markers (hidden automatically when track.visible === false)
    (track.poiWaypoints || []).forEach((poi, poiIdx) => {
      const isSelectedPoi = Boolean(
        state.selectedPoi &&
        state.selectedPoi.trackId === track.id &&
        state.selectedPoi.index === poiIdx
      );
      const poiMarker = L.marker([poi.lat, poi.lng], {
        icon: createPoiMarkerIcon(isSelectedPoi),
        zIndexOffset: 500,
        title: poi.name || `Waypoint ${poiIdx + 1}`
      }).addTo(map);

      if (poi.name) {
        poiMarker.bindTooltip(escapeHtml(poi.name), {
          direction: 'top',
          offset: [0, -30]
        });
      }

      poiMarker.on('click', async (e) => {
        L.DomEvent.stopPropagation(e);
        suppressMapClickThisTick();

        if (state.movingWaypoint) {
          await dropMovingWaypoint(poiMarker.getLatLng());
          return;
        }

        if (
          state.mode === 'creating' ||
          state.mode === 'extending_after' ||
          state.mode === 'extending_before'
        ) {
          await addWaypointToActiveTrack(poi.lat, poi.lng, poi.ele);
          return;
        }

        inspectGpxWaypoint(track, poiIdx, poiMarker);
      });

      track.poiMarkers.push(poiMarker);
    });

    // 5.2 If waypoints are hidden for this track, keep the line displayed and skip markers
    if (track.showWaypoints === false) {
      return;
    }

    // 2. Waypoint Markers
    track.waypoints.forEach((wp, index) => {
      const isFirst = index === 0;
      const isLast = index === track.waypoints.length - 1;
      const wpName = wp.name || formatWaypointName(index + 1);
      const isMovingThisWp = Boolean(
        state.movingWaypoint &&
        state.movingWaypoint.trackId === track.id &&
        state.movingWaypoint.index === index
      );
      const isSelectedThisWp = Boolean(
        state.selectedWaypoint &&
        state.selectedWaypoint.trackId === track.id &&
        state.selectedWaypoint.index === index
      );

      let markerClass = 'wp-marker wp-mid';
      let size = isActive ? 12 : 10;
      if (isMovingThisWp) {
        markerClass = 'wp-marker wp-moving';
        size = 16;
      } else if (isFirst) {
        markerClass = 'wp-marker wp-start';
        size = 16;
      } else if (isLast && track.waypoints.length > 1) {
        markerClass = 'wp-marker wp-end';
        size = 16;
      }
      if (isSelectedThisWp && !isMovingThisWp) {
        markerClass += ' wp-selected';
      }

      const icon = L.divIcon({
        className: markerClass,
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2]
      });

      const isDraggable = isActive && state.mode === 'editing' && !isMovingThisWp;

      const marker = L.marker([wp.lat, wp.lng], {
        icon,
        draggable: isDraggable,
        interactive: !isMovingThisWp,
        title: wpName
      }).addTo(map);

      // Click on waypoint
      marker.on('click', async (e) => {
        L.DomEvent.stopPropagation(e);
        suppressMapClickThisTick();

        // If currently moving a newly inserted waypoint in edit mode, clicking drops it here
        if (state.movingWaypoint) {
          await dropMovingWaypoint(marker.getLatLng());
          return;
        }

        // When creating or extending a track, disable waypoint selection/popup and instead
        // add a new waypoint at this existing waypoint's position to the active track
        if (
          state.mode === 'creating' ||
          state.mode === 'extending_after' ||
          state.mode === 'extending_before'
        ) {
          await addWaypointToActiveTrack(wp.lat, wp.lng, wp.ele);
          return;
        }

        // Select this waypoint, update Clicked Point Inspector, highlight on elevation profile, and open popup
        selectTrackWaypoint(track, index, { fromProfile: false });
      });

      // Drag waypoint to move location
      marker.on('dragstart', () => {
        pushUndoState('move waypoint');
      });

      marker.on('drag', (e) => {
        const newPos = e.target.getLatLng();
        track.waypoints[index].lat = newPos.lat;
        track.waypoints[index].lng = newPos.lng;
        const updatedLatLngs = track.waypoints.map((w) => [w.lat, w.lng]);
        track.polyline.setLatLngs(updatedLatLngs);
        track.hitPolyline.setLatLngs(updatedLatLngs);
        updateTrackStatsAndUI(track.id, false);
      });

      marker.on('dragend', async (e) => {
        const newPos = e.target.getLatLng();
        track.waypoints[index].lat = newPos.lat;
        track.waypoints[index].lng = newPos.lng;
        state.selectedWaypoint = { trackId: track.id, index };
        renderTrackOnMap(track);
        updateTrackStatsAndUI(track.id);
        inspectSelectedWaypoint(track, index);
        // Re-fetch elevation for moved waypoint
        await fetchElevationsForWaypoints([track.waypoints[index]], track.id);
      });

      track.markers.push(marker);
    });
  }

  /**
   * Drops a currently moving waypoint at `latlng` and finalizes it in the track.
   */
  async function dropMovingWaypoint(latlng) {
    if (!state.movingWaypoint) return;
    const { trackId, index } = state.movingWaypoint;
    state.movingWaypoint = null;

    const track = getTrackById(trackId);
    if (!track || !track.waypoints[index]) {
      setMode(state.mode, state.activeTrackId);
      return;
    }

    if (latlng && typeof latlng.lat === 'number' && typeof latlng.lng === 'number') {
      track.waypoints[index].lat = latlng.lat;
      track.waypoints[index].lng = latlng.lng;
    }

    const droppedWp = track.waypoints[index];
    setMode('editing', track.id);
    await fetchElevationsForWaypoints([droppedWp], track.id);
  }

  /**
   * Handles clicking on a track line:
   * - If currently moving a newly inserted waypoint -> drops the waypoint at the clicked position.
   * - If currently creating or extending a track -> adds a waypoint at the clicked position.
   * - If in edit mode (Requirement 3) -> automatically inserts a waypoint at that point and keeps it selected/moving with the cursor until the next click drops it.
   * - If NOT in edit mode (Requirement 2) -> does NOT enter edit mode yet; offers popup to either Insert Waypoint (which enters edit mode) or Split Track Here (which stays out of edit mode).
   */
  async function handleTrackLineClick(track, clickLatLng) {
    if (state.movingWaypoint) {
      await dropMovingWaypoint(clickLatLng);
      return;
    }

    if (
      state.mode === 'creating' ||
      state.mode === 'extending_after' ||
      state.mode === 'extending_before'
    ) {
      await addWaypointToActiveTrack(clickLatLng.lat, clickLatLng.lng);
      return;
    }

    if (track.waypoints.length < 2) return;
    const segIndex = findClosestSegmentIndex(track.waypoints, clickLatLng);

    // Requirement 3: When in edit mode and clicking on a track, automatically add a waypoint at that point
    // and keep it selected so the user can move it to a new position, then click again to drop it.
    if (state.mode === 'editing') {
      map.closePopup();
      pushUndoState('insert waypoint');
      if (state.activeTrackId !== track.id) {
        state.activeTrackId = track.id;
      }
      track.showWaypoints = true;
      const newIndex = segIndex + 1;
      const newWp = {
        lat: clickLatLng.lat,
        lng: clickLatLng.lng,
        ele: null,
        name: ''
      };
      track.waypoints.splice(newIndex, 0, newWp);
      if (
        state.selectedWaypoint &&
        state.selectedWaypoint.trackId === track.id &&
        state.selectedWaypoint.index >= newIndex
      ) {
        state.selectedWaypoint.index += 1;
      }
      renumberTrackWaypoints(track);
      state.movingWaypoint = { trackId: track.id, index: newIndex };

      el.mapEl.classList.add('crosshair-cursor');
      el.floatingBanner.classList.remove('hidden');
      el.floatingBannerText.textContent = `Moving ${newWp.name}: Move to position, then click to drop waypoint`;

      renderTrackOnMap(track);
      updateTrackStatsAndUI(track.id, false);
      return;
    }

    // Requirement 2: When NOT in edit mode, offer the option to insert a waypoint (entering edit mode)
    // OR split the track at that point into two tracks (without entering edit mode).
    openSegmentInsertPopup(track, segIndex, clickLatLng);
  }

  function minDistToWaypoints(poi, wps) {
    let best = Infinity;
    for (let i = 0; i < wps.length; i++) {
      const d = haversineDistanceMeters(poi.lat, poi.lng, wps[i].lat, wps[i].lng);
      if (d < best) best = d;
    }
    return best;
  }

  function partitionPoiWaypoints(poiList, firstWps, secondWps) {
    const firstPois = [];
    const secondPois = [];
    (poiList || []).forEach((poi) => {
      const d1 = minDistToWaypoints(poi, firstWps);
      const d2 = minDistToWaypoints(poi, secondWps);
      if (d2 < d1) {
        secondPois.push(clonePoiWaypoint(poi));
      } else {
        firstPois.push(clonePoiWaypoint(poi));
      }
    });
    return { firstPois, secondPois };
  }

  /**
   * Splits a track into two tracks starting and ending at clickLatLng without entering edit mode.
   */
  async function splitTrackAtSegment(track, segIndex, clickLatLng) {
    const trackIdx = state.tracks.findIndex((t) => t.id === track.id);
    if (trackIdx === -1 || track.waypoints.length < 2) return;

    pushUndoState('split track');

    const splitLat = clickLatLng.lat;
    const splitLng = clickLatLng.lng;
    const baseName = track.name.replace(/\s*\(Part\s+\d+\)$/i, '');

    const splitWpEnd = { lat: splitLat, lng: splitLng, ele: null, name: '' };
    const splitWpStart = { lat: splitLat, lng: splitLng, ele: null, name: '' };

    const firstWaypoints = [
      ...track.waypoints.slice(0, segIndex + 1).map((w) => ({
        lat: w.lat,
        lng: w.lng,
        ele: w.ele,
        name: w.name
      })),
      splitWpEnd
    ];

    const secondWaypoints = [
      splitWpStart,
      ...track.waypoints.slice(segIndex + 1).map((w) => ({
        lat: w.lat,
        lng: w.lng,
        ele: w.ele,
        name: w.name
      }))
    ];

    const { firstPois, secondPois } = partitionPoiWaypoints(
      track.poiWaypoints,
      firstWaypoints,
      secondWaypoints
    );

    // Update original track as Part 1
    track.name = `${baseName} (Part 1)`;
    track.waypoints = firstWaypoints;
    track.poiWaypoints = firstPois;
    renumberTrackWaypoints(track);
    track.stats = computeTrackStats(track.waypoints);

    // Create Part 2 track right after Part 1
    const secondTrack = createTrackObject(`${baseName} (Part 2)`, secondWaypoints, secondPois);
    secondTrack.visible = track.visible;
    secondTrack.showWaypoints = track.showWaypoints;
    state.tracks.splice(trackIdx + 1, 0, secondTrack);

    if (state.selectedPoi && state.selectedPoi.trackId === track.id) {
      state.selectedPoi = null;
    }

    // Stay out of edit mode (Requirement 2)
    state.activeTrackId = track.id;
    setMode('idle', track.id);
    renderTrackOnMap(track);
    renderTrackOnMap(secondTrack);
    updateTrackStatsAndUI(track.id);

    // Fetch elevation for the split point and update both tracks
    const elev = await fetchSinglePointElevation(splitLat, splitLng);
    if (elev !== null) {
      splitWpEnd.ele = elev;
      splitWpStart.ele = elev;
      track.stats = computeTrackStats(track.waypoints);
      secondTrack.stats = computeTrackStats(secondTrack.waypoints);
      updateTrackStatsAndUI(state.activeTrackId);
    } else {
      const errMsg = 'Elevation error: Could not retrieve elevation data for the split waypoint.';
      track.elevState.errorText = errMsg;
      secondTrack.elevState.errorText = errMsg;
      updateTrackStatsAndUI(state.activeTrackId);
    }
  }

  /**
   * Splits a track into two tracks at an intermediate waypoint, duplicating the waypoint
   * so Part 1 ends at it and Part 2 starts at it.
   */
  async function splitTrackAtWaypoint(track, wpIndex) {
    const trackIdx = state.tracks.findIndex((t) => t.id === track.id);
    if (trackIdx === -1 || wpIndex <= 0 || wpIndex >= track.waypoints.length - 1) return;

    pushUndoState('split track');

    const baseName = track.name.replace(/\s*\(Part\s+\d+\)$/i, '');

    const firstWaypoints = track.waypoints.slice(0, wpIndex + 1).map((w) => ({
      lat: w.lat,
      lng: w.lng,
      ele: w.ele,
      name: w.name
    }));

    const secondWaypoints = track.waypoints.slice(wpIndex).map((w) => ({
      lat: w.lat,
      lng: w.lng,
      ele: w.ele,
      name: w.name
    }));

    const { firstPois, secondPois } = partitionPoiWaypoints(
      track.poiWaypoints,
      firstWaypoints,
      secondWaypoints
    );

    // Update original track as Part 1 ending at this waypoint
    track.name = `${baseName} (Part 1)`;
    track.waypoints = firstWaypoints;
    track.poiWaypoints = firstPois;
    renumberTrackWaypoints(track);
    track.stats = computeTrackStats(track.waypoints);

    // Create Part 2 track right after Part 1 starting with a duplicate of this waypoint
    const secondTrack = createTrackObject(`${baseName} (Part 2)`, secondWaypoints, secondPois);
    renumberTrackWaypoints(secondTrack);
    secondTrack.visible = track.visible;
    secondTrack.showWaypoints = track.showWaypoints;
    state.tracks.splice(trackIdx + 1, 0, secondTrack);

    if (state.selectedPoi && state.selectedPoi.trackId === track.id) {
      state.selectedPoi = null;
    }

    if (state.selectedWaypoint && state.selectedWaypoint.trackId === track.id) {
      state.selectedWaypoint = { trackId: track.id, index: wpIndex };
      inspectSelectedWaypoint(track, wpIndex);
    }

    state.activeTrackId = track.id;
    setMode('idle', track.id);
    renderTrackOnMap(track);
    renderTrackOnMap(secondTrack);
    updateTrackStatsAndUI(track.id);
  }

  /**
   * Opens popup when clicking on a line segment between two waypoints when not in edit mode (Requirement 2)
   */
  function openSegmentInsertPopup(track, segIndex, clickLatLng) {
    const formattedCoords = formatLatLon5(clickLatLng.lat, clickLatLng.lng);
    const wpFrom = formatWaypointName(segIndex + 1);
    const wpTo = formatWaypointName(segIndex + 2);
    const container = document.createElement('div');
    container.innerHTML = `
      <div class="popup-title">
        <span>Track Segment (${wpFrom} &rarr; ${wpTo})</span>
      </div>
      <div class="popup-coords">
        <div class="coords-row">
          <span>${formattedCoords}</span>
          <button type="button" class="copy-coords-btn" data-lat="${clickLatLng.lat}" data-lng="${clickLatLng.lng}" title="Copy coordinates">Copy</button>
        </div>
      </div>
      <div class="popup-detail">
        Track: <strong>${escapeHtml(track.name)}</strong>
      </div>
      <div class="popup-actions">
        <button type="button" class="popup-btn primary" id="popup-insert-between-btn">
          + Insert Waypoint Here (${wpFrom} &ndash; ${wpTo})
        </button>
        <button type="button" class="popup-btn accent" id="popup-split-track-btn">
          &#9986; Split Track Here
        </button>
        ${buildExternalMapLinksHtml(clickLatLng.lat, clickLatLng.lng)}
      </div>
    `;

    const popup = L.popup({ closeButton: true, autoPan: true })
      .setLatLng(clickLatLng)
      .setContent(container)
      .openOn(map);

    const insertBtn = container.querySelector('#popup-insert-between-btn');
    insertBtn.addEventListener('click', async () => {
      map.closePopup(popup);
      pushUndoState('insert waypoint');
      const newWp = {
        lat: clickLatLng.lat,
        lng: clickLatLng.lng,
        ele: null,
        name: ''
      };
      track.showWaypoints = true;
      track.waypoints.splice(segIndex + 1, 0, newWp);
      if (
        state.selectedWaypoint &&
        state.selectedWaypoint.trackId === track.id &&
        state.selectedWaypoint.index >= segIndex + 1
      ) {
        state.selectedWaypoint.index += 1;
      }
      renumberTrackWaypoints(track);
      enterEditMode(track.id);
      await fetchElevationsForWaypoints([newWp], track.id);
    });

    const splitBtn = container.querySelector('#popup-split-track-btn');
    splitBtn.addEventListener('click', async () => {
      map.closePopup(popup);
      await splitTrackAtSegment(track, segIndex, clickLatLng);
    });
  }

  /**
   * Opens popup when clicking a waypoint (Edit requirements #2, #6, #7):
   * - Option to delete waypoint
   * - If first waypoint (index 0): option to add waypoint BEFORE
   * - If last waypoint (index length - 1): option to add waypoint AFTER
   */
  function openWaypointActionPopup(track, index, latlng) {
    const wp = track.waypoints[index];
    if (!wp) return;

    const isFirst = index === 0;
    const isLast = index === track.waypoints.length - 1;
    const canSplitHere = !isFirst && !isLast;
    const total = track.waypoints.length;
    const wpName = wp.name || formatWaypointName(index + 1);

    let badgeRole = 'Intermediate Waypoint';
    if (isFirst && isLast) badgeRole = 'Single Waypoint';
    else if (isFirst) badgeRole = 'Start Waypoint (First)';
    else if (isLast) badgeRole = 'End Waypoint (Last)';

    const elevStr = typeof wp.ele === 'number' && !isNaN(wp.ele) ? `${wp.ele} m` : 'Fetching...';
    const formattedCoords = formatLatLon5(wp.lat, wp.lng);
    const distInfo = computeWaypointTrackDistances(track.waypoints, index);

    const container = document.createElement('div');
    container.innerHTML = `
      <div class="popup-title">
        <span>${escapeHtml(wpName)} (${index + 1} of ${total})</span>
      </div>
      <div class="popup-coords">
        <div class="coords-row">
          <span>${formattedCoords}</span>
          <button type="button" class="copy-coords-btn" data-lat="${wp.lat}" data-lng="${wp.lng}" title="Copy coordinates">Copy</button>
        </div>
        <div id="active-wp-popup-elev" data-track-id="${track.id}" data-wp-index="${index}" style="margin-top:3px;">Elevation: ${elevStr}</div>
        <div style="margin-top:3px;">From Start: ${distInfo.fromStartText}</div>
        <div style="margin-top:2px;">From End: ${distInfo.fromEndText}</div>
      </div>
      <div class="popup-detail">
        ${badgeRole} &bull; <em>Drag marker to move</em>
      </div>
      <div class="popup-actions">
        ${isFirst ? `
          <button type="button" class="popup-btn accent" id="popup-add-before-btn">
            &larr; Add Waypoint Before ${escapeHtml(wpName)}
          </button>
        ` : ''}
        ${isLast ? `
          <button type="button" class="popup-btn primary" id="popup-add-after-btn">
            + Add Waypoint After ${escapeHtml(wpName)} &rarr;
          </button>
        ` : ''}
        ${canSplitHere ? `
          <button type="button" class="popup-btn accent" id="popup-split-wp-btn">
            &#9986; Split Track Here (${escapeHtml(wpName)})
          </button>
        ` : ''}
        <button type="button" class="popup-btn danger" id="popup-delete-wp-btn">
          Delete ${escapeHtml(wpName)}
        </button>
        ${buildExternalMapLinksHtml(wp.lat, wp.lng)}
      </div>
    `;

    const popup = L.popup({ closeButton: true, offset: [0, -6] })
      .setLatLng(latlng)
      .setContent(container)
      .openOn(map);

    const addBeforeBtn = container.querySelector('#popup-add-before-btn');
    if (addBeforeBtn) {
      addBeforeBtn.addEventListener('click', () => {
        map.closePopup(popup);
        setMode('extending_before', track.id);
      });
    }

    const addAfterBtn = container.querySelector('#popup-add-after-btn');
    if (addAfterBtn) {
      addAfterBtn.addEventListener('click', () => {
        map.closePopup(popup);
        setMode('extending_after', track.id);
      });
    }

    const splitWpBtn = container.querySelector('#popup-split-wp-btn');
    if (splitWpBtn) {
      splitWpBtn.addEventListener('click', async () => {
        map.closePopup(popup);
        await splitTrackAtWaypoint(track, index);
      });
    }

    const deleteBtn = container.querySelector('#popup-delete-wp-btn');
    if (deleteBtn) {
      deleteBtn.addEventListener('click', () => {
        map.closePopup(popup);
        pushUndoState('delete waypoint');
        track.waypoints.splice(index, 1);
        renumberTrackWaypoints(track);
        if (state.selectedWaypoint && state.selectedWaypoint.trackId === track.id) {
          if (state.selectedWaypoint.index === index) {
            clearPointInspector();
          } else if (state.selectedWaypoint.index > index) {
            state.selectedWaypoint.index -= 1;
            inspectSelectedWaypoint(track, state.selectedWaypoint.index);
          }
        }
        renderTrackOnMap(track);
        updateTrackStatsAndUI(track.id);
      });
    }
  }

  // ==================== MODES & WORKFLOWS ====================
  function setMode(newMode, trackId = state.activeTrackId) {
    state.mode = newMode;
    if (trackId !== undefined) {
      state.activeTrackId = trackId;
    }

    clearPreviewLine();

    const activeTrack = getActiveTrack();

    // Update UI classes
    el.modeBanner.className = 'mode-banner';
    if (el.btnNewTrack) el.btnNewTrack.classList.remove('active-drawing');
    el.mapEl.classList.remove('crosshair-cursor');
    el.floatingBanner.classList.add('hidden');
    el.modeActions.classList.add('hidden');

    if (newMode === 'idle') {
      el.modeBanner.classList.add('mode-idle');
      el.modeTitle.textContent = 'Explore Mode';
      el.modeDesc.innerHTML = 'Click any point on the map for coordinates, elevation &amp; place info, or click any track to edit.';
    } else if (newMode === 'creating') {
      el.modeBanner.classList.add('mode-creating');
      if (el.btnNewTrack) el.btnNewTrack.classList.add('active-drawing');
      el.mapEl.classList.add('crosshair-cursor');
      el.modeTitle.textContent = `Creating: ${activeTrack ? activeTrack.name : 'Track'}`;
      el.modeDesc.innerHTML = 'Click anywhere on the map to add waypoints. Press <kbd>Esc</kbd> to finish creating.';
      el.modeActions.classList.remove('hidden');
      el.floatingBanner.classList.remove('hidden');
      el.floatingBannerText.textContent = 'Creating Track: Click map to add waypoints';
    } else if (newMode === 'editing') {
      el.modeBanner.classList.add('mode-editing');
      el.modeTitle.textContent = `Editing: ${activeTrack ? activeTrack.name : 'Track'}`;
      el.modeDesc.innerHTML = 'Drag waypoints to move, click a waypoint to delete or extend start/end, or click the line to insert a waypoint.';
      el.modeActions.classList.remove('hidden');
      el.floatingBanner.classList.remove('hidden');
      el.floatingBannerText.textContent = `Editing ${activeTrack ? activeTrack.name : 'Track'}`;
    } else if (newMode === 'extending_after') {
      el.modeBanner.classList.add('mode-extending');
      el.mapEl.classList.add('crosshair-cursor');
      el.modeTitle.textContent = 'Adding Waypoints After End';
      el.modeDesc.innerHTML = 'Click on the map to append new waypoints after the last waypoint. Press <kbd>Esc</kbd> to return to Edit Mode.';
      el.modeActions.classList.remove('hidden');
      el.floatingBanner.classList.remove('hidden');
      el.floatingBannerText.textContent = 'Click map to add waypoint AFTER last point (Esc to stop)';
    } else if (newMode === 'extending_before') {
      el.modeBanner.classList.add('mode-extending');
      el.mapEl.classList.add('crosshair-cursor');
      el.modeTitle.textContent = 'Adding Waypoints Before Start';
      el.modeDesc.innerHTML = 'Click on the map to prepend new waypoints before the first waypoint. Press <kbd>Esc</kbd> to return to Edit Mode.';
      el.modeActions.classList.remove('hidden');
      el.floatingBanner.classList.remove('hidden');
      el.floatingBannerText.textContent = 'Click map to add waypoint BEFORE first point (Esc to stop)';
    }

    // Re-render all tracks so active track highlights and enables marker dragging
    state.tracks.forEach((t) => renderTrackOnMap(t));
    updateTrackStatsAndUI(state.activeTrackId);
  }

  function startNewTrack() {
    map.closePopup();
    const newTrack = createTrackObject(`Track ${state.nextTrackNumber++}`, []);
    state.tracks.push(newTrack);
    state.activeTrackId = newTrack.id;
    setMode('creating', newTrack.id);
  }

  function enterEditMode(trackId) {
    const track = getTrackById(trackId);
    if (!track) return;
    state.activeTrackId = track.id;
    setMode('editing', track.id);
  }

  function finishCurrentMode() {
    map.closePopup();
    if (state.movingWaypoint) {
      dropMovingWaypoint(null);
      return;
    }
    if (state.mode === 'extending_after' || state.mode === 'extending_before') {
      setMode('editing', state.activeTrackId);
      return;
    }

    // If finishing creation of an empty track, remove it
    const active = getActiveTrack();
    if (state.mode === 'creating' && active && active.waypoints.length === 0) {
      deleteTrack(active.id);
      return;
    }

    setMode('idle', state.activeTrackId);
  }

  function deleteTrack(trackId) {
    const idx = state.tracks.findIndex((t) => t.id === trackId);
    if (idx === -1) return;
    const t = state.tracks[idx];
    if (t.waypoints.length > 0 || (t.poiWaypoints && t.poiWaypoints.length > 0)) {
      pushUndoState('delete track');
    }
    if (t.polyline) map.removeLayer(t.polyline);
    if (t.hitPolyline) map.removeLayer(t.hitPolyline);
    t.markers.forEach((m) => map.removeLayer(m));
    (t.poiMarkers || []).forEach((m) => map.removeLayer(m));
    state.tracks.splice(idx, 1);

    if (
      (state.selectedWaypoint && state.selectedWaypoint.trackId === trackId) ||
      (state.selectedPoi && state.selectedPoi.trackId === trackId)
    ) {
      clearPointInspector();
    }

    if (state.activeTrackId === trackId) {
      state.activeTrackId = state.tracks.length > 0 ? state.tracks[state.tracks.length - 1].id : null;
      setMode('idle', state.activeTrackId);
    } else {
      updateTrackStatsAndUI(state.activeTrackId);
    }
  }

  // Rubber-band preview line during creation / extension
  function updatePreviewLine(cursorLatLng) {
    const track = getActiveTrack();
    if (!track || track.waypoints.length === 0) {
      clearPreviewLine();
      return;
    }

    let anchorWp = null;
    if (state.mode === 'creating' || state.mode === 'extending_after') {
      anchorWp = track.waypoints[track.waypoints.length - 1];
    } else if (state.mode === 'extending_before') {
      anchorWp = track.waypoints[0];
    } else {
      clearPreviewLine();
      return;
    }

    const latlngs = [
      [anchorWp.lat, anchorWp.lng],
      [cursorLatLng.lat, cursorLatLng.lng]
    ];

    if (!state.previewLine) {
      state.previewLine = L.polyline(latlngs, {
        color: track.color,
        weight: 3,
        opacity: 0.5,
        dashArray: '6, 6',
        interactive: false
      }).addTo(map);
    } else {
      state.previewLine.setLatLngs(latlngs);
      state.previewLine.setStyle({ color: track.color });
    }
  }

  function clearPreviewLine() {
    if (state.previewLine) {
      map.removeLayer(state.previewLine);
      state.previewLine = null;
    }
  }

  // ==================== MAP INTERACTION EVENTS ====================
  map.on('mousemove', (e) => {
    el.cursorCoords.textContent = formatLatLon5(e.latlng.lat, e.latlng.lng);
    el.copyCursorCoordsBtn.dataset.lat = e.latlng.lat;
    el.copyCursorCoordsBtn.dataset.lng = e.latlng.lng;
    el.copyCursorCoordsBtn.classList.remove('hidden');

    // If positioning a newly created waypoint in edit mode, move it live with the cursor
    if (state.movingWaypoint) {
      const movingTrack = getTrackById(state.movingWaypoint.trackId);
      const idx = state.movingWaypoint.index;
      if (movingTrack && movingTrack.waypoints[idx]) {
        movingTrack.waypoints[idx].lat = e.latlng.lat;
        movingTrack.waypoints[idx].lng = e.latlng.lng;
        if (movingTrack.markers[idx]) {
          movingTrack.markers[idx].setLatLng(e.latlng);
        }
        const updatedLatLngs = movingTrack.waypoints.map((w) => [w.lat, w.lng]);
        if (movingTrack.polyline) movingTrack.polyline.setLatLngs(updatedLatLngs);
        if (movingTrack.hitPolyline) movingTrack.hitPolyline.setLatLngs(updatedLatLngs);
        updateTrackStatsAndUI(movingTrack.id, false);
      }
      return;
    }

    if (state.mode === 'creating' || state.mode === 'extending_after' || state.mode === 'extending_before') {
      updatePreviewLine(e.latlng);
    }
  });

  async function addWaypointToActiveTrack(lat, lng, existingEle = null) {
    const activeTrack = getActiveTrack();
    if (!activeTrack) return;

    if (
      state.mode !== 'creating' &&
      state.mode !== 'extending_after' &&
      state.mode !== 'extending_before'
    ) {
      return;
    }

    pushUndoState('add waypoint');

    const hasValidEle = typeof existingEle === 'number' && !isNaN(existingEle);
    const wp = {
      lat,
      lng,
      ele: hasValidEle ? existingEle : null
    };

    if (state.mode === 'creating' || state.mode === 'extending_after') {
      activeTrack.waypoints.push(wp);
    } else if (state.mode === 'extending_before') {
      activeTrack.waypoints.unshift(wp);
      if (state.selectedWaypoint && state.selectedWaypoint.trackId === activeTrack.id) {
        state.selectedWaypoint.index += 1;
      }
    }

    renderTrackOnMap(activeTrack);
    updateTrackStatsAndUI(activeTrack.id);

    if (!hasValidEle) {
      await fetchElevationsForWaypoints([wp], activeTrack.id);
    }
  }

  map.on('click', async (e) => {
    if (state.suppressNextMapClick) {
      state.suppressNextMapClick = false;
      return;
    }

    // If positioning a newly inserted waypoint in edit mode, clicking drops it here
    if (state.movingWaypoint) {
      await dropMovingWaypoint(e.latlng);
      return;
    }

    const { lat, lng } = e.latlng;
    const activeTrack = getActiveTrack();

    // 1. Creating a new track or extending (after end / before start)
    if (
      (state.mode === 'creating' ||
        state.mode === 'extending_after' ||
        state.mode === 'extending_before') &&
      activeTrack
    ) {
      await addWaypointToActiveTrack(lat, lng);
      return;
    }

    // 2. In Idle or Editing mode: clicking empty map inspects that point (Requirement #4)
    inspectMapPoint(lat, lng);
  });

  // Escape key to finish track creation / extension / editing, Ctrl/Cmd+Z to Undo, Ctrl/Cmd+P to Print
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') {
      e.preventDefault();
      printMapWindow();
      return;
    }

    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
      const target = e.target;
      const isEditable =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      if (!isEditable) {
        e.preventDefault();
        performUndo();
        return;
      }
    }

    if (e.key === 'Escape') {
      if (!el.saveModal.classList.contains('hidden')) {
        closeSaveModal();
        return;
      }
      if (state.mode !== 'idle') {
        finishCurrentMode();
      }
    }
  });

  if (el.btnNewTrack) {
    el.btnNewTrack.addEventListener('click', () => {
      if (state.mode === 'creating') {
        finishCurrentMode();
      } else {
        startNewTrack();
      }
    });
  }

  el.btnFinishMode.addEventListener('click', finishCurrentMode);
  el.floatingBannerBtn.addEventListener('click', finishCurrentMode);

  // ==================== POINT INSPECTOR (CLICK ANY POINT OR WAYPOINT FOR INFO) ====================
  function clearPointInspector() {
    state.inspectorRequestId += 1;
    if (state.inspectorMarker) {
      map.removeLayer(state.inspectorMarker);
      state.inspectorMarker = null;
    }
    const hadSelectedWp = Boolean(state.selectedWaypoint);
    const prevTrackId = state.selectedWaypoint?.trackId || null;
    state.selectedWaypoint = null;

    const hadSelectedPoi = Boolean(state.selectedPoi);
    const prevPoiTrackId = state.selectedPoi?.trackId || null;
    state.selectedPoi = null;

    el.btnClearInspector.classList.add('hidden');
    el.pointInspector.innerHTML = `<p class="empty-state-sm">Click any point on the map (when not drawing) to inspect its coordinates, elevation, and address.</p>`;

    if (hadSelectedWp || hadSelectedPoi) {
      map.closePopup();
      const rerenderIds = new Set([prevTrackId, prevPoiTrackId].filter(Boolean));
      rerenderIds.forEach((tid) => {
        const t = getTrackById(tid);
        if (t) renderTrackOnMap(t);
      });
      const activeTrack = getActiveTrack();
      if (activeTrack) {
        drawElevationProfile(activeTrack);
      }
    }
  }

  /**
   * Selects a waypoint on `track` at `index`:
   * - Clears any previous selection in the Clicked Point Inspector and populates it with this waypoint
   * - Highlights the waypoint on the elevation profile graph and on the map
   * - Enters Edit Mode on the track (if in Explore/Idle mode) and opens the standard waypoint popup
   */
  function selectTrackWaypoint(track, index, { fromProfile = false } = {}) {
    if (!track || !track.waypoints[index]) return;

    if (fromProfile) {
      let visibilityChanged = false;
      if (track.visible === false) {
        track.visible = true;
        visibilityChanged = true;
      }
      if (track.showWaypoints === false) {
        track.showWaypoints = true;
        visibilityChanged = true;
      }
      if (visibilityChanged) {
        renderTrackOnMap(track);
      }
    }

    if (state.selectedPoi) {
      const prevPoiTrack = getTrackById(state.selectedPoi.trackId);
      state.selectedPoi = null;
      if (prevPoiTrack && prevPoiTrack.id !== track.id) {
        renderTrackOnMap(prevPoiTrack);
      }
    }

    state.selectedWaypoint = { trackId: track.id, index };

    if (state.activeTrackId !== track.id || state.mode === 'idle') {
      enterEditMode(track.id);
    } else {
      renderTrackOnMap(track);
      updateTrackStatsAndUI(track.id);
    }

    const wp = track.waypoints[index];
    const wpLatLng = L.latLng(wp.lat, wp.lng);

    if (fromProfile && !map.getBounds().contains(wpLatLng)) {
      map.panTo(wpLatLng);
    }

    inspectSelectedWaypoint(track, index);
    openWaypointActionPopup(track, index, wpLatLng);
  }

  async function inspectSelectedWaypoint(track, index) {
    if (!track || !track.waypoints[index]) return;

    const reqId = ++state.inspectorRequestId;

    if (state.inspectorMarker) {
      map.removeLayer(state.inspectorMarker);
      state.inspectorMarker = null;
    }

    if (state.selectedPoi) {
      const prevPoiTrack = getTrackById(state.selectedPoi.trackId);
      state.selectedPoi = null;
      if (prevPoiTrack && prevPoiTrack.id !== track.id) {
        renderTrackOnMap(prevPoiTrack);
      }
    }

    el.btnClearInspector.classList.remove('hidden');

    const wp = track.waypoints[index];
    const wpName = wp.name || formatWaypointName(index + 1);
    const total = track.waypoints.length;
    const formattedCoords = formatLatLon5(wp.lat, wp.lng);
    const hasEle = typeof wp.ele === 'number' && !isNaN(wp.ele);
    const elevText = hasEle
      ? `${wp.ele} m (${Math.round(wp.ele * 3.28084)} ft)`
      : 'Fetching...';
    const distInfo = computeWaypointTrackDistances(track.waypoints, index);

    el.pointInspector.innerHTML = `
      <div class="inspector-grid">
        <span class="inspector-key">Waypoint:</span>
        <span class="inspector-val"><strong>${escapeHtml(wpName)}</strong> (${index + 1} of ${total})</span>
        <span class="inspector-key">Lat, Lon:</span>
        <span class="inspector-val coords-row">
          <span>${formattedCoords}</span>
          <button type="button" class="copy-coords-btn" data-lat="${wp.lat}" data-lng="${wp.lng}" title="Copy coordinates">Copy</button>
        </span>
        <span class="inspector-key">Elevation:</span>
        <span class="inspector-val" id="insp-elev" data-track-id="${track.id}" data-wp-index="${index}">${elevText}</span>
        <span class="inspector-key">From Start:</span>
        <span class="inspector-val">${distInfo.fromStartText}</span>
        <span class="inspector-key">From End:</span>
        <span class="inspector-val">${distInfo.fromEndText}</span>
      </div>
      <div class="inspector-address" id="insp-addr">Looking up OSM place info...</div>
      ${buildExternalMapLinksHtml(wp.lat, wp.lng)}
    `;

    const placeData = await reverseGeocodeNominatim(wp.lat, wp.lng);
    if (state.inspectorRequestId !== reqId) return;

    const placeName = placeData?.display_name || 'Open area / Unnamed location';
    const category = placeData?.type ? `${placeData.class || ''}: ${placeData.type}`.replace(/^:\s*/, '') : '';
    const inspAddrEl = document.getElementById('insp-addr');
    if (inspAddrEl) {
      inspAddrEl.innerHTML = `
        ${category ? `<strong style="color:#10b981;text-transform:capitalize;">${escapeHtml(category)}</strong><br/>` : ''}
        ${escapeHtml(placeName)}
      `;
    }
  }

  /**
   * Inspects a standalone GPX <wpt> marker in both the Clicked Point Inspector and map popup.
   */
  async function inspectGpxWaypoint(track, poiIndex) {
    if (!track || !track.poiWaypoints || !track.poiWaypoints[poiIndex]) return;

    const reqId = ++state.inspectorRequestId;
    const poi = track.poiWaypoints[poiIndex];

    if (state.inspectorMarker) {
      map.removeLayer(state.inspectorMarker);
      state.inspectorMarker = null;
    }

    const prevWpTrackId = state.selectedWaypoint?.trackId || null;
    state.selectedWaypoint = null;

    const prevPoiTrackId = state.selectedPoi?.trackId || null;
    state.selectedPoi = { trackId: track.id, index: poiIndex };

    const prevActiveId = state.activeTrackId;
    state.activeTrackId = track.id;

    const rerenderIds = new Set([prevWpTrackId, prevPoiTrackId, prevActiveId, track.id].filter(Boolean));
    rerenderIds.forEach((tid) => {
      const t = getTrackById(tid);
      if (t) renderTrackOnMap(t);
    });
    updateTrackStatsAndUI(track.id);

    el.btnClearInspector.classList.remove('hidden');

    const titleText = poi.name || `Waypoint ${poiIndex + 1}`;
    const formattedCoords = formatLatLon5(poi.lat, poi.lng);
    const hasEle = typeof poi.ele === 'number' && !isNaN(poi.ele);
    const initialElevText = hasEle
      ? `${poi.ele} m (${Math.round(poi.ele * 3.28084)} ft)`
      : 'Loading...';

    const typeParts = [];
    if (poi.type) typeParts.push(poi.type);
    if (poi.sym && poi.sym !== poi.type) typeParts.push(poi.sym);
    const typeSymText = typeParts.join(' / ');

    el.pointInspector.innerHTML = `
      <div class="inspector-grid">
        <span class="inspector-key">Waypoint:</span>
        <span class="inspector-val"><strong>${escapeHtml(titleText)}</strong></span>
        <span class="inspector-key">Track:</span>
        <span class="inspector-val">${escapeHtml(track.name)}</span>
        ${poi.desc ? `
          <span class="inspector-key">Description:</span>
          <span class="inspector-val">${escapeHtml(poi.desc)}</span>
        ` : ''}
        ${poi.cmt ? `
          <span class="inspector-key">Comment:</span>
          <span class="inspector-val">${escapeHtml(poi.cmt)}</span>
        ` : ''}
        ${typeSymText ? `
          <span class="inspector-key">Type / Symbol:</span>
          <span class="inspector-val">${escapeHtml(typeSymText)}</span>
        ` : ''}
        <span class="inspector-key">Lat, Lon:</span>
        <span class="inspector-val coords-row">
          <span>${formattedCoords}</span>
          <button type="button" class="copy-coords-btn" data-lat="${poi.lat}" data-lng="${poi.lng}" title="Copy coordinates">Copy</button>
        </span>
        <span class="inspector-key">Elevation:</span>
        <span class="inspector-val" id="insp-elev">${initialElevText}</span>
      </div>
      <div class="inspector-address" id="insp-addr">Looking up OSM place info...</div>
      ${buildExternalMapLinksHtml(poi.lat, poi.lng)}
    `;

    const popupContainer = document.createElement('div');
    popupContainer.innerHTML = `
      <div class="popup-title">
        <span>${escapeHtml(titleText)}</span>
      </div>
      <div class="popup-coords">
        <div class="coords-row">
          <span>${formattedCoords}</span>
          <button type="button" class="copy-coords-btn" data-lat="${poi.lat}" data-lng="${poi.lng}" title="Copy coordinates">Copy</button>
        </div>
        <div id="active-poi-popup-elev" style="margin-top:3px;">Elevation: ${initialElevText}</div>
      </div>
      <div class="popup-detail">
        ${poi.desc ? `<div>${escapeHtml(poi.desc)}</div>` : ''}
        ${typeSymText ? `<div>Type: ${escapeHtml(typeSymText)}</div>` : ''}
        <div>Track: <strong>${escapeHtml(track.name)}</strong></div>
      </div>
      <div class="popup-actions">
        ${buildExternalMapLinksHtml(poi.lat, poi.lng)}
      </div>
    `;

    L.popup({ closeButton: true, offset: [0, -24], autoPan: true })
      .setLatLng([poi.lat, poi.lng])
      .setContent(popupContainer)
      .openOn(map);

    const [elev, placeData] = await Promise.all([
      hasEle ? Promise.resolve(poi.ele) : fetchSinglePointElevation(poi.lat, poi.lng),
      reverseGeocodeNominatim(poi.lat, poi.lng)
    ]);

    if (state.inspectorRequestId !== reqId) return;

    const elevText = elev !== null ? `${elev} m (${Math.round(elev * 3.28084)} ft)` : 'N/A';
    const inspElevEl = document.getElementById('insp-elev');
    if (inspElevEl) inspElevEl.textContent = elevText;

    const popupElevEl = document.getElementById('active-poi-popup-elev');
    if (popupElevEl) popupElevEl.textContent = `Elevation: ${elevText}`;

    const placeName = placeData?.display_name || 'Open area / Unnamed location';
    const category = placeData?.type ? `${placeData.class || ''}: ${placeData.type}`.replace(/^:\s*/, '') : '';
    const inspAddrEl = document.getElementById('insp-addr');
    if (inspAddrEl) {
      inspAddrEl.innerHTML = `
        ${category ? `<strong style="color:#10b981;text-transform:capitalize;">${escapeHtml(category)}</strong><br/>` : ''}
        ${escapeHtml(placeName)}
      `;
    }
  }

  async function inspectMapPoint(lat, lng) {
    const reqId = ++state.inspectorRequestId;

    if (state.inspectorMarker) {
      map.removeLayer(state.inspectorMarker);
    }

    if (state.selectedWaypoint || state.selectedPoi) {
      const prevTrack = state.selectedWaypoint ? getTrackById(state.selectedWaypoint.trackId) : null;
      const prevPoiTrack = state.selectedPoi ? getTrackById(state.selectedPoi.trackId) : null;
      state.selectedWaypoint = null;
      state.selectedPoi = null;
      if (prevTrack) {
        renderTrackOnMap(prevTrack);
      }
      if (prevPoiTrack && prevPoiTrack !== prevTrack) {
        renderTrackOnMap(prevPoiTrack);
      }
      const activeTrack = getActiveTrack();
      if (activeTrack) {
        drawElevationProfile(activeTrack);
      }
    }

    el.btnClearInspector.classList.remove('hidden');

    // Place marker & open loading popup
    state.inspectorMarker = L.circleMarker([lat, lng], {
      radius: 7,
      color: '#ffffff',
      weight: 2,
      fillColor: '#10b981',
      fillOpacity: 0.9
    }).addTo(map);

    const formattedCoords = formatLatLon5(lat, lng);

    const initialHtml = `
      <div class="popup-title">Point Information</div>
      <div class="popup-coords">
        <div class="coords-row">
          <span>${formattedCoords}</span>
          <button type="button" class="copy-coords-btn" data-lat="${lat}" data-lng="${lng}" title="Copy coordinates">Copy</button>
        </div>
      </div>
      <div class="popup-detail">Fetching elevation &amp; place details...</div>
      <div class="popup-actions">
        ${buildExternalMapLinksHtml(lat, lng)}
      </div>
    `;

    state.inspectorMarker.bindPopup(initialHtml).openPopup();

    el.pointInspector.innerHTML = `
      <div class="inspector-grid">
        <span class="inspector-key">Lat, Lon:</span>
        <span class="inspector-val coords-row">
          <span>${formattedCoords}</span>
          <button type="button" class="copy-coords-btn" data-lat="${lat}" data-lng="${lng}" title="Copy coordinates">Copy</button>
        </span>
        <span class="inspector-key">Elevation:</span>
        <span class="inspector-val" id="insp-elev">Loading...</span>
      </div>
      <div class="inspector-address" id="insp-addr">Looking up OSM place info...</div>
      ${buildExternalMapLinksHtml(lat, lng)}
    `;

    // Fetch Elevation & Nominatim Reverse Geocode in parallel
    const [elev, placeData] = await Promise.all([
      fetchSinglePointElevation(lat, lng),
      reverseGeocodeNominatim(lat, lng)
    ]);

    if (state.inspectorRequestId !== reqId) return;

    const elevText = elev !== null ? `${elev} m (${Math.round(elev * 3.28084)} ft)` : 'N/A';
    const placeName = placeData?.display_name || 'Open area / Unnamed location';
    const category = placeData?.type ? `${placeData.class || ''}: ${placeData.type}`.replace(/^:\s*/, '') : '';

    // Update Sidebar Inspector
    const inspElevEl = document.getElementById('insp-elev');
    const inspAddrEl = document.getElementById('insp-addr');
    if (inspElevEl) inspElevEl.textContent = elevText;
    if (inspAddrEl) {
      inspAddrEl.innerHTML = `
        ${category ? `<strong style="color:#10b981;text-transform:capitalize;">${escapeHtml(category)}</strong><br/>` : ''}
        ${escapeHtml(placeName)}
      `;
    }

    // Update Map Popup if still open
    if (state.inspectorMarker && map.hasLayer(state.inspectorMarker)) {
      const popupContent = document.createElement('div');
      popupContent.innerHTML = `
        <div class="popup-title">
          <span>${escapeHtml(placeData?.name || 'Clicked Point')}</span>
        </div>
        <div class="popup-coords">
          <div class="coords-row">
            <span>${formattedCoords}</span>
            <button type="button" class="copy-coords-btn" data-lat="${lat}" data-lng="${lng}" title="Copy coordinates">Copy</button>
          </div>
          <div style="margin-top:3px;">Elev: ${elevText}</div>
        </div>
        <div class="popup-detail">${escapeHtml(placeName)}</div>
        <div class="popup-actions">
          <button type="button" class="popup-btn primary" id="insp-start-track-here">Start New Track Here</button>
          ${buildExternalMapLinksHtml(lat, lng)}
        </div>
      `;

      state.inspectorMarker.setPopupContent(popupContent);
      const startBtn = popupContent.querySelector('#insp-start-track-here');
      if (startBtn) {
        startBtn.addEventListener('click', () => {
          map.closePopup();
          pushUndoState('start new track');
          startNewTrack();
          const active = getActiveTrack();
          const wp = { lat, lng, ele: elev };
          active.waypoints.push(wp);
          renderTrackOnMap(active);
          updateTrackStatsAndUI(active.id);
        });
      }
    }
  }

  async function reverseGeocodeNominatim(lat, lng) {
    try {
      const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat.toFixed(6)}&lon=${lng.toFixed(6)}&zoom=18&addressdetails=1`;
      const resp = await fetch(url, {
        headers: { 'Accept-Language': 'en' }
      });
      if (resp.ok) {
        return await resp.json();
      }
    } catch (e) {
      console.warn('Reverse geocode error:', e);
    }
    return null;
  }

  el.btnClearInspector.addEventListener('click', () => {
    clearPointInspector();
  });

  // ==================== SEARCH PLACES & POIs (NOMINATIM) ====================
  let searchDebounceTimer = null;

  el.searchInput.addEventListener('input', () => {
    const q = el.searchInput.value.trim();
    el.searchClearBtn.classList.toggle('hidden', q.length === 0);

    clearTimeout(searchDebounceTimer);
    if (q.length < 2) {
      el.searchResults.classList.add('hidden');
      return;
    }

    searchDebounceTimer = setTimeout(() => {
      performPlaceSearch(q);
    }, 320);
  });

  el.searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      clearTimeout(searchDebounceTimer);
      const q = el.searchInput.value.trim();
      if (q.length >= 2) performPlaceSearch(q);
    }
  });

  el.searchClearBtn.addEventListener('click', () => {
    el.searchInput.value = '';
    el.searchClearBtn.classList.add('hidden');
    el.searchResults.classList.add('hidden');
    if (state.searchMarker) {
      map.removeLayer(state.searchMarker);
      state.searchMarker = null;
    }
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.search-container')) {
      el.searchResults.classList.add('hidden');
    }
  });

  async function performPlaceSearch(query) {
    try {
      const bounds = map.getBounds();
      const viewbox = `${bounds.getWest()},${bounds.getNorth()},${bounds.getEast()},${bounds.getSouth()}`;
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&q=${encodeURIComponent(query)}&limit=7&addressdetails=1&viewbox=${viewbox}`;
      const resp = await fetch(url, { headers: { 'Accept-Language': 'en' } });
      if (!resp.ok) return;
      const results = await resp.json();

      el.searchResults.innerHTML = '';
      if (results.length === 0) {
        el.searchResults.innerHTML = `<li style="cursor:default;"><span class="search-result-sub">No matching places or POIs found.</span></li>`;
        el.searchResults.classList.remove('hidden');
        return;
      }

      results.forEach((item) => {
        const li = document.createElement('li');
        const mainTitle = item.name || item.display_name.split(',')[0];
        const typeLabel = item.type ? ` (${item.type.replace(/_/g, ' ')})` : '';
        li.innerHTML = `
          <span class="search-result-title">${escapeHtml(mainTitle)}${escapeHtml(typeLabel)}</span>
          <span class="search-result-sub">${escapeHtml(item.display_name)}</span>
        `;
        li.addEventListener('click', () => {
          el.searchResults.classList.add('hidden');
          const lat = parseFloat(item.lat);
          const lng = parseFloat(item.lon);
          map.flyTo([lat, lng], 15, { duration: 1.0 });
          inspectMapPoint(lat, lng);
        });
        el.searchResults.appendChild(li);
      });

      el.searchResults.classList.remove('hidden');
    } catch (err) {
      console.warn('Search error:', err);
    }
  }

  // ==================== UI & TELEMETRY UPDATER ====================
  function updateTrackStatsAndUI(trackId, redrawProfile = true) {
    const track = getTrackById(trackId);

    if (track) {
      track.stats = computeTrackStats(track.waypoints);
      el.activeTrackName.textContent = track.name;
      el.activeTrackPts.textContent = `${track.waypoints.length} pts`;
      el.statDistance.textContent = track.stats.distanceMiles.toFixed(2);
      el.statDistanceMi.textContent = `${track.stats.distanceKm.toFixed(2)} km`;
      el.statElevGain.textContent = `+${track.stats.elevGain}`;
      el.statElevLoss.textContent = `-${track.stats.elevLoss}`;
      el.statElevRange.innerHTML = track.stats.hasElev
        ? `Min: ${track.stats.minElev}m<br />Max: ${track.stats.maxElev}m`
        : 'Min: —<br />Max: —';

      if (track.elevState?.isFetching) {
        if (!el.elevationStatus.textContent.startsWith('Fetching')) {
          el.elevationStatus.textContent = 'Fetching...';
        }
      } else if (track.elevState?.errorText) {
        el.elevationStatus.textContent = 'Elev. Error';
      } else {
        el.elevationStatus.textContent = 'Ready';
      }

      const hasAnyPoints = track.waypoints.length > 0 || (track.poiWaypoints && track.poiWaypoints.length > 0);
      el.btnSaveGpx.disabled = !hasAnyPoints;

      if (redrawProfile) {
        drawElevationProfile(track);
      }
    } else {
      el.activeTrackName.textContent = 'No track selected';
      el.activeTrackPts.textContent = '0 pts';
      el.statDistance.textContent = '0.00';
      el.statDistanceMi.textContent = '0.00 km';
      el.statElevGain.textContent = '+0';
      el.statElevLoss.textContent = '-0';
      el.statElevRange.innerHTML = 'Min: —<br />Max: —';
      el.elevationStatus.textContent = 'Ready';
      el.btnSaveGpx.disabled = true;
      el.elevProfileContainer.classList.add('hidden');
      if (el.elevPanelProgress) el.elevPanelProgress.classList.add('hidden');
      if (el.elevPanelError) el.elevPanelError.classList.add('hidden');
    }

    renderSidebarTrackList();
    refreshGpxXmlView();
  }

  function renderSidebarTrackList() {
    el.trackCount.textContent = String(state.tracks.length);

    if (state.tracks.length === 0) {
      el.trackList.innerHTML = `
        <div class="empty-state">
          No tracks yet. Click any blank point on the map to start a new track, or click <strong>Load GPX</strong> / drag &amp; drop a <strong>.gpx</strong> file anywhere.
        </div>
      `;
      return;
    }

    el.trackList.innerHTML = '';
    state.tracks.forEach((track) => {
      const stats = computeTrackStats(track.waypoints);
      const isRenaming = state.renamingTrackId === track.id;
      const isTrackVisible = track.visible !== false;
      const isWaypointsVisible = track.showWaypoints !== false;

      const item = document.createElement('div');
      item.className = `track-item ${track.id === state.activeTrackId ? 'active' : ''} ${!isTrackVisible ? 'track-hidden' : ''}`;
      item.innerHTML = `
        <div class="track-item-top">
          <div class="track-item-left">
            <span class="track-color-swatch" style="background:${track.color}"></span>
            <div class="track-item-info">
              ${isRenaming ? `
                <div class="track-rename-row">
                  <input type="text" class="track-rename-input" value="${escapeHtml(track.name)}" aria-label="Edit track name" />
                  <button type="button" class="track-action-btn" data-action="save-rename" title="Save name">Save</button>
                  <button type="button" class="track-action-btn" data-action="cancel-rename" title="Cancel">&times;</button>
                </div>
              ` : `
                <div class="track-item-title-row">
                  <div class="track-item-title" title="${escapeHtml(track.name)}">${escapeHtml(track.name)}</div>
                </div>
              `}
              <div class="track-item-sub">${stats.distanceMiles.toFixed(2)} mi &bull; +${stats.elevGain}m / -${stats.elevLoss}m &bull; ${track.waypoints.length} pts${(track.poiWaypoints && track.poiWaypoints.length > 0) ? ` &bull; ${track.poiWaypoints.length} wpt${track.poiWaypoints.length === 1 ? '' : 's'}` : ''}</div>
            </div>
          </div>
          <div class="track-item-actions">
            <button type="button" class="track-action-btn" data-action="rename" title="Edit track name">Rename</button>
            <button type="button" class="track-action-btn" data-action="zoom" title="Zoom to whole track">Fit</button>
            <button type="button" class="track-action-btn" data-action="edit" title="Edit track">Edit</button>
            <button type="button" class="track-action-btn delete" data-action="delete" title="Remove track">&times;</button>
          </div>
        </div>
        <div class="track-item-toggles">
          <label class="track-toggle-label" title="Show or hide this track on the map">
            <input type="checkbox" data-toggle="visible" ${isTrackVisible ? 'checked' : ''} />
            <span>Show Track</span>
          </label>
          <label class="track-toggle-label ${!isTrackVisible ? 'disabled' : ''}" title="Show or hide all waypoints for this track">
            <input type="checkbox" data-toggle="waypoints" ${isWaypointsVisible ? 'checked' : ''} ${!isTrackVisible ? 'disabled' : ''} />
            <span>Show Waypoints</span>
          </label>
        </div>
      `;

      // Handle inline rename input if active
      if (isRenaming) {
        const inputEl = item.querySelector('.track-rename-input');
        if (inputEl) {
          setTimeout(() => {
            inputEl.focus();
            inputEl.select();
          }, 0);

          const commitRename = () => {
            const newName = inputEl.value.trim();
            if (newName && newName !== track.name) {
              pushUndoState('rename track');
              track.name = newName;
            }
            state.renamingTrackId = null;
            if (state.activeTrackId === track.id && (state.mode === 'editing' || state.mode === 'creating')) {
              setMode(state.mode, track.id);
            } else {
              updateTrackStatsAndUI(state.activeTrackId, false);
            }
          };

          inputEl.addEventListener('click', (ev) => ev.stopPropagation());
          inputEl.addEventListener('keydown', (ev) => {
            ev.stopPropagation();
            if (ev.key === 'Enter') {
              ev.preventDefault();
              commitRename();
            } else if (ev.key === 'Escape') {
              ev.preventDefault();
              state.renamingTrackId = null;
              renderSidebarTrackList();
            }
          });
        }
      }

      // Handle Show Track & Show Waypoints toggles
      const visCheckbox = item.querySelector('input[data-toggle="visible"]');
      if (visCheckbox) {
        visCheckbox.addEventListener('click', (ev) => ev.stopPropagation());
        visCheckbox.addEventListener('change', (ev) => {
          track.visible = ev.target.checked;
          if (!track.visible && state.selectedPoi && state.selectedPoi.trackId === track.id) {
            clearPointInspector();
          }
          renderTrackOnMap(track);
          renderSidebarTrackList();
        });
      }

      const wpCheckbox = item.querySelector('input[data-toggle="waypoints"]');
      if (wpCheckbox) {
        wpCheckbox.addEventListener('click', (ev) => ev.stopPropagation());
        wpCheckbox.addEventListener('change', (ev) => {
          track.showWaypoints = ev.target.checked;
          renderTrackOnMap(track);
          renderSidebarTrackList();
        });
      }

      item.querySelector('.track-item-toggles')?.addEventListener('click', (ev) => {
        ev.stopPropagation();
      });

      item.addEventListener('click', (e) => {
        const actionBtn = e.target.closest('.track-action-btn');
        if (actionBtn) {
          e.stopPropagation();
          const action = actionBtn.dataset.action;
          if (action === 'rename') {
            state.renamingTrackId = track.id;
            renderSidebarTrackList();
          } else if (action === 'save-rename') {
            const inputEl = item.querySelector('.track-rename-input');
            const newName = inputEl ? inputEl.value.trim() : '';
            if (newName) {
              track.name = newName;
            }
            state.renamingTrackId = null;
            if (state.activeTrackId === track.id && (state.mode === 'editing' || state.mode === 'creating')) {
              setMode(state.mode, track.id);
            } else {
              updateTrackStatsAndUI(state.activeTrackId, false);
            }
          } else if (action === 'cancel-rename') {
            state.renamingTrackId = null;
            renderSidebarTrackList();
          } else if (action === 'zoom') {
            fitTrackBounds(track);
          } else if (action === 'edit') {
            track.visible = true;
            enterEditMode(track.id);
          } else if (action === 'delete') {
            deleteTrack(track.id);
          }
          return;
        }
        state.activeTrackId = track.id;
        state.tracks.forEach((t) => renderTrackOnMap(t));
        updateTrackStatsAndUI(track.id);
      });

      el.trackList.appendChild(item);
    });
  }

  function collectTrackLatLngs(track) {
    if (!track) return [];
    const pts = [];
    (track.waypoints || []).forEach((w) => pts.push([w.lat, w.lng]));
    (track.poiWaypoints || []).forEach((p) => pts.push([p.lat, p.lng]));
    return pts;
  }

  function fitTrackBounds(track) {
    const pts = collectTrackLatLngs(track);
    if (pts.length === 0) return;
    if (pts.length === 1) {
      map.setView(pts[0], 15);
      return;
    }
    const bounds = L.latLngBounds(pts);
    map.fitBounds(bounds, { padding: [50, 50], maxZoom: 16 });
  }

  function fitMultipleTracksBounds(tracks) {
    const allPts = [];
    (tracks || []).forEach((t) => {
      allPts.push(...collectTrackLatLngs(t));
    });
    if (allPts.length === 0) return;
    if (allPts.length === 1) {
      map.setView(allPts[0], 15);
      return;
    }
    const bounds = L.latLngBounds(allPts);
    map.fitBounds(bounds, { padding: [50, 50], maxZoom: 16 });
  }

  // ==================== ELEVATION SPARKLINE CANVAS ====================
  function drawElevationProfile(track) {
    if (!track || track.waypoints.length === 0) {
      el.elevProfileContainer.classList.add('hidden');
      if (el.elevPanelProgress) el.elevPanelProgress.classList.add('hidden');
      if (el.elevPanelError) el.elevPanelError.classList.add('hidden');
      if (el.elevHoverReadout) el.elevHoverReadout.textContent = '';
      return;
    }

    const hasProgressMsg = Boolean(track.elevState?.isFetching && track.elevState?.progressText);
    const hasErrorMsg = Boolean(track.elevState?.errorText);
    const validPts = track.waypoints.filter((w) => typeof w.ele === 'number' && !isNaN(w.ele));

    if (!hasProgressMsg && !hasErrorMsg && validPts.length < 2) {
      el.elevProfileContainer.classList.add('hidden');
      if (el.elevHoverReadout) el.elevHoverReadout.textContent = '';
      return;
    }

    el.elevProfileContainer.classList.remove('hidden');

    // Update selected waypoint readout in the elevation profile header
    const hasSelectedOnTrack = Boolean(
      state.selectedWaypoint &&
      state.selectedWaypoint.trackId === track.id &&
      track.waypoints[state.selectedWaypoint.index]
    );
    if (el.elevHoverReadout) {
      if (hasSelectedOnTrack) {
        const selIdx = state.selectedWaypoint.index;
        const selWp = track.waypoints[selIdx];
        const selName = selWp.name || formatWaypointName(selIdx + 1);
        const selElevStr =
          typeof selWp.ele === 'number' && !isNaN(selWp.ele) ? `${selWp.ele} m` : 'Fetching...';
        el.elevHoverReadout.textContent = `${selName} • ${selElevStr}`;
      } else {
        el.elevHoverReadout.textContent = '';
      }
    }

    if (el.elevPanelProgress) {
      if (hasProgressMsg) {
        el.elevPanelProgress.textContent = track.elevState.progressText;
        el.elevPanelProgress.classList.remove('hidden');
      } else {
        el.elevPanelProgress.textContent = '';
        el.elevPanelProgress.classList.add('hidden');
      }
    }

    if (el.elevPanelError) {
      if (hasErrorMsg) {
        el.elevPanelError.textContent = track.elevState.errorText;
        el.elevPanelError.classList.remove('hidden');
      } else {
        el.elevPanelError.textContent = '';
        el.elevPanelError.classList.add('hidden');
      }
    }

    const canvas = el.elevCanvas;
    const ctx = canvas.getContext('2d');
    const width = canvas.width;
    const height = canvas.height;

    ctx.clearRect(0, 0, width, height);

    if (validPts.length < 2) {
      canvas.classList.add('hidden');
      return;
    }

    canvas.classList.remove('hidden');

    let minE = Math.min(...validPts.map((p) => p.ele));
    let maxE = Math.max(...validPts.map((p) => p.ele));
    if (maxE - minE < 10) {
      minE -= 5;
      maxE += 5;
    }

    const padTop = 8;
    const padBot = 8;
    const plotH = height - padTop - padBot;
    const totalWps = track.waypoints.length;

    let firstX = 0;
    let lastX = width;
    let started = false;

    ctx.beginPath();
    track.waypoints.forEach((pt, idx) => {
      if (typeof pt.ele !== 'number' || isNaN(pt.ele)) return;
      const x = totalWps > 1 ? (idx / (totalWps - 1)) * width : width / 2;
      const y = padTop + plotH - ((pt.ele - minE) / (maxE - minE)) * plotH;
      if (!started) {
        firstX = x;
        ctx.moveTo(x, y);
        started = true;
      } else {
        ctx.lineTo(x, y);
      }
      lastX = x;
    });

    ctx.strokeStyle = '#10b981';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Fill gradient under curve
    ctx.lineTo(lastX, height);
    ctx.lineTo(firstX, height);
    ctx.closePath();
    const grad = ctx.createLinearGradient(0, 0, 0, height);
    grad.addColorStop(0, 'rgba(16, 185, 129, 0.35)');
    grad.addColorStop(1, 'rgba(16, 185, 129, 0.02)');
    ctx.fillStyle = grad;
    ctx.fill();

    // Draw indicator for the currently selected waypoint on this track
    if (hasSelectedOnTrack) {
      const selIdx = state.selectedWaypoint.index;
      const selWp = track.waypoints[selIdx];
      const rawX = totalWps > 1 ? (selIdx / (totalWps - 1)) * width : width / 2;
      const selX = Math.max(5, Math.min(width - 5, rawX));

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(selX, 0);
      ctx.lineTo(selX, height);
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.85)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([3, 3]);
      ctx.stroke();
      ctx.setLineDash([]);

      if (typeof selWp.ele === 'number' && !isNaN(selWp.ele)) {
        const selY = padTop + plotH - ((selWp.ele - minE) / (maxE - minE)) * plotH;

        ctx.beginPath();
        ctx.arc(selX, selY, 7, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(245, 158, 11, 0.3)';
        ctx.fill();

        ctx.beginPath();
        ctx.arc(selX, selY, 4.5, 0, Math.PI * 2);
        ctx.fillStyle = '#f59e0b';
        ctx.fill();
        ctx.lineWidth = 1.8;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  if (el.elevCanvas) {
    el.elevCanvas.addEventListener('click', (e) => {
      const track = getActiveTrack();
      if (!track || track.waypoints.length === 0) return;

      const rect = el.elevCanvas.getBoundingClientRect();
      if (!rect.width) return;

      const clickX = e.clientX - rect.left;
      const ratio = Math.max(0, Math.min(1, clickX / rect.width));
      const closestIndex = Math.round(ratio * (track.waypoints.length - 1));

      selectTrackWaypoint(track, closestIndex, { fromProfile: true });
    });
  }

  // ==================== LOAD GPX FILE FROM FILESYSTEM ====================
  function loadGpxFiles(fileList) {
    const files = Array.from(fileList || []);
    files.forEach((file) => {
      const reader = new FileReader();
      reader.onload = async (ev) => {
        const xmlText = ev.target.result;
        await parseAndLoadGpxString(xmlText, file.name.replace(/\.gpx$/i, ''));
      };
      reader.readAsText(file);
    });
  }

  el.btnLoadGpx.addEventListener('click', () => {
    el.gpxFileInput.value = '';
    el.gpxFileInput.click();
  });

  el.gpxFileInput.addEventListener('change', (e) => {
    loadGpxFiles(e.target.files);
  });

  // Drag & Drop GPX loading anywhere on the app window
  function isFileDragEvent(e) {
    return Boolean(e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files'));
  }

  let fileDragDepth = 0;

  window.addEventListener('dragenter', (e) => {
    if (!isFileDragEvent(e)) return;
    e.preventDefault();
    fileDragDepth += 1;
    if (el.gpxDropOverlay) {
      el.gpxDropOverlay.classList.remove('hidden');
    }
  });

  window.addEventListener('dragover', (e) => {
    if (!isFileDragEvent(e)) return;
    e.preventDefault();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = 'copy';
    }
    if (el.gpxDropOverlay) {
      el.gpxDropOverlay.classList.remove('hidden');
    }
  });

  window.addEventListener('dragleave', (e) => {
    if (!isFileDragEvent(e)) return;
    e.preventDefault();
    fileDragDepth = Math.max(0, fileDragDepth - 1);
    if (fileDragDepth === 0 || !e.relatedTarget) {
      fileDragDepth = 0;
      if (el.gpxDropOverlay) {
        el.gpxDropOverlay.classList.add('hidden');
      }
    }
  });

  window.addEventListener('drop', (e) => {
    if (!isFileDragEvent(e)) return;
    e.preventDefault();
    fileDragDepth = 0;
    if (el.gpxDropOverlay) {
      el.gpxDropOverlay.classList.add('hidden');
    }
    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      loadGpxFiles(e.dataTransfer.files);
    }
  });

  function parseGpxWptNodes(xml, { strict = false } = {}) {
    const direct = Array.from(xml.querySelectorAll('gpx > wpt'));
    const wptNodes = direct.length > 0 ? direct : Array.from(xml.querySelectorAll('wpt'));
    const serializer = typeof XMLSerializer !== 'undefined' ? new XMLSerializer() : null;
    const knownTags = new Set(['ele', 'time', 'name', 'cmt', 'desc', 'sym', 'type']);
    const result = [];

    for (let i = 0; i < wptNodes.length; i++) {
      const node = wptNodes[i];
      const lat = parseFloat(node.getAttribute('lat'));
      const lng = parseFloat(node.getAttribute('lon'));
      if (isNaN(lat) || isNaN(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
        if (strict) {
          throw new Error(`Waypoint #${i + 1} (<wpt>) must have valid lat (-90..90) and lon (-180..180) attributes.`);
        }
        continue;
      }

      const getTagText = (tag) => {
        const child = Array.from(node.children || []).find(
          (c) => (c.localName || c.tagName || '').toLowerCase() === tag
        );
        return child ? child.textContent.trim() : '';
      };

      const eleRawStr = getTagText('ele');
      const eleRaw = eleRawStr ? parseFloat(eleRawStr) : NaN;
      const extraParts = [];
      if (serializer) {
        Array.from(node.children || []).forEach((child) => {
          const tag = (child.localName || child.tagName || '').toLowerCase();
          if (tag && !knownTags.has(tag)) {
            extraParts.push(serializer.serializeToString(child));
          }
        });
      }

      result.push({
        lat,
        lng,
        ele: !isNaN(eleRaw) ? Math.round(eleRaw * 10) / 10 : null,
        time: getTagText('time'),
        name: getTagText('name'),
        cmt: getTagText('cmt'),
        desc: getTagText('desc'),
        sym: getTagText('sym'),
        type: getTagText('type'),
        extraXml: extraParts.join('\n')
      });
    }

    return result;
  }

  async function parseAndLoadGpxString(xmlString, fallbackName, options = {}) {
    const {
      pushUndo = true,
      fitBounds = true,
      silent = false
    } = options;

    try {
      const parser = new DOMParser();
      const xml = parser.parseFromString(xmlString, 'text/xml');
      if (xml.querySelector('parsererror')) {
        throw new Error('Malformed XML in GPX file.');
      }

      // Extract track name
      const nameNode = xml.querySelector('trk > name') || xml.querySelector('rte > name') || xml.querySelector('metadata > name');
      const trackName = (nameNode && nameNode.textContent.trim()) ? nameNode.textContent.trim() : (fallbackName || `Loaded Track ${state.nextTrackNumber}`);

      // Extract track/route points (<trkpt> or <rtept>) AND standalone <wpt> waypoints
      let ptNodes = Array.from(xml.querySelectorAll('trkpt'));
      if (ptNodes.length === 0) ptNodes = Array.from(xml.querySelectorAll('rtept'));
      const poiWaypoints = parseGpxWptNodes(xml);

      if (ptNodes.length === 0 && poiWaypoints.length === 0) {
        if (!silent) {
          alert('No valid GPX track points (<trkpt>, <rtept>, or <wpt>) found in this file.');
        }
        return null;
      }

      const waypoints = [];
      const missingElevWps = [];

      ptNodes.forEach((node) => {
        const lat = parseFloat(node.getAttribute('lat'));
        const lng = parseFloat(node.getAttribute('lon'));
        if (isNaN(lat) || isNaN(lng)) return;

        const eleNode = node.querySelector('ele');
        const eleVal = eleNode ? parseFloat(eleNode.textContent) : NaN;
        const wp = {
          lat,
          lng,
          ele: !isNaN(eleVal) ? Math.round(eleVal * 10) / 10 : null
        };
        if (wp.ele === null) missingElevWps.push(wp);
        waypoints.push(wp);
      });

      const track = createTrackObject(trackName, waypoints, poiWaypoints);
      if (missingElevWps.length > 0) {
        track.elevState.isFetching = true;
        track.elevState.progressText = `Preparing to fetch elevation data for ${missingElevWps.length} waypoints...`;
      }
      if (pushUndo) {
        pushUndoState('load GPX track');
      }
      state.tracks.push(track);
      state.activeTrackId = track.id;

      // Immediately render all waypoints and included elevation data on the map
      setMode('idle', track.id);
      if (fitBounds) {
        fitTrackBounds(track);
      }

      // If any points in the GPX lacked <ele> tags, allow the browser to paint the waypoints first,
      // then start loading DEM elevations in paced batches
      if (missingElevWps.length > 0) {
        await delayMs(25);
        await fetchElevationsForWaypoints(missingElevWps, track.id);
      }

      return track;
    } catch (err) {
      console.error('Error parsing GPX file:', err);
      if (!silent) {
        alert('Failed to parse GPX file. Please check that it is a valid XML GPX file.');
      }
      return null;
    }
  }

  // ==================== REPOSITORY GPX LIBRARY ("Load tracks") ====================
  const GPX_LIBRARY_CACHE_KEY = 'gpx_builder_library_cache_v1';
  const LOCAL_GPX_LIBRARY_FALLBACK = [
    {
      type: 'file',
      name: 'Cycle_on_the_Moss.gpx',
      path: 'gpx/Cycle_on_the_Moss.gpx'
    },
    {
      type: 'folder',
      name: 'Nice circular',
      path: 'gpx/Nice circular',
      files: [
        { type: 'file', name: '01_Nice_Grasse.gpx', path: 'gpx/Nice circular/01_Nice_Grasse.gpx' },
        { type: 'file', name: '02_Grasse_Draguignan.gpx', path: 'gpx/Nice circular/02_Grasse_Draguignan.gpx' },
        { type: 'file', name: '03_Draguignan_Rians.gpx', path: 'gpx/Nice circular/03_Draguignan_Rians.gpx' },
        { type: 'file', name: '04_Rians_Groux-les-Bains.gpx', path: 'gpx/Nice circular/04_Rians_Groux-les-Bains.gpx' },
        { type: 'file', name: '05_Groux-les-Bains_Aiguines.gpx', path: 'gpx/Nice circular/05_Groux-les-Bains_Aiguines.gpx' },
        { type: 'file', name: '06_Aiguines_Castellane.gpx', path: 'gpx/Nice circular/06_Aiguines_Castellane.gpx' },
        { type: 'file', name: '07_Castellane_Nice.gpx', path: 'gpx/Nice circular/07_Castellane_Nice.gpx' }
      ]
    }
  ];

  function getGitHubRepoInfo() {
    const host = (window.location.hostname || '').toLowerCase();
    const parts = (window.location.pathname || '').split('/').filter(Boolean);
    if (host.endsWith('.github.io')) {
      const owner = host.replace(/\.github\.io$/, '');
      const repo = parts[0] || 'gpx';
      return { owner, repo };
    }
    return { owner: 'francismuir', repo: 'gpx' };
  }

  function encodeRepoPath(relPath) {
    return String(relPath || '')
      .split('/')
      .filter((seg) => seg.length > 0)
      .map((seg) => encodeURIComponent(seg))
      .join('/');
  }

  function isGpxFilename(name) {
    return typeof name === 'string' && !name.startsWith('.') && /\.gpx$/i.test(name);
  }

  function naturalCompare(a, b) {
    return String(a || '').localeCompare(String(b || ''), undefined, {
      numeric: true,
      sensitivity: 'base'
    });
  }

  function sortLibraryItems(items) {
    return [...items].sort((a, b) => naturalCompare(a.name, b.name));
  }

  function parseDirectoryListingLinks(htmlText) {
    const doc = new DOMParser().parseFromString(htmlText, 'text/html');
    const links = Array.from(doc.querySelectorAll('a[href]'));
    const entries = [];
    const seen = new Set();

    links.forEach((a) => {
      const rawHref = a.getAttribute('href') || '';
      if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('?') || rawHref.startsWith('..')) return;
      if (/^https?:\/\//i.test(rawHref)) return;

      const isDir = rawHref.endsWith('/');
      const cleaned = rawHref.replace(/\/+$/, '').split('/').pop();
      if (!cleaned || cleaned === '.' || cleaned === '..' || cleaned.startsWith('.')) return;

      let decodedName = cleaned;
      try {
        decodedName = decodeURIComponent(cleaned);
      } catch (_e) {
        // Keep cleaned name
      }
      if (!decodedName || decodedName.startsWith('.')) return;

      const key = `${isDir ? 'd' : 'f'}:${decodedName}`;
      if (seen.has(key)) return;
      seen.add(key);

      if (isDir || isGpxFilename(decodedName)) {
        entries.push({ isDir, name: decodedName });
      }
    });

    return entries;
  }

  async function discoverGpxLibraryFromLocalServer() {
    const host = (window.location.hostname || '').toLowerCase();
    if (host !== 'localhost' && host !== '127.0.0.1') return null;

    try {
      const res = await fetch('gpx/', { cache: 'no-store' });
      if (!res.ok) return null;
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (!contentType.includes('text/html')) return null;

      const html = await res.text();
      const topEntries = parseDirectoryListingLinks(html);
      if (topEntries.length === 0) return null;

      const items = [];
      for (const entry of topEntries) {
        const entryPath = `gpx/${entry.name}`;
        if (!entry.isDir) {
          if (isGpxFilename(entry.name)) {
            items.push({ type: 'file', name: entry.name, path: entryPath });
          }
        } else {
          let folderFiles = null;
          try {
            const subRes = await fetch(`${encodeRepoPath(entryPath)}/`, { cache: 'no-store' });
            if (subRes.ok) {
              const subHtml = await subRes.text();
              const subEntries = parseDirectoryListingLinks(subHtml)
                .filter((s) => !s.isDir && isGpxFilename(s.name))
                .sort((a, b) => naturalCompare(a.name, b.name));
              folderFiles = subEntries.map((s) => ({
                type: 'file',
                name: s.name,
                path: `${entryPath}/${s.name}`
              }));
            }
          } catch (_e) {
            // Keep files as null if subfolder cannot be listed
          }
          items.push({
            type: 'folder',
            name: entry.name,
            path: entryPath,
            files: folderFiles
          });
        }
      }

      return items.length > 0 ? sortLibraryItems(items) : null;
    } catch (_e) {
      return null;
    }
  }

  async function discoverGpxLibraryFromGitHub() {
    const { owner, repo } = getGitHubRepoInfo();
    const headers = { Accept: 'application/vnd.github+json' };

    // 1. Try recursive tree on main (discovers root gpx files and subfolders in one request)
    try {
      const treeUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/main?recursive=1`;
      const res = await fetch(treeUrl, { headers });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.tree)) {
          const directFiles = [];
          const folderMap = new Map();

          data.tree.forEach((node) => {
            if (!node || typeof node.path !== 'string') return;
            if (!node.path.startsWith('gpx/')) return;
            const parts = node.path.split('/');
            if (parts.some((part) => part.startsWith('.'))) return;

            if (parts.length === 2 && node.type === 'blob' && isGpxFilename(parts[1])) {
              directFiles.push({
                type: 'file',
                name: parts[1],
                path: node.path
              });
            } else if (parts.length === 2 && node.type === 'tree') {
              if (!folderMap.has(parts[1])) {
                folderMap.set(parts[1], {
                  type: 'folder',
                  name: parts[1],
                  path: node.path,
                  files: []
                });
              }
            } else if (parts.length >= 3 && node.type === 'blob' && isGpxFilename(parts[parts.length - 1])) {
              const folderName = parts[1];
              if (!folderMap.has(folderName)) {
                folderMap.set(folderName, {
                  type: 'folder',
                  name: folderName,
                  path: `gpx/${folderName}`,
                  files: []
                });
              }
              folderMap.get(folderName).files.push({
                type: 'file',
                name: parts.slice(2).join('/'),
                path: node.path
              });
            }
          });

          folderMap.forEach((folder) => {
            folder.files.sort((a, b) => naturalCompare(a.name, b.name));
          });

          const combined = sortLibraryItems([...directFiles, ...Array.from(folderMap.values())]);
          if (combined.length > 0) {
            return combined;
          }
        }
      }
    } catch (_e) {
      // Fall through to /contents/gpx
    }

    // 2. Fallback: GitHub Contents API (branch-agnostic default branch)
    try {
      const contentsUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/gpx`;
      const res = await fetch(contentsUrl, { headers });
      if (res.ok) {
        const items = await res.json();
        if (Array.isArray(items)) {
          const parsed = [];
          items.forEach((item) => {
            if (!item || typeof item.name !== 'string' || item.name.startsWith('.')) return;
            if (item.type === 'file' && isGpxFilename(item.name)) {
              parsed.push({
                type: 'file',
                name: item.name,
                path: item.path,
                downloadUrl: item.download_url || ''
              });
            } else if (item.type === 'dir') {
              parsed.push({
                type: 'folder',
                name: item.name,
                path: item.path,
                files: null
              });
            }
          });
          if (parsed.length > 0) {
            return sortLibraryItems(parsed);
          }
        }
      }
    } catch (_e) {
      // Fall through to cache / fallback
    }

    return null;
  }

  async function resolveFolderFiles(folderItem) {
    if (Array.isArray(folderItem.files)) {
      return folderItem.files;
    }

    const { owner, repo } = getGitHubRepoInfo();
    const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodeRepoPath(folderItem.path)}`;
    try {
      const res = await fetch(url, {
        headers: { Accept: 'application/vnd.github+json' }
      });
      if (res.ok) {
        const list = await res.json();
        if (Array.isArray(list)) {
          const files = list
            .filter((item) => item && item.type === 'file' && isGpxFilename(item.name))
            .sort((a, b) => naturalCompare(a.name, b.name))
            .map((item) => ({
              type: 'file',
              name: item.name,
              path: item.path,
              downloadUrl: item.download_url || ''
            }));
          folderItem.files = files;
          return files;
        }
      }
    } catch (_e) {
      // Ignore network errors
    }

    const fallbackMatch = LOCAL_GPX_LIBRARY_FALLBACK.find(
      (f) => f.type === 'folder' && f.path === folderItem.path
    );
    return fallbackMatch && Array.isArray(fallbackMatch.files) ? fallbackMatch.files : [];
  }

  async function fetchGpxTextByPath(relPath, downloadUrl = '') {
    const encodedPath = encodeRepoPath(relPath);
    try {
      const res = await fetch(encodedPath);
      if (res.ok) {
        return await res.text();
      }
    } catch (_e) {
      // Fall back to download_url or raw.githubusercontent.com
    }

    const { owner, repo } = getGitHubRepoInfo();
    const fallbackUrl =
      downloadUrl ||
      `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/main/${encodedPath}`;
    const rawRes = await fetch(fallbackUrl);
    if (!rawRes.ok) {
      throw new Error(`Could not load ${relPath} (HTTP ${rawRes.status})`);
    }
    return await rawRes.text();
  }

  function setLibraryLinkLoading(btnEl, isLoading, defaultMetaText) {
    if (!btnEl) return;
    btnEl.disabled = isLoading;
    btnEl.classList.toggle('loading', isLoading);
    const metaEl = btnEl.querySelector('.gpx-library-meta');
    if (metaEl) {
      metaEl.textContent = isLoading ? 'Loading...' : (defaultMetaText || '');
    }
  }

  async function loadLibraryFile(item, btnEl) {
    const defaultMeta = '';
    setLibraryLinkLoading(btnEl, true, defaultMeta);
    try {
      const xmlText = await fetchGpxTextByPath(item.path, item.downloadUrl);
      await parseAndLoadGpxString(xmlText, item.name.replace(/\.gpx$/i, ''), {
        pushUndo: true,
        fitBounds: true
      });
    } catch (err) {
      console.error('Error loading GPX file from library:', err);
      alert(`Could not load "${item.name}". Please check your connection and try again.`);
    } finally {
      setLibraryLinkLoading(btnEl, false, defaultMeta);
    }
  }

  async function loadLibraryFolder(folderItem, btnEl) {
    const defaultMeta = Array.isArray(folderItem.files)
      ? `${folderItem.files.length} ${folderItem.files.length === 1 ? 'file' : 'files'}`
      : '';
    setLibraryLinkLoading(btnEl, true, defaultMeta);
    try {
      const files = await resolveFolderFiles(folderItem);
      if (!files || files.length === 0) {
        alert(`No .gpx files found in "${folderItem.name}".`);
        return;
      }

      const xmlResults = await Promise.all(
        files.map(async (file) => ({
          file,
          xmlText: await fetchGpxTextByPath(file.path, file.downloadUrl)
        }))
      );

      pushUndoState(`load folder "${folderItem.name}"`);

      const loadedTracks = [];
      for (const entry of xmlResults) {
        const track = await parseAndLoadGpxString(
          entry.xmlText,
          entry.file.name.replace(/\.gpx$/i, ''),
          { pushUndo: false, fitBounds: false }
        );
        if (track) {
          loadedTracks.push(track);
        }
      }

      if (loadedTracks.length > 0) {
        fitMultipleTracksBounds(loadedTracks);
      }

      const resolvedMeta = `${files.length} ${files.length === 1 ? 'file' : 'files'}`;
      setLibraryLinkLoading(btnEl, false, resolvedMeta);
    } catch (err) {
      console.error('Error loading GPX folder from library:', err);
      alert(`Could not load folder "${folderItem.name}". Please check your connection and try again.`);
    } finally {
      if (btnEl.classList.contains('loading')) {
        const updatedMeta = Array.isArray(folderItem.files)
          ? `${folderItem.files.length} ${folderItem.files.length === 1 ? 'file' : 'files'}`
          : '';
        setLibraryLinkLoading(btnEl, false, updatedMeta);
      }
    }
  }

  function renderGpxLibrary(items) {
    if (!el.gpxLibraryList) return;
    el.gpxLibraryList.innerHTML = '';

    if (!items || items.length === 0) {
      el.gpxLibraryList.innerHTML = '<p class="empty-state-sm">No tracks or folders found in gpx folder.</p>';
      return;
    }

    const folderSvg = `
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
        stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
      </svg>`;
    const fileSvg = `
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
        stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
        <polyline points="14 2 14 8 20 8"></polyline>
      </svg>`;

    items.forEach((item) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'gpx-library-link';

      const isFolder = item.type === 'folder';
      const metaText = isFolder && Array.isArray(item.files)
        ? `${item.files.length} ${item.files.length === 1 ? 'file' : 'files'}`
        : '';

      btn.title = isFolder
        ? `Load all GPX tracks in folder "${item.name}"`
        : `Load GPX file "${item.name}"`;

      btn.innerHTML = `
        <span class="gpx-library-icon ${isFolder ? 'folder' : 'file'}">${isFolder ? folderSvg : fileSvg}</span>
        <span class="gpx-library-label">${escapeHtml(item.name)}</span>
        <span class="gpx-library-meta">${escapeHtml(metaText)}</span>
      `;

      btn.addEventListener('click', () => {
        if (isFolder) {
          loadLibraryFolder(item, btn);
        } else {
          loadLibraryFile(item, btn);
        }
      });

      el.gpxLibraryList.appendChild(btn);
    });
  }

  async function loadGpxLibrary() {
    if (!el.gpxLibraryList) return;
    el.gpxLibraryList.innerHTML = '<p class="empty-state-sm">Checking gpx folder...</p>';

    let items = await discoverGpxLibraryFromLocalServer();
    if (!items) {
      items = await discoverGpxLibraryFromGitHub();
      if (items) {
        try {
          localStorage.setItem(GPX_LIBRARY_CACHE_KEY, JSON.stringify(items));
        } catch (_e) {
          // Ignore storage quota errors
        }
      }
    }

    if (!items) {
      try {
        const cachedRaw = localStorage.getItem(GPX_LIBRARY_CACHE_KEY);
        if (cachedRaw) {
          const parsedCache = JSON.parse(cachedRaw);
          if (Array.isArray(parsedCache) && parsedCache.length > 0) {
            items = parsedCache;
          }
        }
      } catch (_e) {
        // Ignore cache errors
      }
    }

    if (!items) {
      items = sortLibraryItems(LOCAL_GPX_LIBRARY_FALLBACK);
    }

    renderGpxLibrary(items);
  }

  if (el.btnRefreshLibrary) {
    el.btnRefreshLibrary.addEventListener('click', () => {
      loadGpxLibrary();
    });
  }

  loadGpxLibrary();

  // ==================== SAVE GPX MODAL & EXPORT ====================
  el.btnSaveGpx.addEventListener('click', () => {
    const track = getActiveTrack();
    const poiCount = track && track.poiWaypoints ? track.poiWaypoints.length : 0;
    if (!track || (track.waypoints.length === 0 && poiCount === 0)) return;

    const cleanSameFile = sanitizeFileName(track.name) + '.gpx';
    el.saveSameNamePreview.textContent = cleanSameFile;
    el.saveTrackNameInput.value = track.name;

    // Default to "same" radio option
    const sameRadio = document.querySelector('input[name="save-name-option"][value="same"]');
    if (sameRadio) sameRadio.checked = true;
    el.newNameInputGroup.classList.add('hidden');

    const stats = computeTrackStats(track.waypoints);
    el.saveSummaryPts.textContent = poiCount > 0
      ? `${track.waypoints.length} track pts, ${poiCount} wpt${poiCount === 1 ? '' : 's'}`
      : `${track.waypoints.length} waypoints`;
    el.saveSummaryDist.textContent = `${stats.distanceKm.toFixed(2)} km`;
    el.saveSummaryElev.textContent = `+${stats.elevGain}m / -${stats.elevLoss}m`;

    el.saveModal.classList.remove('hidden');
  });

  document.querySelectorAll('input[name="save-name-option"]').forEach((radio) => {
    radio.addEventListener('change', (e) => {
      if (e.target.value === 'new') {
        el.newNameInputGroup.classList.remove('hidden');
        el.saveTrackNameInput.focus();
        el.saveTrackNameInput.select();
      } else {
        el.newNameInputGroup.classList.add('hidden');
      }
    });
  });

  function closeSaveModal() {
    el.saveModal.classList.add('hidden');
  }

  el.saveModalClose.addEventListener('click', closeSaveModal);
  el.saveModalCancel.addEventListener('click', closeSaveModal);

  el.saveModalConfirm.addEventListener('click', () => {
    const track = getActiveTrack();
    if (!track) return;

    const modeChoice = document.querySelector('input[name="save-name-option"]:checked')?.value || 'same';
    let chosenName = track.name;

    if (modeChoice === 'new') {
      const typed = el.saveTrackNameInput.value.trim();
      if (typed) {
        chosenName = typed.replace(/\.gpx$/i, '');
        track.name = chosenName;
        updateTrackStatsAndUI(track.id, false);
      }
    }

    const gpxXml = buildGpxXml(track, chosenName);
    const fileName = sanitizeFileName(chosenName) + '.gpx';

    const blob = new Blob([gpxXml], { type: 'application/gpx+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    closeSaveModal();
  });

  // ==================== PRINT MAIN MAP WINDOW ====================
  let isPrintingMap = false;

  function updatePrintMapMetrics() {
    if (!el.mapEl || isPrintingMap) return;
    if (window.matchMedia && window.matchMedia('print').matches) return;

    const mapW = el.mapEl.offsetWidth;
    const mapH = el.mapEl.offsetHeight;
    if (mapW > 100 && mapH > 100) {
      const scaleLandscape = Math.min(960 / mapW, 670 / mapH, 1);
      const scalePortrait = Math.min(680 / mapW, 940 / mapH, 1);
      const rootStyle = document.documentElement.style;
      rootStyle.setProperty('--print-map-w', `${mapW}px`);
      rootStyle.setProperty('--print-map-h', `${mapH}px`);
      rootStyle.setProperty('--print-box-w-landscape', `${Math.round(mapW * scaleLandscape)}px`);
      rootStyle.setProperty('--print-box-h-landscape', `${Math.round(mapH * scaleLandscape)}px`);
      rootStyle.setProperty('--print-box-w-portrait', `${Math.round(mapW * scalePortrait)}px`);
      rootStyle.setProperty('--print-box-h-portrait', `${Math.round(mapH * scalePortrait)}px`);
      rootStyle.setProperty('--print-scale-landscape', scaleLandscape.toFixed(4));
      rootStyle.setProperty('--print-scale-portrait', scalePortrait.toFixed(4));
    }
  }

  function handleBeforePrint() {
    updatePrintMapMetrics();
    isPrintingMap = true;
    if (map && map._onResize) {
      L.DomEvent.off(window, 'resize', map._onResize, map);
    }
  }

  function handleAfterPrint() {
    isPrintingMap = false;
    if (map && map._onResize) {
      L.DomEvent.on(window, 'resize', map._onResize, map);
    }
    updatePrintMapMetrics();
  }

  function printMapWindow() {
    if (el.gpxXmlPanel && !el.gpxXmlPanel.classList.contains('hidden')) {
      toggleGpxXmlPanel(false);
    }
    handleBeforePrint();
    window.print();
  }

  updatePrintMapMetrics();
  window.addEventListener('resize', updatePrintMapMetrics);
  window.addEventListener('beforeprint', handleBeforePrint);
  window.addEventListener('afterprint', handleAfterPrint);
  if (el.btnPrintMap) {
    el.btnPrintMap.addEventListener('click', printMapWindow);
  }

  // ==================== GPX XML VIEWER & EDITOR ====================
  let gpxCopyResetTimer = null;

  function setGpxXmlError(message) {
    if (!el.gpxXmlError) return;
    if (message) {
      el.gpxXmlError.textContent = message;
      el.gpxXmlError.classList.remove('hidden');
    } else {
      el.gpxXmlError.textContent = '';
      el.gpxXmlError.classList.add('hidden');
    }
  }

  function setGpxXmlStatus(text, tone = '') {
    if (!el.gpxXmlStatus) return;
    el.gpxXmlStatus.textContent = text;
    el.gpxXmlStatus.classList.remove('dirty', 'error');
    if (tone) {
      el.gpxXmlStatus.classList.add(tone);
    }
  }

  function refreshGpxXmlView(statusLabel = 'Synced with map') {
    if (!el.gpxXmlPanel) return;

    const track = getActiveTrack();
    if (!track) {
      if (el.gpxXmlTrackBadge) el.gpxXmlTrackBadge.textContent = 'No track selected';
      if (el.gpxXmlTextarea) {
        el.gpxXmlTextarea.value = '';
        el.gpxXmlTextarea.disabled = true;
      }
      if (el.btnCopyGpxXml) el.btnCopyGpxXml.disabled = true;
      if (el.btnApplyGpxXml) el.btnApplyGpxXml.disabled = true;
      if (el.btnResetGpxXml) el.btnResetGpxXml.classList.add('hidden');
      setGpxXmlError('');
      setGpxXmlStatus('No active track');
      return;
    }

    if (el.gpxXmlTrackBadge) {
      const poiCount = track.poiWaypoints ? track.poiWaypoints.length : 0;
      el.gpxXmlTrackBadge.textContent = poiCount > 0
        ? `${track.name} (${track.waypoints.length} pts, ${poiCount} wpt${poiCount === 1 ? '' : 's'})`
        : `${track.name} (${track.waypoints.length} pts)`;
    }

    // Avoid rebuilding full XML string while panel is hidden; toggleGpxXmlPanel calls refreshGpxXmlView when opened
    if (el.gpxXmlPanel.classList.contains('hidden')) {
      return;
    }

    if (el.gpxXmlTextarea) {
      const prevScrollTop = el.gpxXmlTextarea.scrollTop;
      el.gpxXmlTextarea.disabled = false;
      el.gpxXmlTextarea.value = buildGpxXml(track, track.name);
      el.gpxXmlTextarea.scrollTop = prevScrollTop;
    }
    if (el.btnCopyGpxXml) el.btnCopyGpxXml.disabled = false;
    if (el.btnApplyGpxXml) el.btnApplyGpxXml.disabled = true;
    if (el.btnResetGpxXml) el.btnResetGpxXml.classList.add('hidden');
    setGpxXmlError('');
    setGpxXmlStatus(statusLabel);
  }

  function toggleGpxXmlPanel(forceOpen) {
    if (!el.gpxXmlPanel) return;
    const isCurrentlyHidden = el.gpxXmlPanel.classList.contains('hidden');
    const shouldOpen = typeof forceOpen === 'boolean' ? forceOpen : isCurrentlyHidden;

    el.gpxXmlPanel.classList.toggle('hidden', !shouldOpen);
    if (el.btnGpxView) {
      el.btnGpxView.classList.toggle('active-toggle', shouldOpen);
      el.btnGpxView.setAttribute('aria-expanded', String(shouldOpen));
      el.btnGpxView.title = shouldOpen ? 'Switch to Map View' : 'Switch to GPX XML View';
    }
    if (el.gpxViewBtnLabel) {
      el.gpxViewBtnLabel.textContent = shouldOpen ? 'Map View' : 'GPX View';
    }
    if (el.gpxViewIconCode) {
      el.gpxViewIconCode.classList.toggle('hidden', shouldOpen);
    }
    if (el.gpxViewIconMap) {
      el.gpxViewIconMap.classList.toggle('hidden', !shouldOpen);
    }

    if (shouldOpen) {
      refreshGpxXmlView();
    }

    requestAnimationFrame(() => {
      map.invalidateSize({ animate: false });
      updatePrintMapMetrics();
    });
  }

  async function applyGpxXmlEdits() {
    const track = getActiveTrack();
    if (!track || !el.gpxXmlTextarea) return;

    const rawXml = el.gpxXmlTextarea.value.trim();
    if (!rawXml) {
      setGpxXmlError('GPX XML cannot be empty.');
      setGpxXmlStatus('Invalid XML', 'error');
      return;
    }

    const parser = new DOMParser();
    const xml = parser.parseFromString(rawXml, 'text/xml');
    if (xml.querySelector('parsererror')) {
      setGpxXmlError('Invalid XML syntax. Please check for unclosed or malformed tags.');
      setGpxXmlStatus('XML syntax error', 'error');
      return;
    }

    const gpxRoot = xml.querySelector('gpx');
    if (!gpxRoot) {
      setGpxXmlError('Root <gpx> element is required.');
      setGpxXmlStatus('Invalid GPX', 'error');
      return;
    }

    const nameNode =
      xml.querySelector('trk > name') ||
      xml.querySelector('rte > name') ||
      xml.querySelector('metadata > name');
    const updatedName = nameNode && nameNode.textContent.trim() ? nameNode.textContent.trim() : track.name;

    let ptNodes = Array.from(xml.querySelectorAll('trkpt'));
    if (ptNodes.length === 0) ptNodes = Array.from(xml.querySelectorAll('rtept'));

    let parsedPoiWaypoints = [];
    try {
      parsedPoiWaypoints = parseGpxWptNodes(xml, { strict: true });
    } catch (wptErr) {
      setGpxXmlError(wptErr.message);
      setGpxXmlStatus('Invalid <wpt> coordinates', 'error');
      return;
    }

    if (ptNodes.length === 0 && parsedPoiWaypoints.length === 0) {
      setGpxXmlError('GPX XML must contain at least one valid <trkpt>, <rtept>, or <wpt> element.');
      setGpxXmlStatus('No GPX points', 'error');
      return;
    }

    const parsedWaypoints = [];
    const missingElevWps = [];

    for (let i = 0; i < ptNodes.length; i++) {
      const node = ptNodes[i];
      const lat = parseFloat(node.getAttribute('lat'));
      const lng = parseFloat(node.getAttribute('lon'));
      if (isNaN(lat) || isNaN(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
        setGpxXmlError(`Point #${i + 1} (${node.tagName}) must have valid lat (-90..90) and lon (-180..180) attributes.`);
        setGpxXmlStatus('Invalid coordinates', 'error');
        return;
      }

      const eleNode = node.querySelector('ele');
      const eleRaw = eleNode ? parseFloat(eleNode.textContent) : NaN;
      const wpNameNode = node.querySelector('name');
      const wp = {
        lat,
        lng,
        ele: !isNaN(eleRaw) ? Math.round(eleRaw * 10) / 10 : null,
        name: wpNameNode ? wpNameNode.textContent.trim() : ''
      };
      if (wp.ele === null) missingElevWps.push(wp);
      parsedWaypoints.push(wp);
    }

    pushUndoState('GPX XML edit');

    track.name = updatedName;
    track.waypoints = parsedWaypoints;
    track.poiWaypoints = parsedPoiWaypoints;
    track.elevState.errorText = '';
    renumberTrackWaypoints(track);

    if (state.movingWaypoint && state.movingWaypoint.trackId === track.id) {
      state.movingWaypoint = null;
    }

    if (state.selectedPoi && state.selectedPoi.trackId === track.id) {
      if (track.poiWaypoints.length === 0 || state.selectedPoi.index >= track.poiWaypoints.length) {
        clearPointInspector();
      } else {
        inspectGpxWaypoint(track, state.selectedPoi.index);
      }
    }

    if (state.selectedWaypoint && state.selectedWaypoint.trackId === track.id) {
      if (track.waypoints.length === 0 || state.selectedWaypoint.index >= track.waypoints.length) {
        clearPointInspector();
      } else {
        inspectSelectedWaypoint(track, state.selectedWaypoint.index);
      }
    }

    renderTrackOnMap(track);
    updateTrackStatsAndUI(track.id);
    if (state.mode === 'editing' || state.mode === 'creating') {
      setMode(state.mode, track.id);
    }
    refreshGpxXmlView('Applied to map');

    if (missingElevWps.length > 0) {
      await fetchElevationsForWaypoints(missingElevWps, track.id);
    }
  }

  async function copyGpxXmlToClipboard() {
    if (!el.gpxXmlTextarea || !el.gpxXmlTextarea.value) return;
    const text = el.gpxXmlTextarea.value;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }

      if (el.btnCopyGpxXml && el.copyGpxXmlLabel) {
        clearTimeout(gpxCopyResetTimer);
        el.btnCopyGpxXml.classList.add('copied');
        el.copyGpxXmlLabel.textContent = 'Copied XML!';
        gpxCopyResetTimer = setTimeout(() => {
          el.btnCopyGpxXml.classList.remove('copied');
          el.copyGpxXmlLabel.textContent = 'Copy XML to Clipboard';
        }, 1500);
      }
    } catch (err) {
      console.warn('Clipboard copy failed:', err);
      setGpxXmlError('Could not copy to clipboard in this browser.');
    }
  }

  if (el.btnGpxView) {
    el.btnGpxView.addEventListener('click', () => toggleGpxXmlPanel());
  }
  if (el.btnUndo) {
    el.btnUndo.addEventListener('click', performUndo);
  }
  if (el.btnCloseGpxView) {
    el.btnCloseGpxView.addEventListener('click', () => toggleGpxXmlPanel(false));
  }
  if (el.btnCopyGpxXml) {
    el.btnCopyGpxXml.addEventListener('click', copyGpxXmlToClipboard);
  }
  if (el.btnApplyGpxXml) {
    el.btnApplyGpxXml.addEventListener('click', applyGpxXmlEdits);
  }
  if (el.btnResetGpxXml) {
    el.btnResetGpxXml.addEventListener('click', () => refreshGpxXmlView('Reverted to map'));
  }
  if (el.gpxXmlTextarea) {
    el.gpxXmlTextarea.addEventListener('input', () => {
      if (!getActiveTrack()) return;
      if (el.btnApplyGpxXml) el.btnApplyGpxXml.disabled = false;
      if (el.btnResetGpxXml) el.btnResetGpxXml.classList.remove('hidden');
      setGpxXmlError('');
      setGpxXmlStatus('Unsaved XML edits', 'dirty');
    });
    el.gpxXmlTextarea.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        applyGpxXmlEdits();
      }
    });
  }

  function buildGpxXml(track, exportName) {
    renumberTrackWaypoints(track);

    const wptsXml = (track.poiWaypoints || [])
      .map((poi) => {
        const inner = [];
        if (typeof poi.ele === 'number' && !isNaN(poi.ele)) {
          inner.push(`    <ele>${Number.isInteger(poi.ele) ? poi.ele.toFixed(1) : poi.ele}</ele>`);
        }
        if (poi.time) inner.push(`    <time>${escapeXml(poi.time)}</time>`);
        if (poi.name) inner.push(`    <name>${escapeXml(poi.name)}</name>`);
        if (poi.cmt) inner.push(`    <cmt>${escapeXml(poi.cmt)}</cmt>`);
        if (poi.desc) inner.push(`    <desc>${escapeXml(poi.desc)}</desc>`);
        if (poi.sym) inner.push(`    <sym>${escapeXml(poi.sym)}</sym>`);
        if (poi.type) inner.push(`    <type>${escapeXml(poi.type)}</type>`);
        if (poi.extraXml) inner.push(`    ${poi.extraXml}`);
        const body = inner.length > 0 ? `\n${inner.join('\n')}\n  ` : '';
        return `  <wpt lat="${poi.lat.toFixed(6)}" lon="${poi.lng.toFixed(6)}">${body}</wpt>`;
      })
      .join('\n');

    const trkptsXml = track.waypoints
      .map((wp, idx) => {
        const wpName = wp.name || formatWaypointName(idx + 1);
        const eleTag = typeof wp.ele === 'number' && !isNaN(wp.ele) ? `\n        <ele>${wp.ele.toFixed(1)}</ele>` : '';
        return `      <trkpt lat="${wp.lat.toFixed(6)}" lon="${wp.lng.toFixed(6)}">${eleTag}\n        <name>${escapeXml(wpName)}</name>\n      </trkpt>`;
      })
      .join('\n');

    const trkXml = track.waypoints.length > 0
      ? `  <trk>\n    <name>${escapeXml(exportName)}</name>\n    <trkseg>\n${trkptsXml}\n    </trkseg>\n  </trk>`
      : '';

    const sections = [wptsXml, trkXml].filter(Boolean).join('\n');

    return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="GPX Builder" xmlns="http://www.topografix.com/GPX/1/1" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd">
${sections}
</gpx>`;
  }

  function sanitizeFileName(name) {
    return (name || 'track')
      .replace(/\.gpx$/i, '')
      .replace(/[^a-zA-Z0-9_\-\s.]/g, '')
      .trim()
      .replace(/\s+/g, '_') || 'track';
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function escapeXml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }
})();
