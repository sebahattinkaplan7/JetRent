const { Buffer } = require('node:buffer');
const { VectorTile } = require('@mapbox/vector-tile');
const Pbf = require('pbf').default;
const sharp = require('sharp');

const VECTOR_STYLE = 'clear-coast-v1';
const TILE_SIZE = 256;
const MAX_SOURCE_ZOOM = 14;
const MAX_VECTOR_ZOOM = 20;
const SOURCE_CACHE_AGE = 60 * 60 * 1000;
const RENDER_CACHE_AGE = SOURCE_CACHE_AGE / 2;
const OPENFREEMAP_ORIGIN = 'https://tiles.openfreemap.org';
const SOURCE_FALLBACK = OPENFREEMAP_ORIGIN + '/planet/latest/{z}/{x}/{y}.pbf';
const sourceMetadata = new Map();
const sourceCache = new Map();
const renderCache = new Map();

// Locally reported absent alley between Şht. Ali Avcı Sokak and Şht. Celal Bekiroğlu Sokak, Girne.
const OMITTED_GIRNE_ALLEY_ID = 7408573942; // OpenStreetMap way 740857394
const GIRNE_ALLEY_BOUNDS = { west: 33.30829, east: 33.31006, south: 35.33471, north: 35.33530 };
const lastGoodCorrectionTiles = new Map();

// Street names listed by the Girne YSK, on public OpenStreetMap way geometry.
// https://ysk.gov.ct.tr/wp-content/uploads/2025/03/Aski_Bildirisi.pdf#page=116
const supplementalStreetNames = [
    // https://www.openstreetmap.org/way/12324424
    { name: "Şht. Temel Şimşir Sokak", coordinates: [
        [33.3098105, 35.3319241], [33.3099074, 35.3316186], [33.309979, 35.3313893], [33.3099888, 35.3311859],
        [33.3099589, 35.331021], [33.3099345, 35.3309132], [33.3098877, 35.3307656], [33.3097682, 35.3305555],
        [33.3095789, 35.330296], [33.3094036, 35.330035], [33.3092668, 35.329888], [33.3090426, 35.3296125],
        [33.3088885, 35.3294184], [33.3087112, 35.3291691], [33.3086044, 35.3289677], [33.3085141, 35.3289216],
    ] },
    // https://www.openstreetmap.org/way/510628266
    { name: "Şht. İsmet Dülgeroğlu Sokak", coordinates: [
        [33.3111625, 35.3316177], [33.3111017, 35.331374], [33.3109997, 35.3311729], [33.3108293, 35.3309179],
        [33.3103869, 35.3303199], [33.3103028, 35.3302185], [33.3099802, 35.3297508], [33.3097558, 35.3294418],
        [33.3092574, 35.3287712], [33.3091898, 35.3287464], [33.3091106, 35.3287268], [33.3091, 35.3286762],
        [33.3090677, 35.32853],
    ] },
    // https://www.openstreetmap.org/way/31620346
    { name: "Şht. İsmet Yılmaz Sokak", coordinates: [
        [33.309979, 35.3313893], [33.3111625, 35.3316177], [33.3119601, 35.3317942],
    ] },
    // https://www.openstreetmap.org/way/31620348
    { name: "Şht. Ertan Avni Sokak", coordinates: [
        [33.3103028, 35.3302185], [33.3109053, 35.3298961],
    ] },
    // The OpenStreetMap street_labels layer supplies these segments absent from OpenFreeMap.
    // https://vector.openstreetmap.org/shortbread_v1/tilejson.json
    { name: 'Süngü Sokağı', coordinates: [[28.981837, 41.0296434], [28.9819336, 41.0295948]] },
    { name: 'Umut Sokağı', kind: 'tertiary', coordinates: [[32.8675747, 39.9265884], [32.8677356, 39.9266872]] },
    { name: 'Boncuk Sokağı', coordinates: [[32.8663087, 39.9265884], [32.8661102, 39.9267818]] },
    { name: 'Seydelstraße', coordinates: [[13.4033203, 52.5099951], [13.4038675, 52.5095348]] },
];

// Identify fallback tiles that need the corrected road geometry.
function needsCorrectedRoadTile(z, x, y) {
    if (z < 14) return false;
    const count = 2 ** z;
    // Convert longitude to the horizontal tile coordinate at this zoom.
    const tileX = longitude => Math.floor((longitude + 180) / 360 * count);
    // Project latitude to the vertical tile coordinate at this zoom.
    const tileY = latitude => Math.floor((1 - Math.asinh(Math.tan(latitude * Math.PI / 180)) / Math.PI) / 2 * count);
    const { west, east, south, north } = GIRNE_ALLEY_BOUNDS;
    return x >= tileX(west) && x <= tileX(east) && y >= tileY(north) && y <= tileY(south);
}

const colors = {
    land: '#e7f1f6',
    water: '#377fac',
    river: '#568fb4',
    urban: '#afbec9',
    urbanDetail: '#d8e4e9',
    greenery: '#d8e8e6',
    woodland: '#c4dccd',
    boundary: '#7999bb',
    ferry: '#7aafd1',
    label: '#253b51',
    halo: '#f7fbfd',
};

const roads = new Map([
    ['path', { closeWidth: 5, zoom: 18, fill: '#e9f2f6', width: 0.55, labelZoom: 17, labelPriority: 13 }],
    ['track', { closeWidth: 5, zoom: 17, fill: '#e9f2f6', width: 0.62, labelZoom: 17, labelPriority: 13 }],
    ['service', { closeWidth: 9, zoom: 16, fill: '#f4f9fb', width: 0.78, labelZoom: 16, labelPriority: 12 }],
    ['minor', { closeWidth: 14, zoom: 13, fill: '#fcfefe', width: 1.03, edge: '#8ba1b4', edgeZoom: 16, labelZoom: 14, labelPriority: 11 }],
    ['tertiary', { closeWidth: 17, zoom: 11, fill: '#f8fcfd', width: 1.5, edge: '#849bad', labelZoom: 14, labelPriority: 10 }],
    ['secondary', { closeWidth: 20, zoom: 10, fill: '#fcfdfe', width: 2.2, edge: '#708d9f', labelZoom: 13, labelPriority: 9 }],
    ['primary', { closeWidth: 23, zoom: 8, fill: '#f8e1af', width: 2.7, edge: '#c39957', labelZoom: 13, labelPriority: 8 }],
    ['trunk', { closeWidth: 25, zoom: 6, fill: '#f7d699', width: 3.2, edge: '#bc8d4c', labelZoom: 13, labelPriority: 7 }],
    ['motorway', { closeWidth: 28, zoom: 5, fill: '#f6cf8b', width: 3.6, edge: '#b78547', labelZoom: 13, labelPriority: 6 }],
]);

const urbanUses = new Set(['residential', 'commercial', 'industrial', 'retail', 'suburb', 'quarter', 'neighbourhood']);
const greenUses = new Set(['pitch', 'playground', 'stadium']);
const placeStyles = new Map([
    ['country', { zoom: 2, through: 8, size: 13, weight: 700, priority: 0 }],
    ['city', { zoom: 5, size: 13, weight: 700, priority: 1 }],
    ['town', { zoom: 9, size: 11, weight: 600, priority: 2 }],
    ['village', { zoom: 12, size: 10, weight: 500, priority: 3 }],
    ['suburb', { zoom: 13, size: 10, weight: 500, priority: 4 }],
    ['hamlet', { zoom: 13, size: 10, weight: 500, priority: 4 }],
    ['quarter', { zoom: 15, size: 10, weight: 500, priority: 5 }],
    ['neighbourhood', { zoom: 15, size: 10, weight: 500, priority: 5 }],
]);

// Reuse a fresh cache entry and remove failed loads so later requests can retry.
function remember(cache, key, maxEntries, maxAge, load) {
    const cached = cache.get(key);
    cache.delete(key);
    if (cached && cached.expiresAt > Date.now()) {
        cache.set(key, cached);
        return cached.promise;
    }

    const entry = { expiresAt: Date.now() + maxAge, promise: null };
    entry.promise = load().catch(error => {
        if (cache.get(key) === entry) cache.delete(key);
        throw error;
    });
    cache.set(key, entry);
    if (cache.size > maxEntries) cache.delete(cache.keys().next().value);
    return entry.promise;
}

// Read the tile URL template for the current map data release.
function currentTileTemplate() {
    return remember(sourceMetadata, 'planet', 1, SOURCE_CACHE_AGE, async () => {
        // Use the dated tiles advertised by TileJSON so a new release gets its own cache.
        const response = await fetch(OPENFREEMAP_ORIGIN + '/planet/latest', { signal: AbortSignal.timeout(3000) });
        if (!response.ok) throw new Error('OpenFreeMap metadata unavailable');
        const metadata = await response.json();
        const template = metadata.tiles?.[0];
        if (typeof template !== 'string' || new URL(template).origin !== OPENFREEMAP_ORIGIN
            || !['{z}', '{x}', '{y}'].every(token => template.includes(token))) {
            throw new Error('Invalid OpenFreeMap tile URL');
        }
        return template;
    }).catch(() => SOURCE_FALLBACK);
}

// Download and decode a vector tile before drawing its layers.
function vectorTile(z, x, y, template) {
    const coordinateKey = `${z}/${x}/${y}`;
    const url = template.replace('{z}', z).replace('{x}', x).replace('{y}', y);
    // Reuse the decoded source tile across requests that need different label languages.
    return remember(sourceCache, url, 96, SOURCE_CACHE_AGE, async () => {
        try {
            const response = await fetch(url, {
                headers: { 'User-Agent': 'JetRentMapProxy/2.0' },
                signal: AbortSignal.timeout(8000),
            });
            if (response.status === 204) return new VectorTile(new Pbf(new Uint8Array()));
            if (!response.ok) throw new Error(`OpenFreeMap responded with HTTP ${response.status}`);
            const tile = new VectorTile(new Pbf(new Uint8Array(await response.arrayBuffer())));
            if (needsCorrectedRoadTile(z, x, y)) lastGoodCorrectionTiles.set(coordinateKey, tile);
            return tile;
        } catch (error) {
            const lastGood = lastGoodCorrectionTiles.get(coordinateKey);
            if (lastGood) return lastGood;
            throw error;
        }
    });
}

// Escape map text before inserting it into SVG markup.
const xml = value => String(value).replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;',
})[character]);
// Limit coordinate precision to keep generated SVG paths compact.
const round = value => Math.round(value * 100) / 100;

// Visit the features in a named layer when that layer exists.
function* features(tile, layerName) {
    const layer = tile.layers[layerName];
    if (!layer) return;
    for (let index = 0; index < layer.length; index++) yield layer.feature(index);
}

// Convert projected points into SVG drawing commands.
function pathData(geometry, close = false) {
    return geometry.filter(line => line.length >= 2).map(line => {
        const commands = line.map(({ x, y }) => `${round(x)},${round(y)}`).join('L');
        return `M${commands}${close ? 'Z' : ''}`;
    }).join('');
}

// Draw filled regions such as land, parks and water from their outlines.
function polygonLayer(tile, layerName, geometry, fillFor) {
    const result = [];
    for (const feature of features(tile, layerName)) {
        const fill = fillFor(feature.properties);
        if (feature.type !== 3 || !fill) continue;
        const d = pathData(geometry(feature), true);
        if (d) result.push(`<path d="${d}" fill="${fill}" fill-rule="evenodd"/>`);
    }
    return result.join('');
}

// Draw the projected path with the width and color chosen for its feature.
function line(path, color, width, dash = '') {
    return `<path d="${path}" fill="none" stroke="${color}" stroke-width="${round(width)}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`;
}

// Check whether the projected point lies inside the rendering area.
function withinArea({ x, y }, areaSize) {
    return x >= 0 && y >= 0 && x < areaSize && y < areaSize;
}

// Identify walkable paths that should appear with local streets.
function isPedestrianPath({ subclass }) {
    return subclass === 'pedestrian' || subclass === 'footway';
}

const facilityLabel = require('../admin/public/js/place-label.js');

// Read the requested language first, then fall back to an available place name.
function localName(properties, language) {
    const localized = properties[`name:${language}`] || properties[`name_${language}`];
    return localized || properties['name:latin'] || properties.name || properties.name_en;
}

// Normalize place names so equivalent spellings can be compared.
function placeNameKey(name) {
    return String(name ?? '').toLocaleLowerCase('tr').normalize('NFD')
        .replace(/\p{M}/gu, '').replace(/ı/g, 'i').replace(/\s+/g, ' ').trim();
}

// Search nearby map tiles first, then expand the area when the name is missing.
async function findMapPlace(name, latitude, longitude) {
    const key = placeNameKey(name);
    if (!key) return null;

    const template = await currentTileTemplate();
    // The device can return an administrative district's centroid, well outside its town.
    const [local, regional] = await Promise.allSettled([
        findNamedPlaceInTiles(key, latitude, longitude, template, 12, 1.5, false),
        findNamedPlaceInTiles(key, latitude, longitude, template, 10, 1.25, true),
    ]);
    if (local.status === 'rejected' && regional.status === 'rejected') throw local.reason;
    return (local.status === 'fulfilled' && local.value) || (regional.status === 'fulfilled' && regional.value) || null;
}

// Inspect candidate tiles for a named feature near the requested point.
async function findNamedPlaceInTiles(key, latitude, longitude, template, zoom, radius, regional) {
    const count = 2 ** zoom;
    const targetX = (longitude + 180) / 360 * count;
    const targetY = (1 - Math.asinh(Math.tan(latitude * Math.PI / 180)) / Math.PI) / 2 * count;
    let best = null;

    // Check one tile for a closer match before moving to the next candidate.
    async function checkTile(x, y) {
        if (y < 0 || y >= count) return;
        const minX = Math.max(x - targetX, targetX - (x + 1), 0);
        const minY = Math.max(y - targetY, targetY - (y + 1), 0);
        if (Math.hypot(minX, minY) > radius) return;
        const tile = await vectorTile(zoom, (x + count) % count, y, template);
        for (const feature of features(tile, 'place')) {
            const properties = feature.properties;
            const kind = properties.class;
            const style = placeStyles.get(kind);
            if (!style || kind === 'country' || feature.type !== 1) continue;
            if (regional && kind !== 'city' && kind !== 'town') continue;
            if (![properties.name, localName(properties, 'tr'), localName(properties, 'en')]
                .some(value => placeNameKey(value) === key)) continue;

            const point = feature.loadGeometry()[0]?.[0];
            if (!point) continue;
            const worldX = x + point.x / feature.extent;
            const worldY = y + point.y / feature.extent;
            const distance = Math.hypot(worldX - targetX, worldY - targetY);
            if (distance > radius || (best && distance >= best.distance)) continue;
            best = {
                distance,
                place: {
                    kind,
                    latitude: Math.atan(Math.sinh(Math.PI * (1 - 2 * worldY / count))) * 180 / Math.PI,
                    longitude: ((worldX / count * 360 + 360) % 360) - 180,
                    detailZoom: kind === 'city' || kind === 'town' ? null : Math.max(14, style.zoom),
                },
            };
        }
    }

    const checks = [];
    for (let y = Math.floor(targetY - radius); y <= Math.floor(targetY + radius); y++) {
        for (let x = Math.floor(targetX - radius); x <= Math.floor(targetX + radius); x++) {
            checks.push(checkTile(x, y));
        }
    }
    const results = await Promise.allSettled(checks);
    if (results.every(result => result.status === 'rejected')) throw results[0].reason;
    return best?.place ?? null;
}

// Compare facility names when deciding whether a nearby label is redundant.
function facilityNameKey(name) {
    return name.toLocaleLowerCase('tr').normalize('NFD').replace(/\p{M}/gu, '').replace(/ı/g, 'i')
        .replace(/\s*[-–]\s*\d+\s*$/, '').replace(/[^a-z0-9]+/g, ' ')
        .replace(/\b(?:yeni|new)\b/g, '').replace(/\s+/g, ' ').trim();
}

// Walk along the road segments to find a point at the requested distance.
function pointAlongRoad(path, distances, distance) {
    let low = 1;
    let high = distances.length - 1;
    while (low < high) {
        const middle = Math.floor((low + high) / 2);
        if (distances[middle] < distance) low = middle + 1;
        else high = middle;
    }
    const start = path[low - 1];
    const end = path[low];
    const segmentLength = distances[low] - distances[low - 1];
    const ratio = segmentLength ? (distance - distances[low - 1]) / segmentLength : 0;
    return { x: start.x + (end.x - start.x) * ratio, y: start.y + (end.y - start.y) * ratio };
}

// Scale the road stroke for its class and the current zoom.
function roadWidth(style, zoom) {
    const base = style.width * 1.27 ** (zoom - 14);
    return zoom >= 17 ? Math.max(base, style.closeWidth * 2 ** ((zoom - MAX_VECTOR_ZOOM) * 0.66)) : Math.max(0.65, base);
}

// Keep the visible parts of each road for label placement.
function clipRoadPaths(paths, min, max) {
    const result = [];
    for (const path of paths) {
        let visible = null;
        for (let index = 1; index < path.length; index++) {
            const start = path[index - 1];
            const end = path[index];
            const dx = end.x - start.x;
            const dy = end.y - start.y;
            let entry = 0;
            let exit = 1;
            for (const [origin, delta] of [[start.x, dx], [start.y, dy]]) {
                if (delta === 0) {
                    if (origin < min || origin > max) exit = -1;
                    continue;
                }
                const near = (min - origin) / delta;
                const far = (max - origin) / delta;
                entry = Math.max(entry, Math.min(near, far));
                exit = Math.min(exit, Math.max(near, far));
            }
            if (entry >= exit) {
                visible = null;
                continue;
            }
            if (!visible || entry > 0) {
                visible = [{ x: start.x + dx * entry, y: start.y + dy * entry }];
                result.push(visible);
            }
            visible.push({ x: start.x + dx * exit, y: start.y + dy * exit });
            if (exit < 1) visible = null;
        }
    }
    return result;
}

// Find sections long enough to hold a readable street name.
function roadLabelPositions(geometry, neededWidth, areaSize, zoom, strokeWidth) {
    const detail = zoom >= 17;
    const positions = [];
    // A straight label can be used on a curve only when its baseline stays close to the road centreline.
    const maximumOffset = Math.max(0.75, Math.min(2.4, strokeWidth / 4));
    for (const path of geometry) {
        if (path.length < 2) continue;
        const distances = [0];
        for (let index = 1; index < path.length; index++) {
            distances.push(distances[index - 1] + Math.hypot(path[index].x - path[index - 1].x, path[index].y - path[index - 1].y));
        }
        const length = distances[distances.length - 1];
        if (length < neededWidth) continue;
        const travel = length - neededWidth;
        const steps = Math.max(1, Math.ceil(travel / (detail ? 12 : 16)));
        let firstVertex = 1;
        for (let index = 0; index <= steps; index++) {
            const startDistance = travel * index / steps;
            const endDistance = startDistance + neededWidth;
            const start = pointAlongRoad(path, distances, startDistance);
            const end = pointAlongRoad(path, distances, endDistance);
            const center = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
            if (!withinArea(center, areaSize)) continue;
            const dx = end.x - start.x;
            const dy = end.y - start.y;
            const chord = Math.hypot(dx, dy);
            if (chord < neededWidth * (detail ? 0.88 : 0.97)) continue;
            while (firstVertex < path.length && distances[firstVertex] <= startDistance) firstVertex++;
            let offset = 0;
            let endVertex = firstVertex;
            for (; endVertex < path.length && distances[endVertex] < endDistance; endVertex++) {
                const point = path[endVertex];
                offset = Math.max(offset, Math.abs((point.x - start.x) * dy - (point.y - start.y) * dx) / chord);
            }
            let curve;
            if (offset > maximumOffset || chord < neededWidth * 0.97) {
                if (!detail || offset > Math.min(14, neededWidth * 0.14)) continue;
                curve = [start, ...path.slice(firstVertex, endVertex), end];
                // Skip tight turns that would fold the text back onto itself.
                if (curve.some((point, index) => {
                    if (!index) return false;
                    const stepX = point.x - curve[index - 1].x;
                    const stepY = point.y - curve[index - 1].y;
                    return stepX * dx + stepY * dy < Math.hypot(stepX, stepY) * chord * 0.64;
                })) continue;
            }
            let angle = Math.atan2(dy, dx) * 180 / Math.PI;
            if (curve && Math.abs(angle) > 90) curve.reverse();
            if (angle > 90) angle -= 180;
            if (angle < -90) angle += 180;
            const edgeDistance = Math.min(center.x, center.y, areaSize - center.x, areaSize - center.y);
            positions.push({ ...center, angle, curve, offset, score: Math.min(80, edgeDistance) / 80 - offset / maximumOffset });
            if (!travel) break;
        }
    }
    return positions.sort((a, b) => b.score - a.score).slice(0, detail ? 72 : 20);
}

// Find alternative text positions for streets with limited space.
function streetCalloutPositions(paths, width, size, strokeWidth) {
    const anchors = [];
    for (const path of paths) {
        for (let index = 1; index < path.length; index++) {
            const a = path[index - 1];
            const b = path[index];
            const length = Math.hypot(b.x - a.x, b.y - a.y);
            if (length < 1) continue;
            anchors.push({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, length });
        }
    }
    const gap = Math.max(4, strokeWidth / 2);
    return anchors.sort((a, b) => b.length - a.length).slice(0, 12).flatMap(target => [
        { x: target.x, y: target.y - gap - size, angle: 0, target },
        { x: target.x, y: target.y + gap + size, angle: 0, target },
        { x: target.x - gap - width / 2, y: target.y, angle: 0, target },
        { x: target.x + gap + width / 2, y: target.y, angle: 0, target },
    ]);
}

// Format the street type in the selected map language.
function roadDisplayName(name, language) {
    if (language !== 'tr') return facilityLabel({ name, class: 'road' }, language);
    return name.replace(/\s+Caddesi$/iu, ' Cd.').replace(/\s+Soka(?:k|ğı)$/iu, ' Sk.').replace(/\s+Bulvarı$/iu, ' Blv.');
}

// Follow the road geometry while keeping the lettering readable.
function curvedStreetText(name, path, size) {
    // Complex scripts need shaping across the whole word. Keep their straight labels and callouts.
    if (!/^[\p{Script=Latin}\p{N}\p{P}\p{Zs}]+$/u.test(name)) return null;
    const characters = Array.from(name);
    const advances = characters.map(char => size * (/[ilİIjt.,' ]/.test(char) ? 0.32 : /[mwMW@]/.test(char) ? 0.81 : 0.56));
    const distances = [0];
    for (let i = 1; i < path.length; i++) {
        distances.push(distances[i - 1] + Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y));
    }
    const length = distances[distances.length - 1];
    const textLength = advances.reduce((sum, width) => sum + width, 0);
    if (textLength > length) return null;
    let distance = (length - textLength) / 2;
    return characters.map((char, index) => {
        const width = advances[index];
        const start = pointAlongRoad(path, distances, distance);
        const center = pointAlongRoad(path, distances, distance + width / 2);
        const end = pointAlongRoad(path, distances, distance + width);
        distance += width;
        const angle = Math.atan2(end.y - start.y, end.x - start.x) * 180 / Math.PI;
        return `<tspan x="${round(center.x)}" y="${round(center.y)}" rotate="${round(angle)}">${xml(char)}</tspan>`;
    }).join('');
}

// Estimate how much horizontal space the text needs at this font size.
function labelWidth(name, size, detail = false) {
    return Math.max(size, Array.from(name).length * size * (detail ? 0.56 : 0.61)) + (detail ? 4 : 6);
}

// Test whether drawing both labels would put text on top of other text.
function labelBoxesOverlap(a, b) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    if (Math.abs(dx) >= a.halfWidth + b.halfWidth || Math.abs(dy) >= a.halfHeight + b.halfHeight) return false;

    const projection = Math.abs(a.cos * b.cos + a.sin * b.sin);
    const perpendicular = Math.abs(a.sin * b.cos - a.cos * b.sin);
    return [a, b].every(box => {
        const other = box === a ? b : a;
        return Math.abs(dx * box.cos + dy * box.sin) < box.width / 2 + (other.width * projection + other.height * perpendicular) / 2 &&
            Math.abs(-dx * box.sin + dy * box.cos) < box.height / 2 + (other.width * perpendicular + other.height * projection) / 2;
    });
}

// Rank place and street labels, then reserve space to avoid collisions.
function drawLabels(tile, geometry, zoom, language, areaSize, supplementalStreets = [], showPlaces = false) {
    const detail = zoom >= 17;
    const candidates = [];
    const streetCallouts = [];
    for (const feature of features(tile, 'place')) {
        const style = placeStyles.get(feature.properties.class);
        const earlier = showPlaces && style?.zoom >= 9 ? 2 : 0;
        if (!style || zoom < style.zoom - earlier || zoom > (style.through ?? Infinity)) continue;
        const rank = Number(feature.properties.rank ?? 99);
        if (feature.properties.class === 'city' && zoom < 9 && rank > zoom + 2) continue;
        const name = facilityLabel({ name: localName(feature.properties, language), class: 'place' }, language);
        const center = geometry(feature)[0]?.[0];
        if (typeof name === 'string' && name && center && withinArea(center, areaSize)) {
            candidates.push({ ...style, ...center, rank, name, angle: 0, place: true });
        }
    }
    // Collect a named street and the positions where its label could fit.
    const addStreetLabel = (kind, originalName, getPaths) => {
        const style = roads.get(kind);
        if (!style || zoom < style.labelZoom || typeof originalName !== 'string' || !originalName.trim()) return;
        const name = roadDisplayName(originalName.trim().normalize('NFC'), language);
        const localStreet = kind === 'minor' || kind === 'service' || kind === 'path' || kind === 'track';
        const size = zoom >= 18
            ? Math.min(localStreet ? 13 : 14, 11.5 + (zoom - 18) * 0.75)
            : Math.min(localStreet ? 10.5 : 11.5, 8.5 + (zoom - 13) * 0.75);
        const padding = labelWidth(name, size, detail) / 2;
        const paths = clipRoadPaths(getPaths(), -padding, areaSize + padding);
        if (!paths.length) return;
        const strokeWidth = roadWidth(style, zoom);
        // Recalculate candidate positions for the requested lettering size.
        const positionsAt = size => roadLabelPositions(paths, labelWidth(name, size, detail), areaSize, zoom, strokeWidth);
        const positions = positionsAt(size);
        if (positions.length || detail) candidates.push({
            positions, positionsAt, size, weight: localStreet && zoom < 18 ? 500 : 600,
            priority: style.labelPriority, rank: positions.length ? -positions[0].score : Infinity, name,
        });
        if (zoom >= 18) {
            streetCallouts.push({ paths, strokeWidth, name, priority: style.labelPriority });
        }
    };
    if (zoom >= 13) {
        const labelLayers = detail ? ['transportation_name', 'transportation'] : ['transportation_name'];
        for (const layer of labelLayers) {
            for (const feature of features(tile, layer)) {
                if (feature.type !== 2 || feature.id === OMITTED_GIRNE_ALLEY_ID || feature.properties.brunnel === 'tunnel') continue;
                const kind = feature.properties.class;
                if (kind === 'path' && !isPedestrianPath(feature.properties) && zoom < 18) continue;
                addStreetLabel(kind, localName(feature.properties, language), () => geometry(feature));
            }
        }
        for (const { name, kind, path } of supplementalStreets) addStreetLabel(kind, name, () => [path]);
    }

    const pointsOfInterest = [];
    const facilityPoints = new Map();
    const nearbyStopDistance = TILE_SIZE * 2 ** (zoom - 18);
    for (const [layerName, minZoom, priority, color] of [
        ['park', 15, 0, '#315b4d'],
        ['water_name', 15, 1, colors.water],
        ['poi', showPlaces ? 14 : 16, 2, colors.label],
    ]) {
        if (zoom < minZoom) continue;
        for (const feature of features(tile, layerName)) {
            if (feature.type !== 1) continue;
            const { class: kind, subclass, indoor } = feature.properties;
            const rank = Number(feature.properties.rank ?? 1);
            const school = showPlaces && [kind,subclass].some(value=>['school','university','college','kindergarten'].includes(value));
            const health = showPlaces && [kind,subclass].some(value=>['hospital','clinic','doctors','pharmacy'].includes(value));
            const important = school || health;
            if (layerName === 'poi' && (indoor === 1 || kind === 'entrance')) continue;
            if (layerName === 'poi' && !important && (zoom < 15 || (zoom < 18 && rank > (zoom <= 16 ? 4 : 12)))) continue;
            const name = layerName === 'poi' || layerName === 'park'
                ? facilityLabel(feature.properties, language)
                : localName(feature.properties, language)?.trim();
            if (!name) continue;
            const transitStop = layerName === 'poi' && ['bus_stop', 'tram_stop'].includes(subclass);
            const facilityKey = layerName === 'poi' && facilityNameKey(feature.properties.name || name);
            for (const [center] of geometry(feature)) {
                if (!center) continue;
                if (facilityKey && !transitStop) {
                    // Include facilities outside the rendered group so a matching stop is filtered across tile edges.
                    const facilities = facilityPoints.get(facilityKey) || [];
                    facilities.push(center);
                    facilityPoints.set(facilityKey, facilities);
                }
                if (!withinArea(center, areaSize)) continue;
                pointsOfInterest.push({
                    ...center, name, rank, priority: important ? -1 : priority, angle: 0,
                    color: school ? '#1b599c' : health ? '#a23f5b' : color,
                    size: important ? 11 : zoom >= 18 ? 10 : 9,
                    weight: important ? 700 : 500, point: true, transitStop, facilityKey,
                });
            }
        }
    }
    candidates.sort((a, b) => a.priority - b.priority
        || (zoom >= 18 && a.positions && b.positions ? a.positions.length - b.positions.length : 0)
        || a.rank - b.rank);
    pointsOfInterest.sort((a, b) => a.priority - b.priority || a.rank - b.rank);
    const boxes = [];
    const drawnNames = new Map();
    const labels = [];
    // Try a candidate position and reserve its bounds when the label fits.
    const placeLabel = (label, repeat = false, edgeAllowance = 0) => {
        const { name, size, weight } = label;
        const existing = drawnNames.get(name);
        if (!repeat && existing) return false;
        const isStreet = !label.place && !label.point;
        const streetDetail = detail && isStreet;
        const width = labelWidth(name, size, streetDetail);
        for (const position of label.positions ?? [label]) {
            const { angle, target, curve, offset } = position;
            const height = (streetDetail ? size * 1.15 + 2 : size * 1.3 + 2) + (curve ? offset * 2 : 0);
            const radians = angle * Math.PI / 180;
            const cos = Math.cos(radians);
            const sin = Math.sin(radians);
            const halfWidth = (width * Math.abs(cos) + height * Math.abs(sin)) / 2;
            const halfHeight = (width * Math.abs(sin) + height * Math.abs(cos)) / 2;
            if (halfWidth >= areaSize / 2 || halfHeight >= areaSize / 2) continue;
            const x = Math.max(halfWidth, Math.min(areaSize - halfWidth, position.x));
            const y = Math.max(halfHeight, Math.min(areaSize - halfHeight, position.y));
            // Labels tied to a road stay on the selected geometry at tile edges as well.
            if (isStreet && (x !== position.x || y !== position.y)) continue;
            if (target && !withinArea(target, areaSize)) continue;
            if (label.point && Math.hypot(x - position.x, y - position.y) > edgeAllowance) continue;
            const repeatDistance = zoom >= 18 ? Math.max(102, width + 22) : Math.max(148, width * 1.4);
            if (existing?.some(other => Math.hypot(x - other.x, y - other.y) < repeatDistance)) continue;
            const box = { x, y, width, height, halfWidth, halfHeight, cos, sin };
            if (boxes.some(other => labelBoxesOverlap(box, other))) continue;
            const content = curve ? curvedStreetText(name, curve, size) : xml(name);
            if (!content) continue;
            boxes.push(box);
            if (existing) existing.push(box);
            else drawnNames.set(name, [box]);
            const anchor = `x="${round(x)}" y="${round(y)}" transform="rotate(${round(angle)} ${round(x)} ${round(y)})"`;
            const text = `<text ${curve ? 'xml:space="preserve"' : anchor} font-size="${size}" font-weight="${weight}"`;
            if (target) {
                const tip = { x: Math.max(x - width / 2, Math.min(x + width / 2, target.x)),
                    y: Math.max(y - height / 2, Math.min(y + height / 2, target.y)) };
                labels.push(line(pathData([[target, tip]]), colors.halo, 2.6));
                labels.push(line(pathData([[target, tip]]), colors.label, 0.9));
            }
            labels.push(`${text} fill="${colors.halo}" stroke="${colors.halo}" stroke-width="${streetDetail && zoom >= 18 ? 1.7 : 2.5}">${content}</text>`);
            labels.push(`${text} fill="${label.color ?? colors.label}">${content}</text>`);
            return true;
        }
        return false;
    };
    if (showPlaces) {
        for (const label of pointsOfInterest) if (label.priority < 0) placeLabel(label, false, 28);
    }
    const missedStreets = [];
    for (const label of candidates) {
        if (!placeLabel(label) && detail && label.positionsAt && !drawnNames.has(label.name)) missedStreets.push(label);
    }
    for (const label of missedStreets) {
        const size = Math.max(9, label.size - 1.5);
        if (size < label.size) placeLabel({ ...label, size, positions: label.positionsAt(size) });
    }
    streetCallouts.sort((a, b) => a.priority - b.priority);
    for (const { name, paths, strokeWidth } of streetCallouts) {
        if (drawnNames.has(name)) continue;
        const size = zoom >= 19 ? 10.5 : 9.5;
        const visiblePaths = clipRoadPaths(paths, 1, areaSize - 1);
        const positions = streetCalloutPositions(visiblePaths, labelWidth(name, size, true), size, strokeWidth);
        placeLabel({ name, positions, size, weight: 600 });
    }
    const streets = detail ? candidates.filter(label => !label.place) : [];
    const edgeAllowance = zoom >= 18 ? 24 : 9;
    // Give every named street a position before filling gaps along longer roads.
    for (const label of pointsOfInterest) {
        const facilities = label.transitStop && facilityPoints.get(label.facilityKey);
        if (facilities && facilities.some(point => Math.hypot(label.x - point.x, label.y - point.y) <= nearbyStopDistance)) continue;
        placeLabel(label, false, edgeAllowance);
    }
    const repeatPasses = zoom >= 18 ? 4 : 1;
    for (let pass = 0; pass < repeatPasses; pass++) {
        let placed = false;
        for (const label of streets) {
            if (placeLabel(label, true)) placed = true;
        }
        if (!placed) break;
    }
    return labels.join('');
}

// Convert additional street coordinates to the current tile grid.
function projectSupplementalStreets(zoom, tileX, tileY, areaSize) {
    if (zoom < 16) return [];
    const worldSize = TILE_SIZE * 2 ** zoom;
    return supplementalStreetNames.flatMap(({ name, kind = 'minor', coordinates }) => {
        const path = coordinates.map(([longitude, latitude]) => ({
            x: (longitude + 180) / 360 * worldSize - tileX * TILE_SIZE,
            y: (1 - Math.asinh(Math.tan(latitude * Math.PI / 180)) / Math.PI) / 2 * worldSize - tileY * TILE_SIZE,
        }));
        const intersects = Math.min(...path.map(point => point.x)) < areaSize
            && Math.max(...path.map(point => point.x)) >= 0
            && Math.min(...path.map(point => point.y)) < areaSize
            && Math.max(...path.map(point => point.y)) >= 0;
        return intersects ? [{ name, kind, path }] : [];
    });
}

// Draw the basemap and its labels together before cutting the result into tiles.
async function renderTileSheet(z, x, y, language, tilesPerSide, template, showPlaces) {
    const areaSize = TILE_SIZE * tilesPerSide;
    const rasterSize = areaSize * 2;
    const sourceZoom = Math.min(z, MAX_SOURCE_ZOOM);
    const scale = 2 ** (z - sourceZoom);
    const sourceX = Math.floor(x / scale);
    const sourceY = Math.floor(y / scale);
    const tile = await vectorTile(sourceZoom, sourceX, sourceY, template);
    // Convert source feature coordinates to pixels within the output sheet.
    const geometry = feature => {
        const units = TILE_SIZE * scale / feature.extent;
        const left = (x % scale) * TILE_SIZE;
        const top = (y % scale) * TILE_SIZE;
        return feature.loadGeometry().map(path => path.map(point => ({
            x: point.x * units - left,
            y: point.y * units - top,
        })));
    };

    const urban = z >= 18 ? colors.urbanDetail : colors.urban;
    const land = [
        polygonLayer(tile, 'landcover', geometry, p =>
            p.class === 'wood' ? colors.woodland : p.class === 'grass' || p.class === 'wetland' ? colors.greenery : null),
        polygonLayer(tile, 'landuse', geometry, p =>
            urbanUses.has(p.class) ? urban : greenUses.has(p.class) ? colors.greenery : null),
        polygonLayer(tile, 'park', geometry, p => p.class === 'public_park' || p.class === 'protected_area' ? colors.greenery : null),
        polygonLayer(tile, 'water', geometry, p => p.class !== 'swimming_pool' ? colors.water : null),
    ].join('');

    const waterways = [];
    for (const feature of features(tile, 'waterway')) {
        const river = feature.properties.class === 'river';
        if (feature.properties.brunnel === 'tunnel' || (!river && z < 13)) continue;
        const d = pathData(geometry(feature));
        if (d) waterways.push(line(d, colors.river, river ? 1.1 : 0.66));
    }

    const boundaries = [];
    for (const feature of features(tile, 'boundary')) {
        const { admin_level: level, maritime, disputed } = feature.properties;
        if (maritime || (level !== 2 && (level > 4 || z >= 12))) continue;
        const d = pathData(geometry(feature));
        if (d) boundaries.push(line(d, colors.boundary, level === 2 ? 1.25 : 0.65, disputed || level > 2 ? '3 2' : ''));
    }

    const roadPaths = new Map([...roads.keys()].map(kind => [kind, []]));
    const ferries = [];
    for (const feature of features(tile, 'transportation')) {
        if (feature.id === OMITTED_GIRNE_ALLEY_ID) continue;
        const { class: kind, brunnel, ramp, subclass } = feature.properties;
        if (feature.type !== 2 || brunnel === 'tunnel' || (ramp && z < 14)) continue;
        if (kind === 'minor' && z < 15 && subclass === 'living_street') continue;
        if (kind === 'path' && !isPedestrianPath(feature.properties) && z < 18) continue;
        if (kind === 'ferry') {
            if (z >= 10) {
                const d = pathData(geometry(feature));
                if (d) ferries.push(line(d, colors.ferry, 0.75, '4 3'));
            }
            continue;
        }
        const style = roads.get(kind);
        if (!style || z < style.zoom) continue;
        const d = pathData(geometry(feature));
        if (d) roadPaths.get(kind).push(d);
    }

    const roadLayers = [];
    for (const [kind, style] of roads) {
        const d = roadPaths.get(kind).join('');
        if (!d) continue;
        const width = roadWidth(style, z);
        if (style.edge && z >= (style.edgeZoom ?? 11)) {
            const edge = z >= 18 && (kind === 'minor' || kind === 'tertiary') ? '#a7bbc5' : style.edge;
            roadLayers.push(line(d, edge, width + (z >= 14 ? 0.95 : 0.65)));
        }
        roadLayers.push(line(d, style.fill, width));
    }

    const supplementalStreets = projectSupplementalStreets(z, x, y, areaSize);
    const labels = drawLabels(tile, geometry, z, language, areaSize, supplementalStreets, showPlaces);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${rasterSize}" height="${rasterSize}" viewBox="0 0 ${areaSize} ${areaSize}">
        <rect width="${areaSize}" height="${areaSize}" fill="${colors.land}"/>
        ${land}
        <g stroke-linecap="round" stroke-linejoin="round">
            ${waterways.join('')}${boundaries.join('')}${ferries.join('')}${roadLayers.join('')}
        </g>
        <g font-family="Segoe UI, DejaVu Sans, sans-serif" text-anchor="middle" dominant-baseline="central" stroke-linejoin="round">
            ${labels}
        </g>
    </svg>`;
    return sharp(Buffer.from(svg));
}

// Crop a shared image at tile boundaries so labels stay aligned.
async function renderTileGroup(z, x, y, language, tilesPerSide, template, showPlaces) {
    const sheet = await renderTileSheet(z, x, y, language, tilesPerSide, template, showPlaces);
    if (tilesPerSide === 1) return [await sheet.png({ compressionLevel: 3 }).toBuffer()];

    // Paint labels once across the four tiles, then crop without losing text at their shared edges.
    const { data, info } = await sheet.removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const size = TILE_SIZE * 2;
    return Promise.all(Array.from({ length: tilesPerSide ** 2 }, (_, index) =>
        sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } }).extract({
            left: (index % tilesPerSide) * size,
            top: Math.floor(index / tilesPerSide) * size,
            width: size,
            height: size,
        }).png({ compressionLevel: 3 }).toBuffer()
    ));
}

// Cache rendered tiles separately by language, area and detail setting.
async function sendVectorTile(req, res, z, x, y) {
    const language = req.query.lang === 'en' ? 'en' : 'tr';
    try {
        const tilesPerSide = z > MAX_SOURCE_ZOOM ? 2 : 1;
        const groupX = x - x % tilesPerSide;
        const groupY = y - y % tilesPerSide;
        const template = await currentTileTemplate();
        const showPlaces = req.query.detail === 'places';
        const key = `${template}/${z}/${groupX}/${groupY}/${language}/${showPlaces}`;
        const tiles = await remember(renderCache, key, 128, RENDER_CACHE_AGE,
            () => renderTileGroup(z, groupX, groupY, language, tilesPerSide, template, showPlaces));
        const png = tiles[(y % tilesPerSide) * tilesPerSide + x % tilesPerSide];
        return res.set('Cache-Control', 'public, max-age=1800').type('png').send(png);
    } catch (error) {
        console.error('Vector basemap tile failed:', error.message);
        return res.set('Cache-Control', 'no-store').status(502).send('Map tile unavailable');
    }
}

module.exports = { VECTOR_STYLE, MAX_VECTOR_ZOOM, needsCorrectedRoadTile, sendVectorTile, findMapPlace };
