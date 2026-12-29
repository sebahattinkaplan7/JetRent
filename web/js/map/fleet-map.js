/* global L:readonly */
(() => {
  const MAP_MIN_ZOOM = 3;
  const MAP_MAX_ZOOM = 20;
  const MAP_DETAIL_ZOOM = 14;
  const MAP_TILE_SIZE = 256;
  const MAP_PREVIEW_LEVELS = 3;
  // Use the same basemap and cache revision as lib/LocationMap.tsx.
  const MAP_TILE_REVISION = 17;
  const MAP_DETAIL_EDGE_BUFFER = 128;
  // Keep language and cache revision consistent across zoom levels.
  const mapTileQuery = (language) => `lang=${language}&rev=${MAP_TILE_REVISION}&detail=places`;
  // Build the Leaflet tile template for the selected API and language.
  const memberBasemapUrl = (activeApi, language) => `${activeApi}/api/map-tiles/clear-coast-v1/{z}/{x}/{y}.png?${mapTileQuery(language)}`;
  // Keep preview tiles behind the map while detailed tiles load during zooming.
  function createMemberBasemap(getApi, getLanguage, previewLevels = 0) {
    // Refresh the browser tile cache when the UTC date changes.
    const daySuffix = () => '&day='+new Date().toISOString().slice(0, 10);
    const MemberBasemap = L.TileLayer.extend({
      // Keep a coarse grid across several display zooms so it can fill the
      // viewport while the detail grid loads or a pinch expands the view.
      _clampZoom(zoom) {
        const clamped = L.TileLayer.prototype._clampZoom.call(this, zoom);
        return previewLevels ? Math.max(MAP_MIN_ZOOM, Math.floor(clamped / previewLevels) * previewLevels) : clamped;
      },
      // Request a margin beyond the viewport to cover small pans.
      _getTiledPixelBounds(center) {
        const bounds = L.TileLayer.prototype._getTiledPixelBounds.call(this, center);
        const padding = previewLevels ? this.getTileSize().divideBy(2) : L.point(MAP_DETAIL_EDGE_BUFFER, MAP_DETAIL_EDGE_BUFFER);
        return L.bounds(bounds.min.subtract(padding), bounds.max.add(padding));
      },
      // Retain preview coverage while Leaflet replaces the current tile grid.
      _pruneTiles() {
        if (previewLevels && this.isLoading()) return;
        L.TileLayer.prototype._pruneTiles.call(this);
      },
      // Reuse a prefetched tile or retry the same location and language once.
      createTile(coords, done) {
        const source = this.getTileUrl(coords) + daySuffix();
        const warmed = warmTiles.get(source);
        if (warmed) warmTiles.delete(source);
        const tile = warmed || document.createElement('img');
        const fallbackUrl = source + '&retry=1';
        let usedFallback = false;
        tile.alt = '';
        tile.decoding = 'async';
        tile.fetchPriority = previewLevels ? 'high' : 'auto';
        tile.setAttribute('role', 'presentation');
        // Continue after the browser finishes loading the resource.
        tile.onload = () => done(null, tile);
        // Handle a failed image request without repeating retries indefinitely.
        tile.onerror = (error) => {
          if (usedFallback) {
            done(error, tile);
            return;
          }
          usedFallback = true;
          tile.src = fallbackUrl;
        };
        if (!warmed || (tile.complete && !tile.naturalWidth)) tile.src = source;
        else if (tile.complete) requestAnimationFrame(() => done(null, tile));
        return tile;
      },
    });
    const layer = new MemberBasemap(memberBasemapUrl(getApi(), getLanguage()), {
      minZoom: MAP_MIN_ZOOM,
      maxZoom: MAP_MAX_ZOOM,
      tileSize: MAP_TILE_SIZE * 2 ** previewLevels,
      zoomOffset: -previewLevels,
      zIndex: previewLevels ? 0 : 1,
      className: previewLevels ? 'member-map-preview' : 'member-map-detail',
      keepBuffer: previewLevels ? 1 : 3,
      updateWhenIdle: false,
      updateInterval: previewLevels ? 100 : 140,
      updateWhenZooming: Boolean(previewLevels),
    });
    // At a preview-grid boundary Leaflet needs the next coarser grid immediately.
    // Keep only the up-to-four images covering that viewport; never fetch a whole region.
    let pendingPreview = 0;
    const warmTiles = new Map();
    // Preload only the tiles that can cover the next wider view.
    function warmZoomOut() {
      const map = layer._map;
      if (!map || !map.getContainer().clientWidth || navigator.connection?.saveData) return;
      const nextGrid = layer._tileZoom - previewLevels;
      if (nextGrid < MAP_MIN_ZOOM) return;
      const sourceZoom = nextGrid - previewLevels;
      const count = 2 ** sourceZoom;
      const center = map.project(map.getCenter(), sourceZoom).divideBy(MAP_TILE_SIZE);
      const radius = map.getSize().divideBy(2 * layer.getTileSize().x);
      const wanted = new Set();
      for (let y = Math.floor(center.y - radius.y); y <= Math.floor(center.y + radius.y); y++) {
        if (y < 0 || y >= count) continue;
        for (let x = Math.floor(center.x - radius.x); x <= Math.floor(center.x + radius.x); x++) {
          const coords = { z:sourceZoom, x:(x % count + count) % count, y };
          wanted.add(L.Util.template(layer._url, coords) + daySuffix());
        }
      }
      for (const key of warmTiles.keys()) if (!wanted.has(key)) warmTiles.delete(key);
      for (const key of wanted) {
        if (warmTiles.has(key)) continue;
        const image = new Image();
        image.fetchPriority = 'high';
        image.decoding = 'async';
        image.src = key;
        warmTiles.set(key, image);
      }
    }
    // Group rapid map movements into a single preview refresh.
    function queuePreview() {
      clearTimeout(pendingPreview);
      pendingPreview = setTimeout(warmZoomOut, 80);
    }
    if (previewLevels) {
      layer.on('add', () => {
        layer._map.on('moveend', queuePreview);
        warmZoomOut();
      });
      layer.on('remove', () => {
        clearTimeout(pendingPreview);
        layer._map.off('moveend', queuePreview);
        warmTiles.clear();
      });
    }
    return layer;
  }
  // Read and validate latitude and longitude before placing a marker.
  const mapCoordinates = (car) => {
    const rawLatitude = car.latitude ?? car.lat ?? car.enlem, rawLongitude = car.longitude ?? car.lng ?? car.lon ?? car.boylam;
    if (rawLatitude == null || rawLongitude == null || String(rawLatitude).trim() === '' || String(rawLongitude).trim() === '') return null;
    const latitude = Number(rawLatitude), longitude = Number(rawLongitude);
    return Number.isFinite(latitude) && Number.isFinite(longitude) && latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180 ? [latitude, longitude] : null;
  };
  // Choose the marker appearance from the vehicle's availability.
  function vehicleMapIcon(status) {
    return L.divIcon({
      className: `vehicle-map-marker ${status}`,
      html: '<span class="vehicle-map-marker-inner"><span class="vehicle-map-marker-car" aria-hidden="true"></span></span>',
      iconSize: [54, 54],
      iconAnchor: [27, 27],
      popupAnchor: [0, -27],
    });
  }
  const mapOptions = { scrollWheelZoom: true, bounceAtZoomLimits: false, attributionControl: false,
    minZoom: MAP_MIN_ZOOM, maxZoom: MAP_MAX_ZOOM, zoomAnimation: true, fadeAnimation: false };
  window.JetRentFleetMap = { mapOptions, MAP_DETAIL_ZOOM, MAP_PREVIEW_LEVELS, memberBasemapUrl, createMemberBasemap, mapCoordinates, vehicleMapIcon };
})();
