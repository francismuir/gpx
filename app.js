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
    undoStack: [],
    showGradientLine: false,
    distMarkerMode: 'off',
    unitSystem: 'metric', // 'metric' | 'imperial'
    ridingSpeedKmh: 20,
    scaleControl: null,
    hoveredElevIndex: null,
    elevHoverMarker: null,
    gradientLineLayer: null,
    distanceMarkerLayer: null,
    overpassPoiLayer: null,
    overpassPois: [],
    userLocationLayer: null,
    isLocatingUser: false,
    nearbyPoiCategory: '',
    nearbyPoiRadiusIdx: 0,
    wptModalContext: null,
    initialShareLoadHandled: false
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
  createLocateControl().addTo(map);
  updateMapScaleControl();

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

  // Overlay layer groups for gradient route, distance markers, Overpass POIs, and user location
  state.gradientLineLayer = L.layerGroup().addTo(map);
  state.distanceMarkerLayer = L.layerGroup().addTo(map);
  state.overpassPoiLayer = L.layerGroup().addTo(map);
  state.userLocationLayer = L.layerGroup().addTo(map);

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
    btnClearOverpass: document.getElementById('btn-clear-overpass'),
    unitToggle: document.getElementById('unit-toggle'),
    statDistanceUnit: document.getElementById('stat-distance-unit'),
    statElevUnit: document.getElementById('stat-elev-unit'),
    ridingSpeedUnit: document.getElementById('riding-speed-unit'),
    tripSummaryBar: document.getElementById('trip-summary-bar'),
    tripSummaryTitle: document.getElementById('trip-summary-title'),
    tripSummaryStats: document.getElementById('trip-summary-stats'),
    btnFitAllTracks: document.getElementById('btn-fit-all-tracks'),
    climbTimeStrip: document.getElementById('climb-time-strip'),
    statEstTime: document.getElementById('stat-est-time'),
    ridingSpeedInput: document.getElementById('riding-speed-input'),
    statClimbSummary: document.getElementById('stat-climb-summary'),
    toggleGradientLine: document.getElementById('toggle-gradient-line'),
    distMarkersSelect: document.getElementById('dist-markers-select'),
    elevGradientLegend: document.getElementById('elev-gradient-legend'),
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
    statElevGain: document.getElementById('stat-elev-gain'),
    statElevLoss: document.getElementById('stat-elev-loss'),
    statElevRange: document.getElementById('stat-elev-range'),
    elevProfileContainer: document.getElementById('elevation-profile-container'),
    elevPanelProgress: document.getElementById('elev-panel-progress'),
    elevPanelError: document.getElementById('elev-panel-error'),
    elevCanvas: document.getElementById('elevation-canvas'),
    elevHoverReadout: document.getElementById('elev-hover-readout'),
    trackCount: document.getElementById('track-count'),
    btnCloseAllTracks: document.getElementById('btn-close-all-tracks'),
    tracksBulkToggles: document.getElementById('tracks-bulk-toggles'),
    toggleAllTracksLabel: document.getElementById('toggle-all-tracks-label'),
    toggleAllTracks: document.getElementById('toggle-all-tracks'),
    toggleAllWaypointsLabel: document.getElementById('toggle-all-waypoints-label'),
    toggleAllWaypoints: document.getElementById('toggle-all-waypoints'),
    trackList: document.getElementById('track-list'),
    pointInspector: document.getElementById('point-inspector'),
    btnGotoCoords: document.getElementById('btn-goto-coords'),
    gotoCoordsForm: document.getElementById('goto-coords-form'),
    gotoCoordsInput: document.getElementById('goto-coords-input'),
    gotoCoordsError: document.getElementById('goto-coords-error'),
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
    saveSummaryElev: document.getElementById('save-summary-elev'),
    // Add / Edit GPX Waypoint Modal
    wptModal: document.getElementById('wpt-modal'),
    wptModalTitle: document.getElementById('wpt-modal-title'),
    wptModalClose: document.getElementById('wpt-modal-close'),
    wptCoordsPreview: document.getElementById('wpt-coords-preview'),
    wptNameInput: document.getElementById('wpt-name-input'),
    wptTypeSelect: document.getElementById('wpt-type-select'),
    wptDescInput: document.getElementById('wpt-desc-input'),
    wptTrackGroup: document.getElementById('wpt-track-group'),
    wptTrackSelect: document.getElementById('wpt-track-select'),
    wptModalCancel: document.getElementById('wpt-modal-cancel'),
    wptModalConfirm: document.getElementById('wpt-modal-confirm')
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

  // ==================== UNIT SYSTEM & DISTANCE HELPERS ====================
  function isImperial() {
    return state.unitSystem === 'imperial';
  }

  function getDistanceUnit() {
    return isImperial() ? 'mi' : 'km';
  }

  function getElevationUnit() {
    return isImperial() ? 'ft' : 'm';
  }

  function getSpeedUnit() {
    return isImperial() ? 'mph' : 'km/h';
  }

  function formatDistanceValue(meters, decimals = 2) {
    const val = (Number(meters) || 0) / (isImperial() ? 1609.344 : 1000);
    return val.toFixed(decimals);
  }

  function formatDistance(meters, decimals = 2) {
    return `${formatDistanceValue(meters, decimals)} ${getDistanceUnit()}`;
  }

  function formatShortDistance(meters) {
    const m = Number(meters) || 0;
    if (isImperial()) {
      return m < 160.9344 ? `${Math.round(m * 3.28084)} ft` : `${(m / 1609.344).toFixed(2)} mi`;
    }
    return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(2)} km`;
  }

  function formatElevationValue(meters) {
    return Math.round(isImperial() ? meters * 3.28084 : meters);
  }

  function formatElevation(meters, { signed = false } = {}) {
    if (meters === null || meters === undefined || isNaN(meters)) return 'N/A';
    const val = formatElevationValue(meters);
    const prefix = signed && val >= 0 ? '+' : '';
    return `${prefix}${val} ${getElevationUnit()}`;
  }

  const NEARBY_RADIUS_PRESETS = {
    metric: [
      { meters: 1500, label: '1.5 km', optionLabel: '1.5 km' },
      { meters: 3000, label: '3 km', optionLabel: '3 km' },
      { meters: 5000, label: '5 km', optionLabel: '5 km' },
      { meters: 10000, label: '10 km', optionLabel: '10 km' },
      { meters: 20000, label: '20 km', optionLabel: '20 km' },
      { meters: 25000, label: '25 km', optionLabel: '25 km (max)' }
    ],
    imperial: [
      { meters: 1609, label: '1 mi', optionLabel: '1 mi' },
      { meters: 3219, label: '2 mi', optionLabel: '2 mi' },
      { meters: 4828, label: '3 mi', optionLabel: '3 mi' },
      { meters: 8047, label: '5 mi', optionLabel: '5 mi' },
      { meters: 16093, label: '10 mi', optionLabel: '10 mi' },
      { meters: 24140, label: '15 mi', optionLabel: '15 mi (max)' }
    ]
  };

  function getNearbyRadiusPresets() {
    return isImperial() ? NEARBY_RADIUS_PRESETS.imperial : NEARBY_RADIUS_PRESETS.metric;
  }

  function getActiveNearbyRadiusPreset() {
    const presets = getNearbyRadiusPresets();
    const idx = Math.max(0, Math.min(presets.length - 1, parseInt(state.nearbyPoiRadiusIdx, 10) || 0));
    return presets[idx] || presets[0];
  }

  function getNearbySearchRadiusMeters() {
    return getActiveNearbyRadiusPreset().meters;
  }

  function getNearbySearchRadiusLabel() {
    return getActiveNearbyRadiusPreset().label;
  }

  function updateMapScaleControl() {
    if (state.scaleControl) {
      map.removeControl(state.scaleControl);
    }
    state.scaleControl = L.control.scale({
      metric: !isImperial(),
      imperial: isImperial(),
      position: 'bottomright'
    }).addTo(map);
  }

  let mapToastTimer = null;

  function showMapToast(message, { isError = false, durationMs = 4500 } = {}) {
    const wrapper = document.querySelector('.map-wrapper');
    if (!wrapper) return;

    let toastEl = wrapper.querySelector('.map-toast');
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.className = 'map-toast';
      toastEl.setAttribute('role', 'status');
      toastEl.setAttribute('aria-live', 'polite');
      wrapper.appendChild(toastEl);
    }

    toastEl.textContent = message;
    toastEl.classList.toggle('error', Boolean(isError));
    toastEl.classList.remove('hidden');

    if (mapToastTimer !== null) {
      clearTimeout(mapToastTimer);
    }
    mapToastTimer = setTimeout(() => {
      toastEl.classList.add('hidden');
      mapToastTimer = null;
    }, durationMs);
  }

  function clearUserLocation() {
    if (state.userLocationLayer) {
      state.userLocationLayer.clearLayers();
    }
    map.closePopup();
  }

  function renderUserLocation(lat, lng, accuracy) {
    if (!state.userLocationLayer) return;
    state.userLocationLayer.clearLayers();

    if (typeof accuracy === 'number' && !isNaN(accuracy) && accuracy > 0) {
      L.circle([lat, lng], {
        radius: accuracy,
        color: '#2563eb',
        weight: 1.5,
        opacity: 0.45,
        fillColor: '#3b82f6',
        fillOpacity: 0.14,
        interactive: false
      }).addTo(state.userLocationLayer);
    }

    const icon = L.divIcon({
      className: 'user-location-icon',
      html: '<div class="user-location-pin"><span class="user-location-ring"></span><span class="user-location-dot"></span></div>',
      iconSize: [20, 20],
      iconAnchor: [10, 10],
      popupAnchor: [0, -10]
    });

    const marker = L.marker([lat, lng], {
      icon,
      zIndexOffset: 900,
      title: 'Your location'
    }).addTo(state.userLocationLayer);

    marker.on('click', () => {
      suppressMapClickThisTick();
    });

    const formattedCoords = formatLatLon5(lat, lng);
    const accuracyText =
      typeof accuracy === 'number' && !isNaN(accuracy) && accuracy > 0
        ? `Accuracy: ~${formatShortDistance(accuracy)}`
        : '';

    const popupEl = document.createElement('div');
    popupEl.innerHTML = `
      <div class="popup-title">
        <span>Your Location</span>
      </div>
      <div class="popup-coords">
        <div class="coords-row">
          <span>${formattedCoords}</span>
          <button type="button" class="copy-coords-btn" data-lat="${lat}" data-lng="${lng}" title="Copy coordinates">Copy</button>
        </div>
        ${accuracyText ? `<div style="margin-top:3px;">${escapeHtml(accuracyText)}</div>` : ''}
      </div>
      <div class="popup-actions">
        <button type="button" class="popup-btn accent" id="popup-loc-add-wpt">+ Add GPX Waypoint (&lt;wpt&gt;)</button>
        <button type="button" class="popup-btn" id="popup-loc-hide-btn">Hide location</button>
        ${buildExternalMapLinksHtml(lat, lng)}
      </div>
    `;

    const addWptBtn = popupEl.querySelector('#popup-loc-add-wpt');
    if (addWptBtn) {
      addWptBtn.addEventListener('click', () => {
        map.closePopup();
        openWaypointModal({
          mode: 'add',
          lat,
          lng,
          ele: null,
          name: 'My Location'
        });
      });
    }

    const hideBtn = popupEl.querySelector('#popup-loc-hide-btn');
    if (hideBtn) {
      hideBtn.addEventListener('click', clearUserLocation);
    }

    marker.bindPopup(popupEl);
  }

  function findClosestPointOnTrack(waypoints, lat, lng) {
    if (!Array.isArray(waypoints) || waypoints.length === 0) return null;
    if (waypoints.length === 1) {
      return {
        distMeters: haversineDistanceMeters(lat, lng, waypoints[0].lat, waypoints[0].lng),
        waypointIndex: 0
      };
    }

    const cosLat = Math.max(0.15, Math.cos((lat * Math.PI) / 180));
    const metersPerDegLat = 111320;
    const metersPerDegLng = 111320 * cosLat;
    const px = 0;
    const py = 0;

    let bestDistMeters = Infinity;
    let bestWaypointIndex = 0;

    for (let i = 0; i < waypoints.length - 1; i++) {
      const a = waypoints[i];
      const b = waypoints[i + 1];
      const ax = (a.lng - lng) * metersPerDegLng;
      const ay = (a.lat - lat) * metersPerDegLat;
      const bx = (b.lng - lng) * metersPerDegLng;
      const by = (b.lat - lat) * metersPerDegLat;
      const dx = bx - ax;
      const dy = by - ay;
      const lenSq = dx * dx + dy * dy;

      let t = 0;
      if (lenSq > 0) {
        t = ((px - ax) * dx + (py - ay) * dy) / lenSq;
        t = Math.max(0, Math.min(1, t));
      }

      const projX = ax + t * dx;
      const projY = ay + t * dy;
      const dist = Math.hypot(projX - px, projY - py);
      if (dist < bestDistMeters) {
        bestDistMeters = dist;
        bestWaypointIndex = t < 0.5 ? i : i + 1;
      }
    }

    return {
      distMeters: bestDistMeters,
      waypointIndex: bestWaypointIndex
    };
  }

  function syncElevationProfileToLocation(lat, lng, accuracy) {
    const activeTrack = getActiveTrack();
    if (!activeTrack || activeTrack.visible === false || !Array.isArray(activeTrack.waypoints) || activeTrack.waypoints.length === 0) {
      return false;
    }

    const closest = findClosestPointOnTrack(activeTrack.waypoints, lat, lng);
    if (!closest) return false;

    const acc = typeof accuracy === 'number' && !isNaN(accuracy) && accuracy > 0 ? accuracy : 0;
    const thresholdMeters = Math.min(350, Math.max(150, acc + 100));
    if (closest.distMeters > thresholdMeters) {
      return false;
    }

    const prevWpTrackId = state.selectedWaypoint?.trackId || null;
    const prevPoiTrackId = state.selectedPoi?.trackId || null;
    state.selectedPoi = null;
    state.selectedWaypoint = { trackId: activeTrack.id, index: closest.waypointIndex };

    map.closePopup();

    if (prevWpTrackId && prevWpTrackId !== activeTrack.id) {
      const prevT = getTrackById(prevWpTrackId);
      if (prevT) renderTrackOnMap(prevT);
    }
    if (prevPoiTrackId && prevPoiTrackId !== activeTrack.id && prevPoiTrackId !== prevWpTrackId) {
      const prevPoiT = getTrackById(prevPoiTrackId);
      if (prevPoiT) renderTrackOnMap(prevPoiT);
    }

    renderTrackOnMap(activeTrack);
    drawElevationProfile(activeTrack);
    inspectSelectedWaypoint(activeTrack, closest.waypointIndex);
    return true;
  }

  function locateUserOnce(btnEl) {
    if (state.isLocatingUser) return;

    if (!navigator.geolocation) {
      showMapToast('Geolocation is not supported by this browser.', { isError: true });
      return;
    }

    if (window.isSecureContext === false) {
      showMapToast('Location requires HTTPS (works on GitHub Pages or localhost).', { isError: true });
      return;
    }

    state.isLocatingUser = true;
    if (btnEl) {
      btnEl.disabled = true;
      btnEl.classList.add('locating');
    }

    const finishLocating = () => {
      state.isLocatingUser = false;
      if (btnEl) {
        btnEl.disabled = false;
        btnEl.classList.remove('locating');
      }
    };

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        finishLocating();
        const lat = pos?.coords?.latitude;
        const lng = pos?.coords?.longitude;
        const accuracy = pos?.coords?.accuracy;
        if (typeof lat !== 'number' || typeof lng !== 'number' || isNaN(lat) || isNaN(lng)) {
          showMapToast('Could not read coordinates from your device.', { isError: true });
          return;
        }
        renderUserLocation(lat, lng, accuracy);
        syncElevationProfileToLocation(lat, lng, accuracy);
        const targetZoom = Math.max(
          map.getZoom(),
          accuracy <= 100 ? 15 : accuracy <= 500 ? 14 : 13
        );
        map.flyTo([lat, lng], targetZoom, { duration: 0.75 });
      },
      (err) => {
        finishLocating();
        let msg = 'Could not determine your current location.';
        if (err) {
          if (err.code === 1) {
            msg = 'Location access denied. Allow location permission in your browser settings.';
          } else if (err.code === 2) {
            msg = 'Current position is unavailable right now.';
          } else if (err.code === 3) {
            msg = 'Location request timed out. Try again or step into clearer sky.';
          }
        }
        showMapToast(msg, { isError: true });
      },
      {
        enableHighAccuracy: true,
        timeout: 12000,
        maximumAge: 0
      }
    );
  }

  function createLocateControl() {
    const LocateControl = L.Control.extend({
      options: { position: 'topright' },
      onAdd() {
        const container = L.DomUtil.create('div', 'leaflet-bar leaflet-control leaflet-locate-control');
        const btn = L.DomUtil.create('button', 'leaflet-locate-btn', container);
        btn.type = 'button';
        btn.id = 'btn-locate-me';
        btn.title = 'Locate me on the map';
        btn.setAttribute('aria-label', 'Locate me on the map');
        btn.innerHTML = `
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="4"></circle>
            <line x1="12" y1="2" x2="12" y2="5"></line>
            <line x1="12" y1="19" x2="12" y2="22"></line>
            <line x1="2" y1="12" x2="5" y2="12"></line>
            <line x1="19" y1="12" x2="22" y2="12"></line>
          </svg>
        `;
        L.DomEvent.disableClickPropagation(container);
        L.DomEvent.disableScrollPropagation(container);
        btn.addEventListener('click', () => locateUserOnce(btn));
        return container;
      }
    });
    return new LocateControl();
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

    return {
      fromStartMeters,
      fromEndMeters,
      fromStartText: formatDistance(fromStartMeters, 2),
      fromEndText: formatDistance(fromEndMeters, 2)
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
        popupElevEl.dataset.elevM = String(wp.ele);
        popupElevEl.textContent = `Elevation: ${formatElevation(wp.ele)}`;
      }
    }
    const inspElevEl = document.getElementById('insp-elev');
    if (inspElevEl && inspElevEl.dataset.trackId === track.id) {
      const idx = parseInt(inspElevEl.dataset.wpIndex, 10);
      const wp = track.waypoints[idx];
      if (wp && typeof wp.ele === 'number' && !isNaN(wp.ele)) {
        inspElevEl.dataset.elevM = String(wp.ele);
        inspElevEl.textContent = formatElevation(wp.ele);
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

  function getPoiPinColor(poi) {
    const raw = `${(poi && poi.type) || ''} ${(poi && poi.sym) || ''}`.toLowerCase();
    if (/water|drinking|fountain|tap/.test(raw)) return '#0ea5e9';
    if (/bike|bicycle|cycle|repair/.test(raw)) return '#10b981';
    if (/lodg|hotel|camp|hostel|guest/.test(raw)) return '#8b5cf6';
    if (/transport|train|station|rail|ferry|bus/.test(raw)) return '#475569';
    if (/view|summit|peak|scenic|camera/.test(raw)) return '#e11d48';
    if (/toilet|wc|restroom/.test(raw)) return '#14b8a6';
    if (/food|cafe|café|pub|bakery|restaurant|shop|supermarket/.test(raw)) return '#f59e0b';
    return '#f59e0b';
  }

  function createPoiMarkerIcon(isSelected = false, poi = null) {
    const fillColor = getPoiPinColor(poi);
    return L.divIcon({
      className: `gpx-wpt-marker${isSelected ? ' selected' : ''}`,
      html: `<svg class="gpx-wpt-pin-svg" width="24" height="32" viewBox="0 0 24 32" aria-hidden="true">
        <path d="M12 1.5C6.201 1.5 1.5 6.201 1.5 12c0 7.875 10.5 18.2 10.5 18.2S22.5 19.875 22.5 12C22.5 6.201 17.799 1.5 12 1.5z" fill="${fillColor}" stroke="#ffffff" stroke-width="2" />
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
      const isPoiDraggable = isActive && state.mode === 'editing';
      const poiMarker = L.marker([poi.lat, poi.lng], {
        icon: createPoiMarkerIcon(isSelectedPoi, poi),
        draggable: isPoiDraggable,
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

      poiMarker.on('dragstart', () => {
        pushUndoState('move GPX waypoint');
      });

      poiMarker.on('dragend', (e) => {
        const newPos = e.target.getLatLng();
        poi.lat = newPos.lat;
        poi.lng = newPos.lng;
        renderTrackOnMap(track);
        updateTrackStatsAndUI(track.id, false);
        if (
          state.selectedPoi &&
          state.selectedPoi.trackId === track.id &&
          state.selectedPoi.index === poiIdx
        ) {
          inspectGpxWaypoint(track, poiIdx);
        }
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
   * Returns true if the track forms a closed (or nearly closed) circular route.
   */
  function isCircularTrack(track) {
    if (!track || !Array.isArray(track.waypoints) || track.waypoints.length < 3) {
      return false;
    }
    const wps = track.waypoints;
    const stats = computeTrackStats(wps);
    if (!stats || stats.distanceMeters < 200) return false;
    const first = wps[0];
    const last = wps[wps.length - 1];
    const gapMeters = haversineDistanceMeters(first.lat, first.lng, last.lat, last.lng);
    const thresholdMeters = Math.min(500, Math.max(150, stats.distanceMeters * 0.05));
    return gapMeters <= thresholdMeters;
  }

  function canStartCircularRouteAtWaypoint(track, index) {
    if (!isCircularTrack(track)) return false;
    const wps = track.waypoints;
    if (index <= 0 || index >= wps.length) return false;
    if (index === wps.length - 1) {
      const gap = haversineDistanceMeters(wps[0].lat, wps[0].lng, wps[index].lat, wps[index].lng);
      if (gap <= 10) return false;
    }
    return true;
  }

  function rotateCircularTrackAtWaypoint(track, startIndex) {
    if (!canStartCircularRouteAtWaypoint(track, startIndex)) return false;

    pushUndoState('change route start');

    const wps = track.waypoints;
    const first = wps[0];
    const last = wps[wps.length - 1];
    const isCoincidentSeam = haversineDistanceMeters(first.lat, first.lng, last.lat, last.lng) <= 10;

    const tail = wps.slice(startIndex, isCoincidentSeam ? wps.length - 1 : wps.length);
    const head = wps.slice(0, startIndex);
    const startWp = wps[startIndex];
    const closingStart = {
      lat: startWp.lat,
      lng: startWp.lng,
      ele: typeof startWp.ele === 'number' && !isNaN(startWp.ele) ? startWp.ele : null,
      name: ''
    };

    track.waypoints = [...tail, ...head, closingStart];
    renumberTrackWaypoints(track);

    state.selectedPoi = null;
    state.selectedWaypoint = { trackId: track.id, index: 0 };
    state.activeTrackId = track.id;

    renderTrackOnMap(track);
    updateTrackStatsAndUI(track.id, true);
    inspectSelectedWaypoint(track, 0);
    showMapToast(`Route "${track.name}" now starts at WP0001.`);
    return true;
  }

  async function rotateCircularTrackAtSegment(track, segIndex, clickLatLng) {
    if (!isCircularTrack(track)) return false;
    const wps = track.waypoints;
    if (segIndex < 0 || segIndex >= wps.length - 1) return false;

    pushUndoState('change route start');

    const wpA = wps[segIndex];
    const wpB = wps[segIndex + 1];
    let estEle = null;
    if (
      typeof wpA.ele === 'number' && !isNaN(wpA.ele) &&
      typeof wpB.ele === 'number' && !isNaN(wpB.ele)
    ) {
      const segLen = haversineDistanceMeters(wpA.lat, wpA.lng, wpB.lat, wpB.lng);
      const distA = haversineDistanceMeters(wpA.lat, wpA.lng, clickLatLng.lat, clickLatLng.lng);
      const frac = segLen > 0 ? Math.max(0, Math.min(1, distA / segLen)) : 0;
      estEle = Math.round((wpA.ele + (wpB.ele - wpA.ele) * frac) * 10) / 10;
    }

    const first = wps[0];
    const last = wps[wps.length - 1];
    const isCoincidentSeam = haversineDistanceMeters(first.lat, first.lng, last.lat, last.lng) <= 10;

    const newStart = {
      lat: clickLatLng.lat,
      lng: clickLatLng.lng,
      ele: estEle,
      name: ''
    };
    const newEnd = {
      lat: clickLatLng.lat,
      lng: clickLatLng.lng,
      ele: estEle,
      name: ''
    };

    const tail = wps.slice(segIndex + 1, isCoincidentSeam ? wps.length - 1 : wps.length);
    const head = wps.slice(0, segIndex + 1);

    track.waypoints = [newStart, ...tail, ...head, newEnd];
    renumberTrackWaypoints(track);

    state.selectedPoi = null;
    state.selectedWaypoint = { trackId: track.id, index: 0 };
    state.activeTrackId = track.id;

    renderTrackOnMap(track);
    updateTrackStatsAndUI(track.id, true);
    inspectSelectedWaypoint(track, 0);
    showMapToast(`Route "${track.name}" now starts at WP0001.`);

    if (estEle === null) {
      await fetchElevationsForWaypoints([newStart, newEnd], track.id);
    }
    return true;
  }

  /**
   * Opens popup when clicking on a line segment between two waypoints when not in edit mode (Requirement 2)
   */
  function openSegmentInsertPopup(track, segIndex, clickLatLng) {
    const formattedCoords = formatLatLon5(clickLatLng.lat, clickLatLng.lng);
    const wpFrom = formatWaypointName(segIndex + 1);
    const wpTo = formatWaypointName(segIndex + 2);
    const canStartHere = isCircularTrack(track);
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
        ${canStartHere ? `
          <button type="button" class="popup-btn primary" id="popup-seg-start-here-btn">
            &#8635; Start Route Here (WP0001)
          </button>
        ` : ''}
        <button type="button" class="popup-btn primary" id="popup-insert-between-btn">
          + Insert Waypoint Here (${wpFrom} &ndash; ${wpTo})
        </button>
        <button type="button" class="popup-btn accent" id="popup-split-track-btn">
          &#9986; Split Track Here
        </button>
        <button type="button" class="popup-btn accent" id="popup-seg-add-gpx-wpt-btn">
          + Add GPX Waypoint (&lt;wpt&gt;)
        </button>
        ${buildExternalMapLinksHtml(clickLatLng.lat, clickLatLng.lng)}
      </div>
    `;

    const popup = L.popup({ closeButton: true, autoPan: true })
      .setLatLng(clickLatLng)
      .setContent(container)
      .openOn(map);

    const startHereBtn = container.querySelector('#popup-seg-start-here-btn');
    if (startHereBtn) {
      startHereBtn.addEventListener('click', async () => {
        map.closePopup(popup);
        await rotateCircularTrackAtSegment(track, segIndex, clickLatLng);
      });
    }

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

    const addGpxWptBtn = container.querySelector('#popup-seg-add-gpx-wpt-btn');
    if (addGpxWptBtn) {
      addGpxWptBtn.addEventListener('click', () => {
        map.closePopup(popup);
        openWaypointModal({
          mode: 'add',
          trackId: track.id,
          lat: clickLatLng.lat,
          lng: clickLatLng.lng,
          ele: null,
          name: ''
        });
      });
    }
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
    const canStartHere = canStartCircularRouteAtWaypoint(track, index);
    const total = track.waypoints.length;
    const wpName = wp.name || formatWaypointName(index + 1);

    let badgeRole = 'Intermediate Waypoint';
    if (isFirst && isLast) badgeRole = 'Single Waypoint';
    else if (isFirst) badgeRole = 'Start Waypoint (First)';
    else if (isLast) badgeRole = 'End Waypoint (Last)';

    const elevStr = typeof wp.ele === 'number' && !isNaN(wp.ele) ? formatElevation(wp.ele) : 'Fetching...';
    const elevAttr = typeof wp.ele === 'number' && !isNaN(wp.ele) ? String(wp.ele) : '';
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
        <div id="active-wp-popup-elev" data-track-id="${track.id}" data-wp-index="${index}" data-elev-m="${elevAttr}" style="margin-top:3px;">Elevation: ${elevStr}</div>
        <div id="active-wp-popup-from-start" data-dist-m="${distInfo.fromStartMeters}" style="margin-top:3px;">From Start: ${distInfo.fromStartText}</div>
        <div id="active-wp-popup-from-end" data-dist-m="${distInfo.fromEndMeters}" style="margin-top:2px;">From End: ${distInfo.fromEndText}</div>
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
        ${canStartHere ? `
          <button type="button" class="popup-btn primary" id="popup-wp-start-here-btn">
            &#8635; Start Route Here (WP0001)
          </button>
        ` : ''}
        ${canSplitHere ? `
          <button type="button" class="popup-btn accent" id="popup-split-wp-btn">
            &#9986; Split Track Here (${escapeHtml(wpName)})
          </button>
        ` : ''}
        <button type="button" class="popup-btn accent" id="popup-wp-add-gpx-wpt-btn">
          + Add GPX Waypoint (&lt;wpt&gt;)
        </button>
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

    const startHereBtn = container.querySelector('#popup-wp-start-here-btn');
    if (startHereBtn) {
      startHereBtn.addEventListener('click', () => {
        map.closePopup(popup);
        rotateCircularTrackAtWaypoint(track, index);
      });
    }

    const splitWpBtn = container.querySelector('#popup-split-wp-btn');
    if (splitWpBtn) {
      splitWpBtn.addEventListener('click', async () => {
        map.closePopup(popup);
        await splitTrackAtWaypoint(track, index);
      });
    }

    const addGpxWptBtn = container.querySelector('#popup-wp-add-gpx-wpt-btn');
    if (addGpxWptBtn) {
      addGpxWptBtn.addEventListener('click', () => {
        map.closePopup(popup);
        openWaypointModal({
          mode: 'add',
          trackId: track.id,
          lat: wp.lat,
          lng: wp.lng,
          ele: typeof wp.ele === 'number' && !isNaN(wp.ele) ? wp.ele : null,
          name: ''
        });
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

  function closeAllTracks() {
    if (state.tracks.length === 0) return;

    const hasAnyData = state.tracks.some(
      (t) => t.waypoints.length > 0 || (t.poiWaypoints && t.poiWaypoints.length > 0)
    );
    if (hasAnyData) {
      pushUndoState('close all tracks');
    }

    state.tracks.forEach((t) => {
      if (t.polyline) map.removeLayer(t.polyline);
      if (t.hitPolyline) map.removeLayer(t.hitPolyline);
      (t.markers || []).forEach((m) => map.removeLayer(m));
      (t.poiMarkers || []).forEach((m) => map.removeLayer(m));
    });

    state.tracks = [];
    state.activeTrackId = null;
    state.renamingTrackId = null;
    state.movingWaypoint = null;
    state.hoveredElevIndex = null;

    if (state.selectedWaypoint || state.selectedPoi) {
      clearPointInspector();
    }

    map.closePopup();
    clearPreviewLine();
    clearElevationHoverMarker();
    setMode('idle', null);
    updateTrackStatsAndUI(null);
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
      if (el.wptModal && !el.wptModal.classList.contains('hidden')) {
        closeWaypointModal();
        return;
      }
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
    el.pointInspector.innerHTML = `<p class="empty-state-sm">Click any point on the map (when not drawing) to inspect its coordinates, elevation, address, or find nearby shops, food, water, bike shops, and camping.</p>`;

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
    state.nearbyPoiCategory = '';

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
    const elevText = hasEle ? formatElevation(wp.ele) : 'Fetching...';
    const elevAttr = hasEle ? String(wp.ele) : '';
    const distInfo = computeWaypointTrackDistances(track.waypoints, index);
    const canStartHere = canStartCircularRouteAtWaypoint(track, index);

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
        <span class="inspector-val" id="insp-elev" data-track-id="${track.id}" data-wp-index="${index}" data-elev-m="${elevAttr}">${elevText}</span>
        <span class="inspector-key">From Start:</span>
        <span class="inspector-val" id="insp-from-start" data-dist-m="${distInfo.fromStartMeters}">${distInfo.fromStartText}</span>
        <span class="inspector-key">From End:</span>
        <span class="inspector-val" id="insp-from-end" data-dist-m="${distInfo.fromEndMeters}">${distInfo.fromEndText}</span>
      </div>
      <div class="inspector-address" id="insp-addr">Looking up OSM place info...</div>
      <div class="popup-actions">
        ${canStartHere ? `
          <button type="button" class="popup-btn primary" id="insp-start-route-here-btn">&#8635; Start Route Here (WP0001)</button>
        ` : ''}
        <button type="button" class="popup-btn accent" id="insp-add-wpt-btn">+ Add GPX Waypoint (&lt;wpt&gt;)</button>
        ${buildExternalMapLinksHtml(wp.lat, wp.lng)}
      </div>
      ${buildNearbyPoiSectionHtml()}
    `;
    wireNearbyPoiButtons(el.pointInspector, wp.lat, wp.lng);

    const inspStartHereBtn = el.pointInspector.querySelector('#insp-start-route-here-btn');
    if (inspStartHereBtn) {
      inspStartHereBtn.addEventListener('click', () => {
        map.closePopup();
        rotateCircularTrackAtWaypoint(track, index);
      });
    }

    let resolvedPlaceName = '';
    const inspAddWptBtn = el.pointInspector.querySelector('#insp-add-wpt-btn');
    if (inspAddWptBtn) {
      inspAddWptBtn.addEventListener('click', () => {
        openWaypointModal({
          mode: 'add',
          trackId: track.id,
          lat: wp.lat,
          lng: wp.lng,
          ele: typeof wp.ele === 'number' && !isNaN(wp.ele) ? wp.ele : null,
          name: resolvedPlaceName
        });
      });
    }

    const placeData = await reverseGeocodeNominatim(wp.lat, wp.lng);
    if (state.inspectorRequestId !== reqId) return;

    resolvedPlaceName = placeData?.name || '';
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

  // ==================== ADD / EDIT / DELETE CUSTOM GPX WAYPOINTS (<wpt>) ====================
  function deleteGpxWaypoint(track, poiIndex) {
    if (!track || !track.poiWaypoints || !track.poiWaypoints[poiIndex]) return;
    pushUndoState('delete GPX waypoint');
    track.poiWaypoints.splice(poiIndex, 1);

    if (state.selectedPoi && state.selectedPoi.trackId === track.id) {
      if (state.selectedPoi.index === poiIndex) {
        clearPointInspector();
      } else if (state.selectedPoi.index > poiIndex) {
        state.selectedPoi.index -= 1;
        inspectGpxWaypoint(track, state.selectedPoi.index);
      }
    }
    map.closePopup();
    renderTrackOnMap(track);
    updateTrackStatsAndUI(track.id, false);
  }

  function closeWaypointModal() {
    if (el.wptModal) {
      el.wptModal.classList.add('hidden');
    }
    state.wptModalContext = null;
  }

  function openWaypointModal({
    mode = 'add',
    trackId = null,
    poiIndex = -1,
    lat,
    lng,
    ele = null,
    name = '',
    type = 'Waypoint',
    desc = ''
  }) {
    if (!el.wptModal) return;

    state.wptModalContext = { mode, trackId, poiIndex, lat, lng, ele };

    if (el.wptModalTitle) {
      el.wptModalTitle.textContent = mode === 'edit' ? 'Edit GPX Waypoint' : 'Add GPX Waypoint';
    }
    if (el.wptCoordsPreview) {
      el.wptCoordsPreview.textContent = `${formatLatLon5(lat, lng)}${typeof ele === 'number' && !isNaN(ele) ? ` • ${formatElevation(ele)}` : ''}`;
    }
    if (el.wptNameInput) {
      el.wptNameInput.value = name || '';
    }
    if (el.wptDescInput) {
      el.wptDescInput.value = desc || '';
    }
    if (el.wptTypeSelect) {
      const normalizedType = String(type || 'Waypoint').trim().toLowerCase();
      const matchingOpt = Array.from(el.wptTypeSelect.options).find(
        (opt) => opt.value.toLowerCase() === normalizedType
      );
      el.wptTypeSelect.value = matchingOpt ? matchingOpt.value : 'Waypoint';
    }

    if (el.wptTrackGroup && el.wptTrackSelect) {
      if (mode === 'edit') {
        el.wptTrackGroup.classList.add('hidden');
      } else {
        el.wptTrackGroup.classList.remove('hidden');
        el.wptTrackSelect.innerHTML = '';
        if (state.tracks.length === 0) {
          const opt = document.createElement('option');
          opt.value = '__new__';
          opt.textContent = 'Create new "Waypoints" track';
          el.wptTrackSelect.appendChild(opt);
        } else {
          state.tracks.forEach((t) => {
            const opt = document.createElement('option');
            opt.value = t.id;
            opt.textContent = t.name;
            el.wptTrackSelect.appendChild(opt);
          });
          const preferredId = trackId || state.activeTrackId || state.tracks[0].id;
          if (preferredId && getTrackById(preferredId)) {
            el.wptTrackSelect.value = preferredId;
          }
        }
      }
    }

    el.wptModal.classList.remove('hidden');
    if (el.wptNameInput) {
      setTimeout(() => {
        el.wptNameInput.focus();
        el.wptNameInput.select();
      }, 0);
    }
  }

  function saveWaypointFromModal() {
    const ctx = state.wptModalContext;
    if (!ctx) return;

    const rawName = el.wptNameInput ? el.wptNameInput.value.trim() : '';
    const wptName = rawName || 'Waypoint';
    const wptType = el.wptTypeSelect ? el.wptTypeSelect.value : 'Waypoint';
    const wptDesc = el.wptDescInput ? el.wptDescInput.value.trim() : '';

    if (ctx.mode === 'edit') {
      const track = getTrackById(ctx.trackId);
      const poi = track && track.poiWaypoints ? track.poiWaypoints[ctx.poiIndex] : null;
      if (!track || !poi) {
        closeWaypointModal();
        return;
      }
      pushUndoState('edit GPX waypoint');
      poi.name = wptName;
      poi.type = wptType;
      poi.sym = wptType;
      poi.desc = wptDesc;

      const editTrackId = track.id;
      const editIdx = ctx.poiIndex;
      closeWaypointModal();
      renderTrackOnMap(track);
      updateTrackStatsAndUI(editTrackId, false);
      inspectGpxWaypoint(track, editIdx);
      return;
    }

    // Adding a new GPX <wpt>
    const selectedTrackId = el.wptTrackSelect ? el.wptTrackSelect.value : '';
    pushUndoState('add GPX waypoint');

    let targetTrack = selectedTrackId && selectedTrackId !== '__new__'
      ? getTrackById(selectedTrackId)
      : getActiveTrack();

    if (!targetTrack) {
      targetTrack = createTrackObject('Waypoints', [], []);
      state.tracks.push(targetTrack);
    }

    if (!Array.isArray(targetTrack.poiWaypoints)) {
      targetTrack.poiWaypoints = [];
    }
    targetTrack.visible = true;

    const newPoi = {
      lat: ctx.lat,
      lng: ctx.lng,
      ele: typeof ctx.ele === 'number' && !isNaN(ctx.ele) ? Math.round(ctx.ele * 10) / 10 : null,
      time: '',
      name: wptName,
      cmt: '',
      desc: wptDesc,
      sym: wptType,
      type: wptType,
      extraXml: ''
    };

    targetTrack.poiWaypoints.push(newPoi);
    const newIndex = targetTrack.poiWaypoints.length - 1;
    state.activeTrackId = targetTrack.id;

    closeWaypointModal();
    renderTrackOnMap(targetTrack);
    updateTrackStatsAndUI(targetTrack.id, false);
    inspectGpxWaypoint(targetTrack, newIndex);
  }

  if (el.wptModalClose) el.wptModalClose.addEventListener('click', closeWaypointModal);
  if (el.wptModalCancel) el.wptModalCancel.addEventListener('click', closeWaypointModal);
  if (el.wptModalConfirm) el.wptModalConfirm.addEventListener('click', saveWaypointFromModal);
  if (el.wptNameInput) {
    el.wptNameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        saveWaypointFromModal();
      }
    });
  }

  /**
   * Inspects a standalone GPX <wpt> marker in both the Clicked Point Inspector and map popup.
   */
  async function inspectGpxWaypoint(track, poiIndex) {
    if (!track || !track.poiWaypoints || !track.poiWaypoints[poiIndex]) return;

    const reqId = ++state.inspectorRequestId;
    state.nearbyPoiCategory = '';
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
    const initialElevText = hasEle ? formatElevation(poi.ele) : 'Loading...';
    const initialElevAttr = hasEle ? String(poi.ele) : '';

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
        <span class="inspector-val" id="insp-elev" data-elev-m="${initialElevAttr}">${initialElevText}</span>
      </div>
      <div class="inspector-address" id="insp-addr">Looking up OSM place info...</div>
      <div class="popup-actions">
        <div class="external-map-links">
          <button type="button" class="popup-btn accent" id="insp-edit-poi-btn">Edit Waypoint</button>
          <button type="button" class="popup-btn danger" id="insp-delete-poi-btn">Delete Waypoint</button>
        </div>
        ${buildExternalMapLinksHtml(poi.lat, poi.lng)}
      </div>
      ${buildNearbyPoiSectionHtml()}
    `;
    wireNearbyPoiButtons(el.pointInspector, poi.lat, poi.lng);

    const inspEditBtn = el.pointInspector.querySelector('#insp-edit-poi-btn');
    if (inspEditBtn) {
      inspEditBtn.addEventListener('click', () => {
        openWaypointModal({
          mode: 'edit',
          trackId: track.id,
          poiIndex,
          lat: poi.lat,
          lng: poi.lng,
          ele: poi.ele,
          name: poi.name,
          type: poi.type || poi.sym || 'Waypoint',
          desc: poi.desc
        });
      });
    }
    const inspDeleteBtn = el.pointInspector.querySelector('#insp-delete-poi-btn');
    if (inspDeleteBtn) {
      inspDeleteBtn.addEventListener('click', () => {
        deleteGpxWaypoint(track, poiIndex);
      });
    }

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
        <div id="active-poi-popup-elev" data-elev-m="${initialElevAttr}" style="margin-top:3px;">Elevation: ${initialElevText}</div>
      </div>
      <div class="popup-detail">
        ${poi.desc ? `<div>${escapeHtml(poi.desc)}</div>` : ''}
        ${typeSymText ? `<div>Type: ${escapeHtml(typeSymText)}</div>` : ''}
        <div>Track: <strong>${escapeHtml(track.name)}</strong></div>
      </div>
      <div class="popup-actions">
        <div class="external-map-links">
          <button type="button" class="popup-btn accent" id="popup-edit-poi-btn">Edit</button>
          <button type="button" class="popup-btn danger" id="popup-delete-poi-btn">Delete</button>
        </div>
        ${buildExternalMapLinksHtml(poi.lat, poi.lng)}
      </div>
    `;

    const popupEditBtn = popupContainer.querySelector('#popup-edit-poi-btn');
    if (popupEditBtn) {
      popupEditBtn.addEventListener('click', () => {
        map.closePopup();
        openWaypointModal({
          mode: 'edit',
          trackId: track.id,
          poiIndex,
          lat: poi.lat,
          lng: poi.lng,
          ele: poi.ele,
          name: poi.name,
          type: poi.type || poi.sym || 'Waypoint',
          desc: poi.desc
        });
      });
    }
    const popupDeleteBtn = popupContainer.querySelector('#popup-delete-poi-btn');
    if (popupDeleteBtn) {
      popupDeleteBtn.addEventListener('click', () => {
        deleteGpxWaypoint(track, poiIndex);
      });
    }

    L.popup({ closeButton: true, offset: [0, -24], autoPan: true })
      .setLatLng([poi.lat, poi.lng])
      .setContent(popupContainer)
      .openOn(map);

    const [elev, placeData] = await Promise.all([
      hasEle ? Promise.resolve(poi.ele) : fetchSinglePointElevation(poi.lat, poi.lng),
      reverseGeocodeNominatim(poi.lat, poi.lng)
    ]);

    if (state.inspectorRequestId !== reqId) return;

    const elevText = elev !== null ? formatElevation(elev) : 'N/A';
    const elevAttr = elev !== null ? String(elev) : '';
    const inspElevEl = document.getElementById('insp-elev');
    if (inspElevEl) {
      inspElevEl.dataset.elevM = elevAttr;
      inspElevEl.textContent = elevText;
    }

    const popupElevEl = document.getElementById('active-poi-popup-elev');
    if (popupElevEl) {
      popupElevEl.dataset.elevM = elevAttr;
      popupElevEl.textContent = `Elevation: ${elevText}`;
    }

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
    state.nearbyPoiCategory = '';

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

    const initialPopupEl = document.createElement('div');
    initialPopupEl.innerHTML = `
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
      ${buildNearbyPoiSectionHtml()}
    `;
    wireNearbyPoiButtons(initialPopupEl, lat, lng);

    state.inspectorMarker.bindPopup(initialPopupEl).openPopup();

    let resolvedElev = null;
    let resolvedPlaceName = '';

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
      <div class="popup-actions">
        <button type="button" class="popup-btn accent" id="insp-add-wpt-btn">+ Add GPX Waypoint (&lt;wpt&gt;)</button>
        ${buildExternalMapLinksHtml(lat, lng)}
      </div>
      ${buildNearbyPoiSectionHtml()}
    `;
    wireNearbyPoiButtons(el.pointInspector, lat, lng);

    const inspAddWptBtn = el.pointInspector.querySelector('#insp-add-wpt-btn');
    if (inspAddWptBtn) {
      inspAddWptBtn.addEventListener('click', () => {
        openWaypointModal({
          mode: 'add',
          lat,
          lng,
          ele: resolvedElev,
          name: resolvedPlaceName
        });
      });
    }

    // Fetch Elevation & Nominatim Reverse Geocode in parallel
    const [elev, placeData] = await Promise.all([
      fetchSinglePointElevation(lat, lng),
      reverseGeocodeNominatim(lat, lng)
    ]);

    if (state.inspectorRequestId !== reqId) return;

    resolvedElev = elev;
    resolvedPlaceName = placeData?.name || '';
    const elevText = elev !== null ? formatElevation(elev) : 'N/A';
    const elevAttr = elev !== null ? String(elev) : '';
    const placeName = placeData?.display_name || 'Open area / Unnamed location';
    const category = placeData?.type ? `${placeData.class || ''}: ${placeData.type}`.replace(/^:\s*/, '') : '';

    // Update Sidebar Inspector
    const inspElevEl = document.getElementById('insp-elev');
    const inspAddrEl = document.getElementById('insp-addr');
    if (inspElevEl) {
      inspElevEl.dataset.elevM = elevAttr;
      inspElevEl.textContent = elevText;
    }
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
          <div id="insp-popup-elev" data-elev-m="${elevAttr}" style="margin-top:3px;">Elev: ${elevText}</div>
        </div>
        <div class="popup-detail">${escapeHtml(placeName)}</div>
        <div class="popup-actions">
          <button type="button" class="popup-btn primary" id="insp-start-track-here">Start New Track Here</button>
          <button type="button" class="popup-btn accent" id="popup-add-wpt-btn">+ Add GPX Waypoint (&lt;wpt&gt;)</button>
          ${buildExternalMapLinksHtml(lat, lng)}
        </div>
        ${buildNearbyPoiSectionHtml()}
      `;

      wireNearbyPoiButtons(popupContent, lat, lng);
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
      const addWptBtn = popupContent.querySelector('#popup-add-wpt-btn');
      if (addWptBtn) {
        addWptBtn.addEventListener('click', () => {
          map.closePopup();
          openWaypointModal({
            mode: 'add',
            lat,
            lng,
            ele: elev,
            name: placeData?.name || ''
          });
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

  // ==================== COORDINATE PARSING & LOOKUP ====================
  function parseDmsComponent(token) {
    if (!token) return null;
    const raw = token.trim();
    if (!raw) return null;

    const match = raw.match(
      /^([NSEW])?\s*([+-]?)(\d+(?:\.\d+)?)(?:\s*[°d]\s*(?:(\d+(?:\.\d+)?)\s*['m]\s*(?:(\d+(?:\.\d+)?)\s*["s]?\s*)?)?|\s+(\d+(?:\.\d+)?)(?:\s+(\d+(?:\.\d+)?))?\s*)?([NSEW])?$/i
    );
    if (!match) return null;

    const prefixDir = match[1] ? match[1].toUpperCase() : '';
    const signStr = match[2] || '';
    const deg = parseFloat(match[3]);
    const min = match[4] !== undefined ? parseFloat(match[4]) : match[6] !== undefined ? parseFloat(match[6]) : 0;
    const sec = match[5] !== undefined ? parseFloat(match[5]) : match[7] !== undefined ? parseFloat(match[7]) : 0;
    const suffixDir = match[8] ? match[8].toUpperCase() : '';

    if (prefixDir && suffixDir) return null;
    const dir = prefixDir || suffixDir || null;
    if (isNaN(deg) || isNaN(min) || isNaN(sec)) return null;
    if (min < 0 || min >= 60 || sec < 0 || sec >= 60) return null;

    let value = deg + min / 60 + sec / 3600;
    if (signStr === '-' || dir === 'S' || dir === 'W') {
      value = -Math.abs(value);
    }

    return {
      value,
      dir,
      hasHint: Boolean(dir || signStr || /[°'"]/.test(raw) || raw.includes('.'))
    };
  }

  function validateLatLngPair(lat, lng) {
    if (typeof lat !== 'number' || typeof lng !== 'number' || isNaN(lat) || isNaN(lng)) return null;
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
    return { lat, lng };
  }

  function parseCoordinatesInput(rawInput) {
    if (typeof rawInput !== 'string') return null;
    let text = rawInput
      .trim()
      .replace(/[′’]/g, "'")
      .replace(/[″”]/g, '"')
      .replace(/[˚º]/g, '°')
      .replace(/[−–]/g, '-');
    if (!text) return null;

    // 1. Google Maps @lat,lng URL fragment
    let m = text.match(/@(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
    if (m) return validateLatLngPair(parseFloat(m[1]), parseFloat(m[2]));

    // 2. Query parameter (?q=lat,lng, &ll=lat,lng, &destination=lat,lng)
    m = text.match(/[?&](?:q|ll|destination)=(-?\d+(?:\.\d+)?)(?:%2C|,)\s*(-?\d+(?:\.\d+)?)/i);
    if (m) return validateLatLngPair(parseFloat(m[1]), parseFloat(m[2]));

    // 3. OpenStreetMap #map=zoom/lat/lng
    m = text.match(/#map=\d+(?:\.\d+)?\/(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)/i);
    if (m) return validateLatLngPair(parseFloat(m[1]), parseFloat(m[2]));

    // 4. geo:lat,lng URI
    m = text.match(/^geo:\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/i);
    if (m) return validateLatLngPair(parseFloat(m[1]), parseFloat(m[2]));

    // Strip optional lat:/lon:/lng: labels
    const cleaned = text
      .replace(/\b(?:lat(?:itude)?|lon(?:gitude)?|lng)\s*[:=]\s*/gi, '')
      .trim();

    // 5. Explicit hemisphere DMS / DDM / decimal pair (supports lat/lon or lon/lat order)
    const dirTokenRe =
      /(?:[NSEW]\s*[+-]?\d+(?:\.\d+)?(?:\s*[°d]\s*(?:\d+(?:\.\d+)?\s*['m]\s*(?:\d+(?:\.\d+)?\s*["s]?)?)?|\s+\d+(?:\.\d+)?(?:\s+\d+(?:\.\d+)?)?)?|[+-]?\d+(?:\.\d+)?(?:\s*[°d]\s*(?:\d+(?:\.\d+)?\s*['m]\s*(?:\d+(?:\.\d+)?\s*["s]?)?)?|\s+\d+(?:\.\d+)?(?:\s+\d+(?:\.\d+)?)?)?\s*[NSEW])/gi;
    const dirTokens = cleaned.match(dirTokenRe);
    if (dirTokens && dirTokens.length === 2) {
      const leftover = cleaned.replace(dirTokenRe, '').replace(/[,;\s/]+/g, '');
      if (leftover === '') {
        const a = parseDmsComponent(dirTokens[0]);
        const b = parseDmsComponent(dirTokens[1]);
        if (a && b && a.dir && b.dir) {
          const aIsLat = a.dir === 'N' || a.dir === 'S';
          const bIsLat = b.dir === 'N' || b.dir === 'S';
          if (aIsLat !== bIsLat) {
            return aIsLat
              ? validateLatLngPair(a.value, b.value)
              : validateLatLngPair(b.value, a.value);
          }
        }
      }
    }

    // 6. Standard decimal / DMS pair separated by comma, semicolon, or whitespace
    let parts = null;
    let hasExplicitSep = false;
    if (/[,;]/.test(cleaned)) {
      parts = cleaned.split(/[,;]/).map((s) => s.trim()).filter(Boolean);
      hasExplicitSep = true;
    } else {
      parts = cleaned.split(/\s+/).filter(Boolean);
    }

    if (parts && parts.length === 2) {
      const a = parseDmsComponent(parts[0]);
      const b = parseDmsComponent(parts[1]);
      if (a && b && !a.dir && !b.dir && (hasExplicitSep || a.hasHint || b.hasHint)) {
        return validateLatLngPair(a.value, b.value);
      }
    }

    // 7. Degree-formatted pair without comma/hemisphere (e.g. 53°28'37" -3°01'30")
    m = cleaned.match(
      /^([+-]?\d+(?:\.\d+)?\s*[°d](?:\s*\d+(?:\.\d+)?\s*['m](?:\s*\d+(?:\.\d+)?\s*["s]?)?)?)\s+([+-]?\d+(?:\.\d+)?\s*[°d](?:\s*\d+(?:\.\d+)?\s*['m](?:\s*\d+(?:\.\d+)?\s*["s]?)?)?)$/i
    );
    if (m) {
      const a = parseDmsComponent(m[1]);
      const b = parseDmsComponent(m[2]);
      if (a && b) return validateLatLngPair(a.value, b.value);
    }

    return null;
  }

  function goToCoordinates(lat, lng) {
    el.searchResults.classList.add('hidden');
    const targetZoom = Math.max(map.getZoom(), 15);
    map.flyTo([lat, lng], targetZoom, { duration: 0.9 });
    inspectMapPoint(lat, lng);
  }

  function renderCoordinateSearchResult(coords) {
    const formatted = formatLatLon5(coords.lat, coords.lng);
    el.searchResults.innerHTML = '';
    const li = document.createElement('li');
    li.innerHTML = `
      <span class="search-result-title">Go to ${escapeHtml(formatted)}<span class="search-result-coord-badge">Coordinates</span></span>
      <span class="search-result-sub">Jump map to these exact coordinates and inspect elevation &amp; nearby POIs</span>
    `;
    li.addEventListener('click', () => {
      goToCoordinates(coords.lat, coords.lng);
    });
    el.searchResults.appendChild(li);
    el.searchResults.classList.remove('hidden');
  }

  if (el.btnGotoCoords && el.gotoCoordsForm) {
    el.btnGotoCoords.addEventListener('click', () => {
      const willShow = el.gotoCoordsForm.classList.contains('hidden');
      el.gotoCoordsForm.classList.toggle('hidden', !willShow);
      if (el.gotoCoordsError) {
        el.gotoCoordsError.textContent = '';
        el.gotoCoordsError.classList.add('hidden');
      }
      if (willShow && el.gotoCoordsInput) {
        el.gotoCoordsInput.focus();
        el.gotoCoordsInput.select();
      }
    });

    el.gotoCoordsForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const raw = el.gotoCoordsInput ? el.gotoCoordsInput.value : '';
      const coords = parseCoordinatesInput(raw);
      if (!coords) {
        if (el.gotoCoordsError) {
          el.gotoCoordsError.textContent = "Enter valid coordinates, e.g. 53.477, -3.025 or 53°28'N 3°01'W.";
          el.gotoCoordsError.classList.remove('hidden');
        }
        return;
      }
      if (el.gotoCoordsError) {
        el.gotoCoordsError.textContent = '';
        el.gotoCoordsError.classList.add('hidden');
      }
      el.gotoCoordsForm.classList.add('hidden');
      goToCoordinates(coords.lat, coords.lng);
    });

    if (el.gotoCoordsInput) {
      el.gotoCoordsInput.addEventListener('input', () => {
        if (el.gotoCoordsError) {
          el.gotoCoordsError.textContent = '';
          el.gotoCoordsError.classList.add('hidden');
        }
      });
      el.gotoCoordsInput.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          el.gotoCoordsForm.classList.add('hidden');
        }
      });
    }
  }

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

    const coords = parseCoordinatesInput(q);
    if (coords) {
      renderCoordinateSearchResult(coords);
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
      const coords = parseCoordinatesInput(q);
      if (coords) {
        goToCoordinates(coords.lat, coords.lng);
        return;
      }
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
    const coords = parseCoordinatesInput(query);
    if (coords) {
      renderCoordinateSearchResult(coords);
      return;
    }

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

  // ==================== ELEVATION METRICS, GRADIENT, RIDE TIME, TRIP SUMMARY & DISTANCE MARKERS ====================
  function formatEstimatedRideTime(distanceMeters, elevGainMeters, speedKmh = state.ridingSpeedKmh) {
    if (!distanceMeters || distanceMeters <= 0) return '0m';
    const distanceKm = distanceMeters / 1000;
    const safeSpeedKmh = Math.max(5, Math.min(60, Number(speedKmh) || 20));
    const totalHours = (distanceKm / safeSpeedKmh) + ((elevGainMeters || 0) / 300) * (10 / 60);
    const totalMinutes = Math.max(1, Math.round(totalHours * 60));
    const hrs = Math.floor(totalMinutes / 60);
    const mins = totalMinutes % 60;
    return hrs > 0 ? `${hrs}h ${mins}m` : `${mins}m`;
  }

  function getGradientColor(pct) {
    if (pct === null || pct === undefined || isNaN(pct)) return '#10b981';
    if (pct < -6) return '#2563eb';
    if (pct < -1) return '#38bdf8';
    if (pct < 3) return '#10b981';
    if (pct < 6) return '#f59e0b';
    if (pct < 9) return '#f97316';
    return '#ef4444';
  }

  function computeElevationProfileMetrics(track) {
    if (!track || !Array.isArray(track.waypoints) || track.waypoints.length === 0) {
      return { cumDistMeters: [], totalDistMeters: 0, gradPct: [], maxGradePct: null, biggestClimb: null };
    }

    const wps = track.waypoints;
    const n = wps.length;
    const cumDistMeters = new Array(n).fill(0);

    for (let i = 1; i < n; i++) {
      cumDistMeters[i] = cumDistMeters[i - 1] + haversineDistanceMeters(
        wps[i - 1].lat,
        wps[i - 1].lng,
        wps[i].lat,
        wps[i].lng
      );
    }
    const totalDistMeters = cumDistMeters[n - 1] || 0;

    // Smoothed grade (%) at each valid elevation point using >= 80m window where possible
    const gradPct = new Array(n).fill(null);
    let maxGradeAbs = 0;
    let maxGradePct = null;

    for (let i = 0; i < n; i++) {
      if (typeof wps[i].ele !== 'number' || isNaN(wps[i].ele)) continue;

      let left = i;
      let right = i;
      for (let step = 1; step <= 6; step++) {
        if (left > 0) left -= 1;
        if (right < n - 1) right += 1;
        if (cumDistMeters[right] - cumDistMeters[left] >= 80) break;
      }

      while (left < i && (typeof wps[left].ele !== 'number' || isNaN(wps[left].ele))) left += 1;
      while (right > i && (typeof wps[right].ele !== 'number' || isNaN(wps[right].ele))) right -= 1;

      const spanDist = cumDistMeters[right] - cumDistMeters[left];
      if (spanDist >= 10 && right > left) {
        const rawPct = ((wps[right].ele - wps[left].ele) / spanDist) * 100;
        const clamped = Math.max(-25, Math.min(25, rawPct));
        gradPct[i] = clamped;
        if (clamped > maxGradeAbs) {
          maxGradeAbs = clamped;
          maxGradePct = clamped;
        }
      }
    }

    // Identify biggest contiguous climb (gain >= 30m, avg grade >= 1.5%, small dip tolerance 15m)
    let biggestClimb = null;
    let climbStartIdx = null;
    let peakIdx = null;
    let minEleInClimb = Infinity;
    let peakEleInClimb = -Infinity;

    const finalizeClimb = () => {
      if (climbStartIdx !== null && peakIdx !== null && peakIdx > climbStartIdx) {
        const gain = wps[peakIdx].ele - wps[climbStartIdx].ele;
        const dist = cumDistMeters[peakIdx] - cumDistMeters[climbStartIdx];
        const avgGrade = dist > 0 ? (gain / dist) * 100 : 0;
        if (gain >= 30 && avgGrade >= 1.5) {
          if (!biggestClimb || gain > biggestClimb.gainMeters) {
            biggestClimb = {
              gainMeters: Math.round(gain),
              distMeters: dist,
              avgGradePct: avgGrade
            };
          }
        }
      }
      climbStartIdx = null;
      peakIdx = null;
      minEleInClimb = Infinity;
      peakEleInClimb = -Infinity;
    };

    for (let i = 0; i < n; i++) {
      const ele = wps[i].ele;
      if (typeof ele !== 'number' || isNaN(ele)) continue;

      if (climbStartIdx === null) {
        climbStartIdx = i;
        peakIdx = i;
        minEleInClimb = ele;
        peakEleInClimb = ele;
      } else if (ele >= peakEleInClimb) {
        peakEleInClimb = ele;
        peakIdx = i;
      } else if (peakEleInClimb - ele > 15 || ele < minEleInClimb) {
        finalizeClimb();
        climbStartIdx = i;
        peakIdx = i;
        minEleInClimb = ele;
        peakEleInClimb = ele;
      }
    }
    finalizeClimb();

    return { cumDistMeters, totalDistMeters, gradPct, maxGradePct, biggestClimb };
  }

  function clearElevationHoverMarker() {
    state.hoveredElevIndex = null;
    if (state.elevHoverMarker && map.hasLayer(state.elevHoverMarker)) {
      map.removeLayer(state.elevHoverMarker);
    }
    state.elevHoverMarker = null;
  }

  function renderActiveTrackGradientLine() {
    if (!state.gradientLineLayer) return;
    state.gradientLineLayer.clearLayers();

    if (!state.showGradientLine) return;
    const track = getActiveTrack();
    if (!track || track.visible === false || track.waypoints.length < 2) return;

    const validCount = track.waypoints.filter((w) => typeof w.ele === 'number' && !isNaN(w.ele)).length;
    if (validCount < 2) return;

    const { gradPct } = computeElevationProfileMetrics(track);
    for (let i = 0; i < track.waypoints.length - 1; i++) {
      const a = track.waypoints[i];
      const b = track.waypoints[i + 1];
      let segPct = 0;
      if (typeof a.ele === 'number' && typeof b.ele === 'number') {
        const d = haversineDistanceMeters(a.lat, a.lng, b.lat, b.lng);
        segPct = d >= 5 ? ((b.ele - a.ele) / d) * 100 : (gradPct[i] ?? 0);
      } else {
        segPct = gradPct[i] ?? gradPct[i + 1] ?? 0;
      }

      L.polyline([[a.lat, a.lng], [b.lat, b.lng]], {
        color: getGradientColor(segPct),
        weight: 5,
        opacity: 0.92,
        lineCap: 'round',
        interactive: false
      }).addTo(state.gradientLineLayer);
    }
  }

  function syncDistanceMarkerOptions() {
    if (!el.distMarkersSelect) return;

    const unitOpts = isImperial()
      ? [
        { value: 'off', label: 'Off' },
        { value: '1mi', label: '1 mi' },
        { value: '5mi', label: '5 mi' },
        { value: '10mi', label: '10 mi' }
      ]
      : [
        { value: 'off', label: 'Off' },
        { value: '1km', label: '1 km' },
        { value: '5km', label: '5 km' },
        { value: '10km', label: '10 km' }
      ];

    const modeMap = isImperial()
      ? { '1km': '1mi', '5km': '5mi', '10km': '10mi' }
      : { '1mi': '1km', '5mi': '5km', '10mi': '10km' };

    if (modeMap[state.distMarkerMode]) {
      state.distMarkerMode = modeMap[state.distMarkerMode];
      try {
        localStorage.setItem('gpx_builder_dist_markers', state.distMarkerMode);
      } catch (_e) {
        // Ignore
      }
    }

    el.distMarkersSelect.innerHTML = unitOpts
      .map((o) => `<option value="${o.value}">${o.label}</option>`)
      .join('');
    const validValues = unitOpts.map((o) => o.value);
    if (!validValues.includes(state.distMarkerMode)) {
      state.distMarkerMode = 'off';
    }
    el.distMarkersSelect.value = state.distMarkerMode;
  }

  function renderDistanceMarkersForActiveTrack() {
    if (!state.distanceMarkerLayer) return;
    state.distanceMarkerLayer.clearLayers();

    if (!state.distMarkerMode || state.distMarkerMode === 'off') return;
    const track = getActiveTrack();
    if (!track || track.visible === false || track.waypoints.length < 2) return;

    const configMap = {
      '1mi': { stepMeters: 1609.344, unit: 'mi', stepVal: 1 },
      '5mi': { stepMeters: 8046.72, unit: 'mi', stepVal: 5 },
      '10mi': { stepMeters: 16093.44, unit: 'mi', stepVal: 10 },
      '1km': { stepMeters: 1000, unit: 'km', stepVal: 1 },
      '5km': { stepMeters: 5000, unit: 'km', stepVal: 5 },
      '10km': { stepMeters: 10000, unit: 'km', stepVal: 10 }
    };
    const cfg = configMap[state.distMarkerMode];
    if (!cfg) return;

    let cumDist = 0;
    let nextTarget = cfg.stepMeters;
    let nextLabelVal = cfg.stepVal;
    let markerCount = 0;
    const MAX_DIST_MARKERS = 120;

    for (let i = 1; i < track.waypoints.length; i++) {
      if (markerCount >= MAX_DIST_MARKERS) break;
      const p1 = track.waypoints[i - 1];
      const p2 = track.waypoints[i];
      const segLen = haversineDistanceMeters(p1.lat, p1.lng, p2.lat, p2.lng);
      if (segLen <= 0) continue;

      while (cumDist + segLen >= nextTarget && markerCount < MAX_DIST_MARKERS) {
        const frac = (nextTarget - cumDist) / segLen;
        const mLat = p1.lat + (p2.lat - p1.lat) * frac;
        const mLng = p1.lng + (p2.lng - p1.lng) * frac;

        const labelText = `${nextLabelVal} ${cfg.unit}`;
        const icon = L.divIcon({
          className: 'dist-marker-icon',
          html: `<span class="dist-marker-pill">${escapeHtml(labelText)}</span>`,
          iconSize: null
        });
        L.marker([mLat, mLng], {
          icon,
          interactive: false,
          zIndexOffset: 350
        }).addTo(state.distanceMarkerLayer);

        markerCount += 1;
        nextTarget += cfg.stepMeters;
        nextLabelVal += cfg.stepVal;
      }
      cumDist += segLen;
    }
  }

  function updateTripSummaryUI() {
    if (!el.tripSummaryBar || !el.tripSummaryTitle || !el.tripSummaryStats) return;
    const visibleTracks = state.tracks.filter((t) => t.visible !== false);

    if (visibleTracks.length < 2) {
      el.tripSummaryBar.classList.add('hidden');
      return;
    }

    let totalMeters = 0;
    let totalGain = 0;
    let totalLoss = 0;

    visibleTracks.forEach((t) => {
      const s = t.stats || computeTrackStats(t.waypoints);
      totalMeters += s.distanceMeters || 0;
      totalGain += s.elevGain || 0;
      totalLoss += s.elevLoss || 0;
    });

    const estTime = formatEstimatedRideTime(totalMeters, totalGain, state.ridingSpeedKmh);

    el.tripSummaryTitle.textContent = `Trip Totals (${visibleTracks.length} visible tracks)`;
    el.tripSummaryStats.innerHTML =
      `${formatDistance(totalMeters, 1)} &bull; +${formatElevation(totalGain)} / -${formatElevation(totalLoss)} &bull; ~${estTime}`;
    el.tripSummaryBar.classList.remove('hidden');
  }

  // ==================== UI & TELEMETRY UPDATER ====================
  function updateTrackStatsAndUI(trackId, redrawProfile = true) {
    const track = getTrackById(trackId);

    if (el.statDistanceUnit) el.statDistanceUnit.textContent = getDistanceUnit();
    if (el.statElevUnit) el.statElevUnit.textContent = getElevationUnit();

    if (track) {
      track.stats = computeTrackStats(track.waypoints);
      el.activeTrackName.textContent = track.name;
      el.activeTrackPts.textContent = `${track.waypoints.length} pts`;
      el.statDistance.textContent = formatDistanceValue(track.stats.distanceMeters, 2);
      el.statElevGain.textContent = `+${formatElevationValue(track.stats.elevGain)}`;
      el.statElevLoss.textContent = `-${formatElevationValue(track.stats.elevLoss)}`;
      el.statElevRange.innerHTML = track.stats.hasElev
        ? `Min: ${formatElevation(track.stats.minElev)}<br />Max: ${formatElevation(track.stats.maxElev)}`
        : 'Min: —<br />Max: —';

      if (el.climbTimeStrip && el.statEstTime && el.statClimbSummary) {
        if (track.waypoints.length >= 2) {
          el.climbTimeStrip.classList.remove('hidden');
          el.statEstTime.textContent = formatEstimatedRideTime(
            track.stats.distanceMeters,
            track.stats.elevGain,
            state.ridingSpeedKmh
          );
          const metrics = computeElevationProfileMetrics(track);
          const maxGradeStr = metrics.maxGradePct !== null ? `${metrics.maxGradePct.toFixed(1)}%` : '—';
          const climbStr = metrics.biggestClimb
            ? `${formatElevation(metrics.biggestClimb.gainMeters, { signed: true })} (${formatDistance(metrics.biggestClimb.distMeters, 1)} @ ${metrics.biggestClimb.avgGradePct.toFixed(1)}%)`
            : 'None';
          el.statClimbSummary.textContent = `Max grade: ${maxGradeStr} • Biggest climb: ${climbStr}`;
        } else {
          el.climbTimeStrip.classList.add('hidden');
        }
      }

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
        renderActiveTrackGradientLine();
        renderDistanceMarkersForActiveTrack();
      }
    } else {
      el.activeTrackName.textContent = 'No track selected';
      el.activeTrackPts.textContent = '0 pts';
      el.statDistance.textContent = '0.00';
      el.statElevGain.textContent = '+0';
      el.statElevLoss.textContent = '-0';
      el.statElevRange.innerHTML = 'Min: —<br />Max: —';
      if (el.climbTimeStrip) el.climbTimeStrip.classList.add('hidden');
      el.elevationStatus.textContent = 'Ready';
      el.btnSaveGpx.disabled = true;
      el.elevProfileContainer.classList.add('hidden');
      if (el.elevPanelProgress) el.elevPanelProgress.classList.add('hidden');
      if (el.elevPanelError) el.elevPanelError.classList.add('hidden');
      clearElevationHoverMarker();
      renderActiveTrackGradientLine();
      renderDistanceMarkersForActiveTrack();
    }

    renderSidebarTrackList();
    refreshGpxXmlView();
  }

  function updateBulkTrackTogglesUI() {
    if (!el.tracksBulkToggles) return;
    const total = state.tracks.length;
    el.tracksBulkToggles.classList.toggle('hidden', total === 0);
    if (total === 0) return;

    const visibleTracks = state.tracks.filter((t) => t.visible !== false);
    const visibleCount = visibleTracks.length;

    if (el.toggleAllTracks) {
      el.toggleAllTracks.checked = visibleCount === total;
      el.toggleAllTracks.indeterminate = visibleCount > 0 && visibleCount < total;
      if (el.toggleAllTracksLabel) {
        el.toggleAllTracksLabel.title =
          visibleCount === total ? 'Hide all tracks on the map' : 'Show all tracks on the map';
      }
    }

    if (el.toggleAllWaypoints) {
      const noTracksVisible = visibleCount === 0;
      const wpScope = noTracksVisible ? state.tracks : visibleTracks;
      const wpVisibleCount = wpScope.filter((t) => t.showWaypoints !== false).length;

      el.toggleAllWaypoints.disabled = noTracksVisible;
      el.toggleAllWaypoints.checked = wpVisibleCount === wpScope.length;
      el.toggleAllWaypoints.indeterminate = wpVisibleCount > 0 && wpVisibleCount < wpScope.length;

      if (el.toggleAllWaypointsLabel) {
        el.toggleAllWaypointsLabel.classList.toggle('disabled', noTracksVisible);
        el.toggleAllWaypointsLabel.title = noTracksVisible
          ? 'Show at least one track to toggle waypoints'
          : (wpVisibleCount === wpScope.length
            ? 'Hide waypoints on all tracks'
            : 'Show waypoints on all tracks');
      }
    }
  }

  function renderSidebarTrackList() {
    el.trackCount.textContent = String(state.tracks.length);
    if (el.btnCloseAllTracks) {
      el.btnCloseAllTracks.classList.toggle('hidden', state.tracks.length === 0);
    }
    updateBulkTrackTogglesUI();
    updateTripSummaryUI();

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
              <div class="track-item-sub">${formatDistance(stats.distanceMeters, 2)} &bull; +${formatElevation(stats.elevGain)} / -${formatElevation(stats.elevLoss)} &bull; ${track.waypoints.length} pts${(track.poiWaypoints && track.poiWaypoints.length > 0) ? ` &bull; ${track.poiWaypoints.length} wpt${track.poiWaypoints.length === 1 ? '' : 's'}` : ''}</div>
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
          renderActiveTrackGradientLine();
          renderDistanceMarkersForActiveTrack();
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
        clearElevationHoverMarker();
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
  function findClosestWaypointIndexByRatio(track, ratio) {
    if (!track || !track.waypoints || track.waypoints.length === 0) return 0;
    const { cumDistMeters, totalDistMeters } = computeElevationProfileMetrics(track);
    if (totalDistMeters <= 0) {
      return Math.max(0, Math.min(track.waypoints.length - 1, Math.round(ratio * (track.waypoints.length - 1))));
    }
    const targetDist = ratio * totalDistMeters;
    let bestIdx = 0;
    let bestDiff = Infinity;
    for (let i = 0; i < cumDistMeters.length; i++) {
      const diff = Math.abs(cumDistMeters[i] - targetDist);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  function drawElevationProfile(track) {
    if (!track || track.waypoints.length === 0) {
      el.elevProfileContainer.classList.add('hidden');
      if (el.elevPanelProgress) el.elevPanelProgress.classList.add('hidden');
      if (el.elevPanelError) el.elevPanelError.classList.add('hidden');
      if (el.elevHoverReadout) el.elevHoverReadout.textContent = '';
      clearElevationHoverMarker();
      return;
    }

    const hasProgressMsg = Boolean(track.elevState?.isFetching && track.elevState?.progressText);
    const hasErrorMsg = Boolean(track.elevState?.errorText);
    const validPts = track.waypoints.filter((w) => typeof w.ele === 'number' && !isNaN(w.ele));

    if (!hasProgressMsg && !hasErrorMsg && validPts.length < 2) {
      el.elevProfileContainer.classList.add('hidden');
      if (el.elevHoverReadout) el.elevHoverReadout.textContent = '';
      clearElevationHoverMarker();
      return;
    }

    el.elevProfileContainer.classList.remove('hidden');

    const { cumDistMeters, totalDistMeters, gradPct } = computeElevationProfileMetrics(track);
    const totalWps = track.waypoints.length;

    const getXForIndex = (idx) => {
      if (totalWps <= 1) return el.elevCanvas.width / 2;
      if (totalDistMeters > 0) {
        return (cumDistMeters[idx] / totalDistMeters) * el.elevCanvas.width;
      }
      return (idx / (totalWps - 1)) * el.elevCanvas.width;
    };

    const hasHoveredOnTrack = Boolean(
      state.hoveredElevIndex !== null &&
      track.waypoints[state.hoveredElevIndex]
    );
    const hasSelectedOnTrack = Boolean(
      state.selectedWaypoint &&
      state.selectedWaypoint.trackId === track.id &&
      track.waypoints[state.selectedWaypoint.index]
    );

    if (el.elevHoverReadout) {
      if (hasHoveredOnTrack) {
        const hIdx = state.hoveredElevIndex;
        const hWp = track.waypoints[hIdx];
        const distStr = formatDistance(cumDistMeters[hIdx] || 0, 1);
        const hElevStr = typeof hWp.ele === 'number' && !isNaN(hWp.ele) ? formatElevation(hWp.ele) : '—';
        const g = gradPct[hIdx];
        const gradeStr = g !== null ? ` • ${g >= 0 ? '+' : ''}${g.toFixed(1)}%` : '';
        el.elevHoverReadout.textContent = `${distStr} • ${hElevStr}${gradeStr}`;
      } else if (hasSelectedOnTrack) {
        const selIdx = state.selectedWaypoint.index;
        const selWp = track.waypoints[selIdx];
        const selName = selWp.name || formatWaypointName(selIdx + 1);
        const selElevStr =
          typeof selWp.ele === 'number' && !isNaN(selWp.ele) ? formatElevation(selWp.ele) : 'Fetching...';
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
      if (el.elevGradientLegend) el.elevGradientLegend.classList.add('hidden');
      return;
    }

    canvas.classList.remove('hidden');
    if (el.elevGradientLegend) el.elevGradientLegend.classList.remove('hidden');

    let minE = Math.min(...validPts.map((p) => p.ele));
    let maxE = Math.max(...validPts.map((p) => p.ele));
    if (maxE - minE < 10) {
      minE -= 5;
      maxE += 5;
    }

    const padTop = 8;
    const padBot = 8;
    const plotH = height - padTop - padBot;

    const plotPoints = [];
    track.waypoints.forEach((pt, idx) => {
      if (typeof pt.ele !== 'number' || isNaN(pt.ele)) return;
      const x = getXForIndex(idx);
      const y = padTop + plotH - ((pt.ele - minE) / (maxE - minE)) * plotH;
      plotPoints.push({ idx, x, y, ele: pt.ele });
    });

    // Draw gradient-colored area fill + stroke segments
    for (let i = 0; i < plotPoints.length - 1; i++) {
      const pA = plotPoints[i];
      const pB = plotPoints[i + 1];
      const distSpan = (cumDistMeters[pB.idx] || 0) - (cumDistMeters[pA.idx] || 0);
      let segPct = gradPct[pA.idx] ?? 0;
      if (distSpan >= 5) {
        segPct = ((pB.ele - pA.ele) / distSpan) * 100;
      }
      const segColor = getGradientColor(segPct);

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(pA.x, height);
      ctx.lineTo(pA.x, pA.y);
      ctx.lineTo(pB.x, pB.y);
      ctx.lineTo(pB.x, height);
      ctx.closePath();
      ctx.globalAlpha = 0.28;
      ctx.fillStyle = segColor;
      ctx.fill();
      ctx.restore();

      ctx.beginPath();
      ctx.moveTo(pA.x, pA.y);
      ctx.lineTo(pB.x, pB.y);
      ctx.strokeStyle = segColor;
      ctx.lineWidth = 2.2;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.stroke();
    }

    // Draw indicator for the currently selected waypoint on this track
    if (hasSelectedOnTrack) {
      const selIdx = state.selectedWaypoint.index;
      const selWp = track.waypoints[selIdx];
      const selX = Math.max(5, Math.min(width - 5, getXForIndex(selIdx)));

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

    // Draw live hover indicator synced with map tracking dot
    if (hasHoveredOnTrack) {
      const hIdx = state.hoveredElevIndex;
      const hWp = track.waypoints[hIdx];
      const hX = Math.max(4, Math.min(width - 4, getXForIndex(hIdx)));

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(hX, 0);
      ctx.lineTo(hX, height);
      ctx.strokeStyle = 'rgba(14, 165, 233, 0.9)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      if (typeof hWp.ele === 'number' && !isNaN(hWp.ele)) {
        const hY = padTop + plotH - ((hWp.ele - minE) / (maxE - minE)) * plotH;
        ctx.beginPath();
        ctx.arc(hX, hY, 4.5, 0, Math.PI * 2);
        ctx.fillStyle = '#0ea5e9';
        ctx.fill();
        ctx.lineWidth = 1.8;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  function updateElevationHoverMarker(track, idx) {
    if (!track || track.visible === false || !track.waypoints[idx]) {
      clearElevationHoverMarker();
      return;
    }

    const wp = track.waypoints[idx];
    const { cumDistMeters, gradPct } = computeElevationProfileMetrics(track);
    const distStr = formatDistance(cumDistMeters[idx] || 0, 1);
    const hasEle = typeof wp.ele === 'number' && !isNaN(wp.ele);
    const elevStr = hasEle ? formatElevation(wp.ele) : '—';
    const g = gradPct[idx];
    const gradeStr = g !== null ? ` • ${g >= 0 ? '+' : ''}${g.toFixed(1)}%` : '';
    const dotColor = g !== null ? getGradientColor(g) : '#0ea5e9';
    const calloutText = `${distStr} • ${elevStr}${gradeStr}`;

    const icon = L.divIcon({
      className: 'elev-hover-map-icon',
      html: `
        <div class="elev-hover-pin-wrap">
          <div class="elev-hover-pulse" style="border-color:${dotColor};"></div>
          <div class="elev-hover-dot" style="background:${dotColor};"></div>
          <div class="elev-hover-callout">${escapeHtml(calloutText)}</div>
        </div>
      `,
      iconSize: [0, 0],
      iconAnchor: [0, 0]
    });

    if (!state.elevHoverMarker) {
      state.elevHoverMarker = L.marker([wp.lat, wp.lng], {
        icon,
        interactive: false,
        zIndexOffset: 1000
      }).addTo(map);
    } else {
      state.elevHoverMarker.setLatLng([wp.lat, wp.lng]);
      state.elevHoverMarker.setIcon(icon);
      if (!map.hasLayer(state.elevHoverMarker)) {
        state.elevHoverMarker.addTo(map);
      }
    }
  }

  if (el.elevCanvas) {
    el.elevCanvas.addEventListener('mousemove', (e) => {
      const track = getActiveTrack();
      if (!track || track.waypoints.length === 0) return;

      const rect = el.elevCanvas.getBoundingClientRect();
      if (!rect.width) return;

      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const idx = findClosestWaypointIndexByRatio(track, ratio);
      const wp = track.waypoints[idx];
      if (!wp) return;

      if (state.hoveredElevIndex !== idx) {
        state.hoveredElevIndex = idx;
        drawElevationProfile(track);
      }

      updateElevationHoverMarker(track, idx);
    });

    const handleElevLeave = () => {
      if (state.hoveredElevIndex !== null || state.elevHoverMarker) {
        clearElevationHoverMarker();
        const track = getActiveTrack();
        if (track) drawElevationProfile(track);
      }
    };

    el.elevCanvas.addEventListener('mouseleave', handleElevLeave);
    if (el.elevProfileContainer) {
      el.elevProfileContainer.addEventListener('mouseleave', handleElevLeave);
    }

    el.elevCanvas.addEventListener('click', (e) => {
      const track = getActiveTrack();
      if (!track || track.waypoints.length === 0) return;

      const rect = el.elevCanvas.getBoundingClientRect();
      if (!rect.width) return;

      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const closestIndex = findClosestWaypointIndexByRatio(track, ratio);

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
      const res = await fetch(treeUrl, { headers, cache: 'no-store' });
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
      const res = await fetch(contentsUrl, { headers, cache: 'no-store' });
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
        headers: { Accept: 'application/vnd.github+json' },
        cache: 'no-store'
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
      const res = await fetch(encodedPath, { cache: 'no-store' });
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
    const rawRes = await fetch(fallbackUrl, { cache: 'no-store' });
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

  function buildShareUrlForLibraryItem(item) {
    return `${window.location.origin}${window.location.pathname}?load=${encodeURIComponent(item.name)}`;
  }

  async function copyLibraryShareLink(item, shareBtn) {
    const shareUrl = buildShareUrlForLibraryItem(item);
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(shareUrl);
      } else {
        const ta = document.createElement('textarea');
        ta.value = shareUrl;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      if (shareBtn) {
        const origHtml = shareBtn.dataset.origHtml || shareBtn.innerHTML;
        shareBtn.dataset.origHtml = origHtml;
        shareBtn.classList.add('copied');
        shareBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>`;
        setTimeout(() => {
          shareBtn.classList.remove('copied');
          shareBtn.innerHTML = origHtml;
        }, 1500);
      }
    } catch (err) {
      console.warn('Share link copy failed:', err);
    }
  }

  function findLibraryItemMatch(items, rawTarget) {
    const target = String(rawTarget || '').trim().toLowerCase();
    const targetNoExt = target.replace(/\.gpx$/i, '');
    if (!target) return null;

    for (const item of items) {
      const nameLow = (item.name || '').toLowerCase();
      const nameNoExt = nameLow.replace(/\.gpx$/i, '');
      const pathLow = (item.path || '').toLowerCase();
      if (nameLow === target || nameNoExt === targetNoExt || pathLow === target) {
        return item;
      }
      if (item.type === 'folder' && Array.isArray(item.files)) {
        for (const subFile of item.files) {
          const sNameLow = (subFile.name || '').toLowerCase();
          const sNoExt = sNameLow.replace(/\.gpx$/i, '');
          const sPathLow = (subFile.path || '').toLowerCase();
          if (sNameLow === target || sNoExt === targetNoExt || sPathLow === target) {
            return subFile;
          }
        }
      }
    }
    return null;
  }

  async function handleInitialShareQuery(items) {
    if (state.initialShareLoadHandled) return;
    state.initialShareLoadHandled = true;

    const params = new URLSearchParams(window.location.search || '');
    const rawParams = params.getAll('load');
    if (rawParams.length === 0) return;

    const targets = rawParams
      .flatMap((val) => val.split(','))
      .map((s) => s.trim())
      .filter(Boolean);
    if (targets.length === 0) return;

    for (const target of targets) {
      const match = findLibraryItemMatch(items, target);
      if (!match) continue;
      const btnEl = el.gpxLibraryList
        ? Array.from(el.gpxLibraryList.querySelectorAll('.gpx-library-link')).find(
          (b) => b.dataset.libPath === match.path
        ) || null
        : null;
      if (match.type === 'folder') {
        await loadLibraryFolder(match, btnEl);
      } else {
        await loadLibraryFile(match, btnEl);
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

    const chevronSvg = `
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"
        stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <polyline points="9 18 15 12 9 6"></polyline>
      </svg>`;
    const folderSvg = `
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
        stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
      </svg>`;
    const folderOpenSvg = `
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
        stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M2 6a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2v1"></path>
        <path d="M4 10h17.5a1.5 1.5 0 0 1 1.45 1.88l-1.54 6A2 2 0 0 1 19.47 19H4a2 2 0 0 1-2-2V6z"></path>
      </svg>`;
    const fileSvg = `
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
        stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
        <polyline points="14 2 14 8 20 8"></polyline>
      </svg>`;
    const linkSvg = `
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
        stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path>
        <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path>
      </svg>`;

    const createFileLibraryRow = (fileItem, { isChild = false } = {}) => {
      const fileRow = document.createElement('div');
      fileRow.className = 'gpx-library-row';

      const fileBtn = document.createElement('button');
      fileBtn.type = 'button';
      fileBtn.className = `gpx-library-link${isChild ? ' child-link' : ''}`;
      fileBtn.dataset.libPath = fileItem.path || '';
      fileBtn.title = `Load GPX file "${fileItem.name}"`;
      fileBtn.innerHTML = `
        <span class="gpx-library-icon file">${fileSvg}</span>
        <span class="gpx-library-label">${escapeHtml(fileItem.name)}</span>
        <span class="gpx-library-meta"></span>
      `;
      fileBtn.addEventListener('click', () => loadLibraryFile(fileItem, fileBtn));

      const fileShareBtn = document.createElement('button');
      fileShareBtn.type = 'button';
      fileShareBtn.className = `gpx-library-share-btn${isChild ? ' child-share-btn' : ''}`;
      fileShareBtn.title = `Copy direct share link for "${fileItem.name}"`;
      fileShareBtn.setAttribute('aria-label', `Copy direct share link for ${fileItem.name}`);
      fileShareBtn.innerHTML = linkSvg;
      fileShareBtn.addEventListener('click', () => copyLibraryShareLink(fileItem, fileShareBtn));

      fileRow.appendChild(fileBtn);
      fileRow.appendChild(fileShareBtn);
      return fileRow;
    };

    items.forEach((item) => {
      const isFolder = item.type === 'folder';
      if (!isFolder) {
        el.gpxLibraryList.appendChild(createFileLibraryRow(item, { isChild: false }));
        return;
      }

      const group = document.createElement('div');
      group.className = 'gpx-library-folder-group';

      const row = document.createElement('div');
      row.className = 'gpx-library-row';

      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'gpx-library-folder-toggle';
      toggleBtn.setAttribute('aria-expanded', 'false');
      toggleBtn.title = `Expand folder "${item.name}"`;
      toggleBtn.setAttribute('aria-label', `Expand folder ${item.name}`);
      toggleBtn.innerHTML = `
        <span class="gpx-library-chevron">${chevronSvg}</span>
        <span class="gpx-library-icon folder">${folderSvg}</span>
      `;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'gpx-library-link';
      btn.dataset.libPath = item.path || '';

      const metaText = Array.isArray(item.files)
        ? `${item.files.length} ${item.files.length === 1 ? 'file' : 'files'}`
        : '';

      btn.title = `Load all GPX tracks in folder "${item.name}"`;
      btn.innerHTML = `
        <span class="gpx-library-label">${escapeHtml(item.name)}</span>
        <span class="gpx-library-meta">${escapeHtml(metaText)}</span>
      `;
      btn.addEventListener('click', () => loadLibraryFolder(item, btn));

      const shareBtn = document.createElement('button');
      shareBtn.type = 'button';
      shareBtn.className = 'gpx-library-share-btn';
      shareBtn.title = `Copy direct share link for "${item.name}"`;
      shareBtn.setAttribute('aria-label', `Copy direct share link for ${item.name}`);
      shareBtn.innerHTML = linkSvg;
      shareBtn.addEventListener('click', () => copyLibraryShareLink(item, shareBtn));

      const childrenEl = document.createElement('div');
      childrenEl.className = 'gpx-library-children hidden';

      const populateFolderChildren = (files) => {
        childrenEl.innerHTML = '';
        if (!files || files.length === 0) {
          childrenEl.innerHTML = '<p class="empty-state-sm">No .gpx files in this folder.</p>';
          return;
        }
        files.forEach((subFile) => {
          childrenEl.appendChild(createFileLibraryRow(subFile, { isChild: true }));
        });
      };

      let childrenPopulated = false;
      if (Array.isArray(item.files)) {
        populateFolderChildren(item.files);
        childrenPopulated = true;
      }

      let isExpanded = false;
      let isResolvingChildren = false;
      toggleBtn.addEventListener('click', async () => {
        isExpanded = !isExpanded;
        toggleBtn.setAttribute('aria-expanded', String(isExpanded));
        toggleBtn.classList.toggle('expanded', isExpanded);
        toggleBtn.title = `${isExpanded ? 'Collapse' : 'Expand'} folder "${item.name}"`;
        toggleBtn.setAttribute('aria-label', `${isExpanded ? 'Collapse' : 'Expand'} folder ${item.name}`);

        const folderIconEl = toggleBtn.querySelector('.gpx-library-icon.folder');
        if (folderIconEl) {
          folderIconEl.innerHTML = isExpanded ? folderOpenSvg : folderSvg;
        }
        childrenEl.classList.toggle('hidden', !isExpanded);

        if (isExpanded && !childrenPopulated && !isResolvingChildren) {
          isResolvingChildren = true;
          childrenEl.innerHTML = '<p class="empty-state-sm">Loading folder contents...</p>';
          try {
            const files = await resolveFolderFiles(item);
            populateFolderChildren(files);
            childrenPopulated = true;
            const metaEl = btn.querySelector('.gpx-library-meta');
            if (metaEl && !btn.classList.contains('loading')) {
              metaEl.textContent = `${files.length} ${files.length === 1 ? 'file' : 'files'}`;
            }
          } catch (_err) {
            childrenEl.innerHTML = '<p class="gpx-library-error">Could not load folder contents.</p>';
          } finally {
            isResolvingChildren = false;
          }
        }
      });

      row.appendChild(toggleBtn);
      row.appendChild(btn);
      row.appendChild(shareBtn);
      group.appendChild(row);
      group.appendChild(childrenEl);
      el.gpxLibraryList.appendChild(group);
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
    await handleInitialShareQuery(items);
  }

  if (el.btnRefreshLibrary) {
    el.btnRefreshLibrary.addEventListener('click', () => {
      loadGpxLibrary();
    });
  }

  // Hydrate persisted unit & route-planning preferences
  try {
    const savedUnits = localStorage.getItem('gpx_builder_units');
    if (savedUnits === 'metric' || savedUnits === 'imperial') {
      state.unitSystem = savedUnits;
    }

    const savedSpeedKmh = parseFloat(localStorage.getItem('gpx_builder_speed_kmh'));
    if (!isNaN(savedSpeedKmh) && savedSpeedKmh >= 5 && savedSpeedKmh <= 60) {
      state.ridingSpeedKmh = savedSpeedKmh;
    } else {
      const legacyMph = parseFloat(localStorage.getItem('gpx_builder_speed_mph'));
      if (!isNaN(legacyMph) && legacyMph >= 3 && legacyMph <= 35) {
        state.ridingSpeedKmh = Math.round(legacyMph * 1.609344);
      }
    }

    const savedDistMode = localStorage.getItem('gpx_builder_dist_markers');
    if (savedDistMode && ['off', '1km', '5km', '10km', '1mi', '5mi', '10mi'].includes(savedDistMode)) {
      state.distMarkerMode = savedDistMode;
    }

    const savedNearbyRadiusIdx = parseInt(localStorage.getItem('gpx_builder_nearby_radius_idx'), 10);
    if (!isNaN(savedNearbyRadiusIdx) && savedNearbyRadiusIdx >= 0 && savedNearbyRadiusIdx <= 5) {
      state.nearbyPoiRadiusIdx = savedNearbyRadiusIdx;
    }
  } catch (_e) {
    // Ignore storage errors
  }

  function syncSpeedInputUI() {
    if (!el.ridingSpeedInput) return;
    if (isImperial()) {
      el.ridingSpeedInput.min = '3';
      el.ridingSpeedInput.max = '38';
      el.ridingSpeedInput.value = String(Math.max(3, Math.min(38, Math.round(state.ridingSpeedKmh / 1.609344))));
      el.ridingSpeedInput.ariaLabel = 'Average cycling speed in mph';
    } else {
      el.ridingSpeedInput.min = '5';
      el.ridingSpeedInput.max = '60';
      el.ridingSpeedInput.value = String(Math.max(5, Math.min(60, Math.round(state.ridingSpeedKmh))));
      el.ridingSpeedInput.ariaLabel = 'Average cycling speed in km/h';
    }
    if (el.ridingSpeedUnit) {
      el.ridingSpeedUnit.textContent = getSpeedUnit();
    }
  }

  function refreshInspectorUnits() {
    const updateElevEl = (targetEl, prefix = '') => {
      if (!targetEl || !targetEl.dataset.elevM) return;
      const m = parseFloat(targetEl.dataset.elevM);
      if (!isNaN(m)) {
        targetEl.textContent = `${prefix}${formatElevation(m)}`;
      }
    };
    const updateDistEl = (targetEl, prefix = '') => {
      if (!targetEl || !targetEl.dataset.distM) return;
      const m = parseFloat(targetEl.dataset.distM);
      if (!isNaN(m)) {
        targetEl.textContent = `${prefix}${formatDistance(m, 2)}`;
      }
    };

    updateElevEl(document.getElementById('insp-elev'));
    updateElevEl(document.getElementById('active-wp-popup-elev'), 'Elevation: ');
    updateElevEl(document.getElementById('active-poi-popup-elev'), 'Elevation: ');
    updateElevEl(document.getElementById('insp-popup-elev'), 'Elev: ');

    updateDistEl(document.getElementById('insp-from-start'));
    updateDistEl(document.getElementById('insp-from-end'));
    updateDistEl(document.getElementById('active-wp-popup-from-start'), 'From Start: ');
    updateDistEl(document.getElementById('active-wp-popup-from-end'), 'From End: ');

    syncNearbyControlsUI();

    if (Array.isArray(state.overpassPois) && state.overpassPois.length > 0) {
      renderOverpassPois(state.overpassPois);
    }
  }

  function setUnitSystem(nextUnit, { persist = true } = {}) {
    state.unitSystem = nextUnit === 'imperial' ? 'imperial' : 'metric';
    if (persist) {
      try {
        localStorage.setItem('gpx_builder_units', state.unitSystem);
      } catch (_e) {
        // Ignore
      }
    }

    if (el.unitToggle) {
      el.unitToggle.querySelectorAll('[data-unit]').forEach((btn) => {
        const isActive = btn.dataset.unit === state.unitSystem;
        btn.classList.toggle('active', isActive);
        btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
      });
    }

    updateMapScaleControl();
    syncSpeedInputUI();
    syncDistanceMarkerOptions();
    updateTrackStatsAndUI(state.activeTrackId, true);
    updateTripSummaryUI();
    refreshInspectorUnits();
  }

  if (el.unitToggle) {
    el.unitToggle.querySelectorAll('[data-unit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextUnit = btn.dataset.unit;
        if (nextUnit && nextUnit !== state.unitSystem) {
          setUnitSystem(nextUnit, { persist: true });
        }
      });
    });
  }

  if (el.ridingSpeedInput) {
    const onSpeedChange = () => {
      const val = parseFloat(el.ridingSpeedInput.value);
      if (isNaN(val)) return;
      const clampedKmh = isImperial()
        ? Math.max(3, Math.min(38, val)) * 1.609344
        : Math.max(5, Math.min(60, val));
      state.ridingSpeedKmh = clampedKmh;
      try {
        localStorage.setItem('gpx_builder_speed_kmh', String(Math.round(clampedKmh * 10) / 10));
      } catch (_e) {
        // Ignore
      }
      const active = getActiveTrack();
      if (active && el.statEstTime) {
        el.statEstTime.textContent = formatEstimatedRideTime(
          active.stats.distanceMeters,
          active.stats.elevGain,
          state.ridingSpeedKmh
        );
      }
      updateTripSummaryUI();
    };
    el.ridingSpeedInput.addEventListener('input', onSpeedChange);
    el.ridingSpeedInput.addEventListener('change', onSpeedChange);
  }

  if (el.toggleGradientLine) {
    el.toggleGradientLine.checked = state.showGradientLine;
    el.toggleGradientLine.addEventListener('change', () => {
      state.showGradientLine = Boolean(el.toggleGradientLine.checked);
      renderActiveTrackGradientLine();
    });
  }

  if (el.distMarkersSelect) {
    el.distMarkersSelect.addEventListener('change', () => {
      state.distMarkerMode = el.distMarkersSelect.value || 'off';
      try {
        localStorage.setItem('gpx_builder_dist_markers', state.distMarkerMode);
      } catch (_e) {
        // Ignore
      }
      renderDistanceMarkersForActiveTrack();
    });
  }

  if (el.btnFitAllTracks) {
    el.btnFitAllTracks.addEventListener('click', () => {
      const visibleTracks = state.tracks.filter((t) => t.visible !== false);
      fitMultipleTracksBounds(visibleTracks);
    });
  }

  if (el.btnCloseAllTracks) {
    el.btnCloseAllTracks.addEventListener('click', closeAllTracks);
  }

  if (el.toggleAllTracks) {
    el.toggleAllTracks.addEventListener('change', (ev) => {
      if (state.tracks.length === 0) return;
      const nextVisible = Boolean(ev.target.checked);
      state.tracks.forEach((t) => {
        t.visible = nextVisible;
      });
      if (!nextVisible) {
        clearElevationHoverMarker();
        if (state.selectedPoi) {
          clearPointInspector();
        }
        map.closePopup();
      }
      state.tracks.forEach((t) => renderTrackOnMap(t));
      renderActiveTrackGradientLine();
      renderDistanceMarkersForActiveTrack();
      renderSidebarTrackList();
    });
  }

  if (el.toggleAllWaypoints) {
    el.toggleAllWaypoints.addEventListener('change', (ev) => {
      if (state.tracks.length === 0) return;
      const nextShowWaypoints = Boolean(ev.target.checked);
      state.tracks.forEach((t) => {
        t.showWaypoints = nextShowWaypoints;
      });
      if (!nextShowWaypoints) {
        map.closePopup();
      }
      state.tracks.forEach((t) => renderTrackOnMap(t));
      renderSidebarTrackList();
    });
  }

  // ==================== NEARBY CYCLING POIs (OSM NOMINATIM) ====================
  const OVERPASS_ENDPOINTS = [
    'https://overpass-api.de/api/interpreter'
  ];
  let overpassRequestId = 0;

  const OVERPASS_CATEGORIES = {
    shop: {
      label: 'Supermarket / Shop',
      selectLabel: 'Shops (Supermarket / Convenience)',
      plural: 'supermarkets',
      fallbackLabel: 'Convenience Shop',
      fallbackPlural: 'convenience shops',
      color: '#f97316',
      wptType: 'Food',
      nominatimQuery: '[shop=supermarket]',
      fallbackNominatimQuery: '[shop=convenience]',
      overpassFilter: '["shop"="supermarket"]',
      svg: '<circle cx="9" cy="21" r="1"></circle><circle cx="20" cy="21" r="1"></circle><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"></path>'
    },
    bakery: {
      label: 'Bakery',
      selectLabel: 'Bakery',
      plural: 'bakeries',
      color: '#eab308',
      wptType: 'Food',
      nominatimQuery: '[shop=bakery]',
      overpassFilter: '["shop"="bakery"]',
      svg: '<path d="M4.6 13.11l5.79-3.21c1.89-1.05 4.79 1.78 3.71 3.71l-3.22 5.81C8.8 23.16.79 15.23 4.6 13.11Z"></path><path d="m10.5 9.5-1-2.29C9.2 6.48 8.8 6 8 6H4.5C2.79 6 2 6.5 2 8.5a7.71 7.71 0 0 0 2 4.83"></path><path d="M8 6c0-1.55.24-4-2-4-2 0-2.5 2.17-2.5 4"></path><path d="m14.5 13.5 2.29 1c.73.3 1.21.7 1.21 1.5v3.5c0 1.71-.5 2.5-2.5 2.5a7.71 7.71 0 0 1-4.83-2"></path><path d="M18 16c1.55 0 4-.24 4 2 0 2-2.17 2.5-4 2.5"></path>'
    },
    cafe: {
      label: 'Café',
      selectLabel: 'Cafés',
      plural: 'cafés',
      color: '#f59e0b',
      wptType: 'Food',
      nominatimQuery: '[amenity=cafe]',
      overpassFilter: '["amenity"="cafe"]',
      svg: '<path d="M18 8h1a4 4 0 0 1 0 8h-1"></path><path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z"></path>'
    },
    pub: {
      label: 'Pub',
      selectLabel: 'Pubs',
      plural: 'pubs',
      color: '#d97706',
      wptType: 'Food',
      nominatimQuery: '[amenity=pub]',
      overpassFilter: '["amenity"="pub"]',
      svg: '<path d="M17 11h1a3 3 0 0 1 0 6h-1"></path><path d="M9 12v6"></path><path d="M13 12v6"></path><path d="M14 7.5c-1 0-1.44.5-3 .5s-2-.5-3-.5-1.72.5-2.5.5a2.5 2.5 0 0 1 0-5c.78 0 1.57.5 2.5.5S9.44 3 11 3s2 .5 3 .5 1.72-.5 2.5-.5a2.5 2.5 0 0 1 0 5c-.78 0-1.5-.5-2.5-.5Z"></path><path d="M5 8v12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V8"></path>'
    },
    eat: {
      label: 'Restaurant / Fast Food',
      selectLabel: 'Eat (Restaurant / Fast Food)',
      plural: 'restaurants',
      fallbackLabel: 'Fast Food',
      fallbackPlural: 'fast food spots',
      color: '#ef4444',
      wptType: 'Food',
      nominatimQuery: '[amenity=restaurant]',
      fallbackNominatimQuery: '[amenity=fast_food]',
      overpassFilter: '["amenity"="restaurant"]',
      svg: '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"></path><path d="M7 2v20"></path><path d="M21 15V2v0a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"></path>'
    },
    water: {
      label: 'Drinking Water',
      selectLabel: 'Drinking Water',
      plural: 'water points',
      color: '#0ea5e9',
      wptType: 'Water',
      nominatimQuery: '[amenity=drinking_water]',
      overpassFilter: '["amenity"="drinking_water"]',
      svg: '<path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"></path>'
    },
    bike: {
      label: 'Bike Shop / Repair',
      selectLabel: 'Bike Shop / Repair',
      plural: 'bike shops',
      fallbackLabel: 'Bike Repair Station',
      fallbackPlural: 'bike repair stations',
      color: '#10b981',
      wptType: 'Bike',
      nominatimQuery: '[shop=bicycle]',
      fallbackNominatimQuery: '[amenity=bicycle_repair_station]',
      overpassFilter: '["shop"="bicycle"]',
      svg: '<circle cx="5.5" cy="17.5" r="3.5"></circle><circle cx="18.5" cy="17.5" r="3.5"></circle><path d="M15 6a1 1 0 1 0 0-2 1 1 0 0 0 0 2zm-3 11.5V14l-3-3 4-3 2 3h2"></path>'
    },
    camp: {
      label: 'Campsite',
      selectLabel: 'Camping',
      plural: 'campsites',
      color: '#8b5cf6',
      wptType: 'Lodging',
      nominatimQuery: '[tourism=camp_site]',
      overpassFilter: '["tourism"="camp_site"]',
      svg: '<path d="M3 20h18L12 4 3 20z"></path><path d="M12 13v7"></path>'
    }
  };

  function setNearbyControlsDisabled(disabled) {
    document.querySelectorAll('.nearby-cat-select, .nearby-radius-select').forEach((ctrl) => {
      ctrl.disabled = Boolean(disabled);
    });
  }

  function updateNearbyPoiStatus(message, isError = false) {
    document.querySelectorAll('.nearby-poi-status').forEach((statusEl) => {
      if (!message) {
        statusEl.textContent = '';
        statusEl.classList.add('hidden');
        statusEl.classList.remove('error');
      } else {
        statusEl.textContent = message;
        statusEl.classList.remove('hidden');
        statusEl.classList.toggle('error', isError);
      }
    });
  }

  function syncNearbyControlsUI() {
    const presets = getNearbyRadiusPresets();
    const clampedIdx = Math.max(0, Math.min(presets.length - 1, parseInt(state.nearbyPoiRadiusIdx, 10) || 0));
    state.nearbyPoiRadiusIdx = clampedIdx;
    if (state.nearbyPoiCategory && !OVERPASS_CATEGORIES[state.nearbyPoiCategory]) {
      state.nearbyPoiCategory = '';
    }

    document.querySelectorAll('.nearby-cat-select').forEach((sel) => {
      sel.value = state.nearbyPoiCategory || '';
    });

    document.querySelectorAll('.nearby-radius-select').forEach((sel) => {
      sel.innerHTML = presets
        .map((p, idx) => `<option value="${idx}">${escapeHtml(p.optionLabel)}</option>`)
        .join('');
      sel.value = String(clampedIdx);
    });
  }

  function clearOverpassPois() {
    overpassRequestId += 1;
    if (state.overpassPoiLayer) {
      state.overpassPoiLayer.clearLayers();
    }
    state.overpassPois = [];
    state.nearbyPoiCategory = '';
    if (el.btnClearOverpass) {
      el.btnClearOverpass.classList.add('hidden');
    }
    syncNearbyControlsUI();
    setNearbyControlsDisabled(false);
    updateNearbyPoiStatus('', false);
  }

  function buildNearbyPoiSectionHtml() {
    if (state.nearbyPoiCategory && !OVERPASS_CATEGORIES[state.nearbyPoiCategory]) {
      state.nearbyPoiCategory = '';
    }
    const catOptionsHtml =
      `<option value=""${!state.nearbyPoiCategory ? ' selected' : ''}>Select place type…</option>` +
      Object.entries(OVERPASS_CATEGORIES)
        .map(
          ([key, cat]) =>
            `<option value="${key}"${key === state.nearbyPoiCategory ? ' selected' : ''}>${escapeHtml(cat.selectLabel)}</option>`
        )
        .join('');

    const presets = getNearbyRadiusPresets();
    const clampedIdx = Math.max(0, Math.min(presets.length - 1, parseInt(state.nearbyPoiRadiusIdx, 10) || 0));
    const radiusOptionsHtml = presets
      .map(
        (p, idx) =>
          `<option value="${idx}"${idx === clampedIdx ? ' selected' : ''}>${escapeHtml(p.optionLabel)}</option>`
      )
      .join('');

    return `
      <div class="nearby-poi-section">
        <div class="nearby-poi-header-row">
          <span class="nearby-poi-label">Find nearby (OSM):</span>
          <label class="nearby-radius-wrap">
            <span>Radius:</span>
            <select class="compact-select nearby-radius-select" aria-label="Search radius">
              ${radiusOptionsHtml}
            </select>
          </label>
        </div>
        <select class="compact-select nearby-cat-select" aria-label="Nearby POI category">
          ${catOptionsHtml}
        </select>
        <div class="nearby-poi-status hidden" role="status" aria-live="polite"></div>
      </div>
    `;
  }

  function wireNearbyPoiButtons(containerEl, lat, lng) {
    if (!containerEl) return;
    const catSelect = containerEl.querySelector('.nearby-cat-select');
    const radiusSelect = containerEl.querySelector('.nearby-radius-select');

    if (catSelect) {
      catSelect.addEventListener('click', (e) => e.stopPropagation());
      catSelect.addEventListener('change', (e) => {
        e.stopPropagation();
        const nextCat = catSelect.value || '';
        state.nearbyPoiCategory = OVERPASS_CATEGORIES[nextCat] ? nextCat : '';
        syncNearbyControlsUI();
        if (state.nearbyPoiCategory) {
          searchNearbyOverpassPois(lat, lng, state.nearbyPoiCategory);
        }
      });
    }

    if (radiusSelect) {
      radiusSelect.addEventListener('click', (e) => e.stopPropagation());
      radiusSelect.addEventListener('change', (e) => {
        e.stopPropagation();
        const nextIdx = parseInt(radiusSelect.value, 10);
        if (!isNaN(nextIdx) && nextIdx >= 0 && nextIdx <= 5) {
          state.nearbyPoiRadiusIdx = nextIdx;
          try {
            localStorage.setItem('gpx_builder_nearby_radius_idx', String(nextIdx));
          } catch (_err) {
            // Ignore
          }
          syncNearbyControlsUI();
          if (state.nearbyPoiCategory && OVERPASS_CATEGORIES[state.nearbyPoiCategory]) {
            searchNearbyOverpassPois(lat, lng, state.nearbyPoiCategory);
          }
        }
      });
    }
  }

  function buildNearbyViewbox(lat, lng, radiusMeters) {
    const latDelta = radiusMeters / 111320;
    const lngDelta = radiusMeters / (111320 * Math.max(0.15, Math.cos((lat * Math.PI) / 180)));
    const west = (lng - lngDelta).toFixed(5);
    const north = (lat + latDelta).toFixed(5);
    const east = (lng + lngDelta).toFixed(5);
    const south = (lat - latDelta).toFixed(5);
    return `${west},${north},${east},${south}`;
  }

  async function fetchNominatimNearbyPois(lat, lng, tagQuery, radiusMeters, timeoutMs = 10000) {
    const viewbox = buildNearbyViewbox(lat, lng, radiusMeters);
    const url =
      `https://nominatim.openstreetmap.org/search?format=jsonv2` +
      `&q=${encodeURIComponent(tagQuery)}` +
      `&viewbox=${encodeURIComponent(viewbox)}` +
      `&bounded=1&limit=40&extratags=1`;

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timerId = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const res = await fetch(url, {
        headers: { 'Accept-Language': 'en' },
        signal: controller ? controller.signal : undefined
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = await res.json();
      return Array.isArray(data) ? data : [];
    } finally {
      if (timerId !== null) clearTimeout(timerId);
    }
  }

  async function fetchOverpassData(qlQuery, timeoutMs = 8000) {
    let lastError = null;
    for (const endpoint of OVERPASS_ENDPOINTS) {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timerId = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8'
          },
          body: `data=${encodeURIComponent(qlQuery)}`,
          signal: controller ? controller.signal : undefined
        });
        if (!res.ok) {
          lastError = new Error(`HTTP ${res.status}`);
          continue;
        }
        return await res.json();
      } catch (err) {
        lastError = err;
      } finally {
        if (timerId !== null) clearTimeout(timerId);
      }
    }
    throw lastError || new Error('Overpass API request failed.');
  }

  function addOverpassPoiAsGpxWaypoint(poi, btnEl) {
    pushUndoState('add Overpass POI waypoint');

    let targetTrack = getActiveTrack();
    if (!targetTrack) {
      targetTrack = createTrackObject('Waypoints', [], []);
      state.tracks.push(targetTrack);
    }
    if (!Array.isArray(targetTrack.poiWaypoints)) {
      targetTrack.poiWaypoints = [];
    }
    targetTrack.visible = true;

    const descParts = [poi.categoryLabel];
    if (poi.tags?.opening_hours) descParts.push(`Hours: ${poi.tags.opening_hours}`);
    if (poi.tags?.website) descParts.push(poi.tags.website);

    targetTrack.poiWaypoints.push({
      lat: poi.lat,
      lng: poi.lng,
      ele: null,
      time: '',
      name: poi.name,
      cmt: '',
      desc: descParts.join(' • '),
      sym: poi.wptType,
      type: poi.wptType,
      extraXml: ''
    });

    state.activeTrackId = targetTrack.id;
    renderTrackOnMap(targetTrack);
    updateTrackStatsAndUI(targetTrack.id, false);

    if (btnEl) {
      btnEl.disabled = true;
      btnEl.textContent = `✓ Added to ${targetTrack.name}`;
    }
  }

  function renderOverpassPois(pois) {
    if (!state.overpassPoiLayer) return;
    state.overpassPoiLayer.clearLayers();
    state.overpassPois = pois;

    if (el.btnClearOverpass) {
      el.btnClearOverpass.classList.toggle('hidden', pois.length === 0);
    }

    pois.forEach((poi) => {
      const cat = OVERPASS_CATEGORIES[poi.catKey] || OVERPASS_CATEGORIES.cafe;
      const icon = L.divIcon({
        className: 'overpass-poi-marker',
        html: `<div class="overpass-poi-badge" style="background:${cat.color};"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${cat.svg}</svg></div>`,
        iconSize: [24, 24],
        iconAnchor: [12, 12],
        popupAnchor: [0, -12]
      });

      const marker = L.marker([poi.lat, poi.lng], {
        icon,
        zIndexOffset: 420,
        title: poi.name
      }).addTo(state.overpassPoiLayer);

      marker.bindTooltip(escapeHtml(poi.name), {
        direction: 'top',
        offset: [0, -12]
      });

      marker.on('click', (e) => {
        L.DomEvent.stopPropagation(e);
        suppressMapClickThisTick();

        const formattedCoords = formatLatLon5(poi.lat, poi.lng);
        const distText =
          typeof poi.distMeters === 'number' && !isNaN(poi.distMeters)
            ? `${formatShortDistance(poi.distMeters)} away`
            : '';
        const tagLines = [];
        if (poi.address) tagLines.push(escapeHtml(poi.address));
        if (poi.tags?.opening_hours) tagLines.push(`Hours: ${escapeHtml(poi.tags.opening_hours)}`);
        if (poi.tags?.cuisine) tagLines.push(`Cuisine: ${escapeHtml(poi.tags.cuisine)}`);
        if (poi.tags?.phone) tagLines.push(`Tel: ${escapeHtml(poi.tags.phone)}`);
        if (poi.tags?.website) {
          const safeUrl = /^https?:\/\//i.test(poi.tags.website) ? poi.tags.website : `https://${poi.tags.website}`;
          tagLines.push(`<a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" style="color:var(--accent);">Website &#8599;</a>`);
        }

        const popupEl = document.createElement('div');
        popupEl.innerHTML = `
          <div class="popup-title">
            <span>${escapeHtml(poi.name)}</span>
          </div>
          <div class="popup-coords">
            <div class="coords-row">
              <span>${formattedCoords}</span>
              <button type="button" class="copy-coords-btn" data-lat="${poi.lat}" data-lng="${poi.lng}" title="Copy coordinates">Copy</button>
            </div>
          </div>
          <div class="popup-detail">
            <div><strong style="color:${cat.color};">${escapeHtml(poi.categoryLabel)}</strong>${distText ? ` &bull; ${escapeHtml(distText)}` : ''}</div>
            ${tagLines.map((line) => `<div>${line}</div>`).join('')}
          </div>
          <div class="popup-actions">
            <button type="button" class="popup-btn primary" id="popup-overpass-add-wpt">+ Add as GPX Waypoint</button>
            ${buildExternalMapLinksHtml(poi.lat, poi.lng)}
          </div>
        `;

        const addBtn = popupEl.querySelector('#popup-overpass-add-wpt');
        if (addBtn) {
          addBtn.addEventListener('click', () => addOverpassPoiAsGpxWaypoint(poi, addBtn));
        }

        L.popup({ closeButton: true, offset: [0, -10], autoPan: true })
          .setLatLng([poi.lat, poi.lng])
          .setContent(popupEl)
          .openOn(map);
      });
    });
  }

  function mapNominatimPoiItems(items, lat, lng, catKey, cat, radiusMeters, displayLabel = cat.label) {
    const seen = new Set();
    const pois = [];

    items.forEach((item) => {
      const pLat = parseFloat(item.lat);
      const pLng = parseFloat(item.lon);
      if (isNaN(pLat) || isNaN(pLng)) return;

      const distMeters = haversineDistanceMeters(lat, lng, pLat, pLng);
      if (distMeters > radiusMeters) return;

      const rawName = (item.name || '').trim();
      const parts = (item.display_name || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const name = rawName || (parts[0] ? `${displayLabel} (${parts[0]})` : displayLabel);

      const dedupKey = `${pLat.toFixed(4)},${pLng.toFixed(4)}:${name.toLowerCase()}`;
      if (seen.has(dedupKey)) return;
      seen.add(dedupKey);

      const addressParts = rawName && parts[0]?.toLowerCase() === rawName.toLowerCase() ? parts.slice(1, 4) : parts.slice(0, 3);
      pois.push({
        lat: pLat,
        lng: pLng,
        catKey,
        categoryLabel: displayLabel,
        wptType: cat.wptType,
        name,
        address: addressParts.join(', '),
        tags: item.extratags || {},
        distMeters
      });
    });

    pois.sort((a, b) => a.distMeters - b.distMeters);
    return pois;
  }

  async function searchNearbyOverpassPois(lat, lng, catKey) {
    const cat = OVERPASS_CATEGORIES[catKey];
    if (!cat) return;

    const reqId = ++overpassRequestId;
    const radiusMeters = getNearbySearchRadiusMeters();
    const radiusLabel = getNearbySearchRadiusLabel();
    setNearbyControlsDisabled(true);
    updateNearbyPoiStatus(`Searching ${cat.plural} within ${radiusLabel}...`, false);

    let pois = null;
    let usedFallback = false;

    try {
      let items = await fetchNominatimNearbyPois(lat, lng, cat.nominatimQuery, radiusMeters);
      if (reqId !== overpassRequestId) return;

      if (items.length === 0 && cat.fallbackNominatimQuery) {
        usedFallback = true;
        items = await fetchNominatimNearbyPois(lat, lng, cat.fallbackNominatimQuery, radiusMeters);
        if (reqId !== overpassRequestId) return;
      }

      const displayLabel = usedFallback && cat.fallbackLabel ? cat.fallbackLabel : cat.label;
      pois = mapNominatimPoiItems(items, lat, lng, catKey, cat, radiusMeters, displayLabel);
    } catch (nomErr) {
      if (reqId !== overpassRequestId) return;
      console.warn('Nominatim POI search failed, trying Overpass fallback:', nomErr);

      try {
        const aroundClause = `(around:${radiusMeters},${lat.toFixed(5)},${lng.toFixed(5)})`;
        const qlQuery = `[out:json][timeout:8];(\n  node${cat.overpassFilter}${aroundClause};\n);\nout 40;`;
        const data = await fetchOverpassData(qlQuery, 8000);
        if (reqId !== overpassRequestId) return;

        const elements = Array.isArray(data && data.elements) ? data.elements : [];
        const seen = new Set();
        pois = [];
        elements.forEach((item) => {
          const pLat = typeof item.lat === 'number' ? item.lat : null;
          const pLng = typeof item.lon === 'number' ? item.lon : null;
          if (pLat === null || pLng === null || isNaN(pLat) || isNaN(pLng)) return;

          const tags = item.tags || {};
          const name = (tags.name || '').trim() || cat.label;
          const dedupKey = `${pLat.toFixed(4)},${pLng.toFixed(4)}:${name.toLowerCase()}`;
          if (seen.has(dedupKey)) return;
          seen.add(dedupKey);

          pois.push({
            lat: pLat,
            lng: pLng,
            catKey,
            categoryLabel: cat.label,
            wptType: cat.wptType,
            name,
            address: '',
            tags,
            distMeters: haversineDistanceMeters(lat, lng, pLat, pLng)
          });
        });
        pois.sort((a, b) => a.distMeters - b.distMeters);
      } catch (ovErr) {
        if (reqId !== overpassRequestId) return;
        console.warn('Overpass fallback failed:', ovErr);
      }
    }

    if (reqId !== overpassRequestId) return;

    try {
      if (pois === null) {
        updateNearbyPoiStatus('Could not reach OpenStreetMap search API. Please try again.', true);
        return;
      }

      renderOverpassPois(pois);
      const pluralLabel = usedFallback && cat.fallbackPlural ? cat.fallbackPlural : cat.plural;
      updateNearbyPoiStatus(
        pois.length === 0
          ? `No ${pluralLabel} found within ${radiusLabel}.`
          : `Found ${pois.length} ${pluralLabel} within ${radiusLabel} — click any pin.`,
        false
      );

      if (pois.length > 0) {
        const bounds = map.getBounds();
        const anyInView = pois.some((p) => bounds.contains([p.lat, p.lng]));
        if (!anyInView) {
          const poiBounds = L.latLngBounds([[lat, lng], ...pois.map((p) => [p.lat, p.lng])]);
          map.fitBounds(poiBounds.pad(0.18), { maxZoom: 14 });
        }
      }
    } finally {
      if (reqId === overpassRequestId) {
        setNearbyControlsDisabled(false);
      }
    }
  }

  if (el.btnClearOverpass) {
    el.btnClearOverpass.addEventListener('click', clearOverpassPois);
  }

  setUnitSystem(state.unitSystem, { persist: false });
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
    el.saveSummaryDist.textContent = formatDistance(stats.distanceMeters, 2);
    el.saveSummaryElev.textContent = `+${formatElevation(stats.elevGain)} / -${formatElevation(stats.elevLoss)}`;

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
