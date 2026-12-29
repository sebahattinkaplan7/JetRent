const sharp = require('sharp');

const TILE_SIZE = 256;
const MAX_CACHED_TILES = 256;
const DEFAULT_MAX_AGE = 7 * 24 * 60 * 60;
const cache = new Map();
const pending = new Map();

// OpenStreetMap Carto source colors include variants produced at different zooms.
const softPalette = [
    { target: 'b9d7ea', sources: ['aad3df'] }, // Water
    { target: 'e8f1f7', sources: ['f2efe9', 'eef0d5', 'eee5dc', 'ffffe5'] }, // Land
    { target: 'dce8f0', sources: ['d0d0d0', 'dddddd', 'e0dfdf', 'dcdcdc', 'f2dad9', 'ffd6d1', 'ebdbe8'] }, // Settlements
    { target: 'dcebdd', sources: ['c8facc', 'c8f9cb', 'add19e', 'cdebb0', 'c8d7ab', 'c9e1bf', '88e0be'] }, // Parks and greenery
    { target: 'c5d5e2', sources: ['e892a2', 'f9b29c', 'fcd6a4', 'f7fabf', 'e66e89', 'f6967a', 'f4c37d', 'e7ed9d'] }, // Main roads
    { target: 'f5f8fb', sources: ['ffffff', 'fefefe'] }, // Local roads
    { target: 'aebed0', sources: ['dc2a67', 'c84e2f', 'a06b00', '707d05', 'c24e6b', 'd1684a', 'c78d2b', 'a4b329'] }, // Road outlines
];
const coastalPalette = [
    { target: '437fbd', sources: ['aad3df', 'abd3e0'] }, // Sea, lakes and rivers
    { target: 'f0f5fc', sources: ['f2efe9', 'eef0d5', 'eee5dc', 'ffffe5'] }, // Open land
    { target: 'b7c8dc', sources: ['d0d0d0', 'cdcdcd', 'dddddd', 'e0dfdf', 'dcdcdc', 'dcdbdb', 'd2d1d1', 'f2dad9', 'ffd6d1', 'ebdbe8'] }, // Built-up areas
    { target: 'bdcddd', sources: ['d9d0c9', 'd1c6bd', 'd5d1ce', 'd8cdc8'] }, // Buildings
    { target: 'a4b8ce', sources: ['c2b5aa', 'c5b9ae'] }, // Building outlines
    { target: 'd6e6df', sources: ['c8facc', 'c8f9cb', 'add19e', 'cdebb0', 'c8d7ab', 'c9e1bf', '88e0be'] }, // Parks and greenery
    { target: '9bbff2', sources: ['e892a2', 'f9b29c', 'f8b29c', 'f7b29b', 'fcd6a4', 'fbd6a4', 'e66e89', 'f6967a', 'f4c37d'] }, // Main roads
    { target: 'd8e7fc', sources: ['f7fabf', 'f7f9bf', 'f7f9be', 'e7ed9d'] }, // Secondary roads
    { target: 'ffffff', sources: ['ffffff', 'fefefe'] }, // Local roads and text halos
    { target: '527ab4', sources: ['dc2a67', 'c84e2f', 'a06b00', '707d05', 'c24e6b', 'd1684a', 'c78d2b', 'a4b329'] }, // Road outlines
    { target: '5377aa', sources: ['8d618b', '845283', 'a37da1', 'bfa9ba'] }, // Administrative boundaries
    { target: '8da7ca', sources: ['cbb9c6', 'd2c2cd', 'd8cad2'] }, // Boundary shading
    { target: '629ad1', sources: ['9c9cb6', '9d9cb5', 'aab5c9', 'aabbcd', 'aacdda'] }, // Sea boundary shading
    { target: '83afe0', sources: ['6666ff', '737bf9', '8da4ed'] }, // Ferry routes
    { target: '183f70', sources: ['4d80b3'] }, // Water names
];

// Build the color mapping for one basemap style.
function createStyle(palette, baseLightness, channelOffsets) {
    const swatches = palette.flatMap(({ target, sources }) => {
        const rgb = [...Buffer.from(target, 'hex')];
        return sources.map(source => ({ source: [...Buffer.from(source, 'hex')], rgb }));
    });
    return { swatches, baseLightness, channelOffsets };
}

const styles = new Map([
    ['soft-blue-v1', createStyle(softPalette, 35, [0, 7, 14])],
    ['coastal-blue-v2', createStyle(coastalPalette, 24, [0, 9, 22])],
]);

// Match source pixels to the palette while keeping map features readable.
function recolor(red, green, blue, { swatches, baseLightness, channelOffsets }) {
    // Give other features a muted blue-gray while keeping dark labels legible.
    const lightness = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    const base = baseLightness + 0.80 * lightness;
    const channels = channelOffsets.map(offset => base + offset);
    let totalWeight = 1;

    // Blend nearby swatches so antialiased edges stay soft across features.
    for (const { source, rgb } of swatches) {
        const distanceSquared = (red - source[0]) ** 2 + (green - source[1]) ** 2 + (blue - source[2]) ** 2;
        if (distanceSquared === 0) return rgb;
        if (distanceSquared >= 48 ** 2) continue;
        const weight = (625 / distanceSquared - 625 / 48 ** 2) ** 2;
        totalWeight += weight;
        for (let channel = 0; channel < 3; channel++) channels[channel] += weight * rgb[channel];
    }
    return channels.map(channel => Math.round(channel / totalWeight));
}

// Decode the image, apply the selected palette and encode the result.
async function styleTile(input, style) {
    const { data, info } = await sharp(input, { limitInputPixels: TILE_SIZE ** 2 })
        .toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    if (info.width !== TILE_SIZE || info.height !== TILE_SIZE) throw new Error('Unexpected map tile size');

    const colors = new Map();
    for (let offset = 0; offset < data.length; offset += 4) {
        const key = data.readUIntBE(offset, 3);
        let rgb = colors.get(key);
        if (!rgb) {
            rgb = recolor(data[offset], data[offset + 1], data[offset + 2], style);
            colors.set(key, rgb);
        }
        data.set(rgb, offset);
    }
    return sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer();
}

// Fetch the source tile and reuse its previous version when the server allows it.
async function loadTile(tilePath, cacheKey, style, previous, referer) {
    const headers = {
        'User-Agent': process.env.OSM_TILE_USER_AGENT || 'JetRentMapProxy/1.1',
        Accept: 'image/png',
    };
    if (referer) headers.Referer = referer;
    if (previous?.etag) headers['If-None-Match'] = previous.etag;
    if (previous?.lastModified) headers['If-Modified-Since'] = previous.lastModified;

    const upstream = await fetch(`https://tile.openstreetmap.org/${tilePath}.png`, {
        headers,
        signal: AbortSignal.timeout(8000),
    });
    const unchanged = upstream.status === 304 && previous;
    if (!unchanged && (!upstream.ok || !upstream.headers.get('content-type')?.startsWith('image/png'))) {
        throw new Error(`Unexpected OpenStreetMap tile response (${upstream.status})`);
    }

    const cacheControl = upstream.headers.get('cache-control') || (unchanged ? previous.cacheControl : '');
    const noStore = /\b(?:no-store|private)\b/i.test(cacheControl);
    const noCache = /\bno-cache\b/i.test(cacheControl);
    const maxAge = /(?:^|,)\s*max-age=(\d+)/i.exec(cacheControl);
    const expires = Date.parse(upstream.headers.get('expires') || '');
    const age = Number(upstream.headers.get('age')) || 0;
    const ttl = noCache || noStore ? 0 : maxAge
        ? Math.max(0, Number(maxAge[1]) - age) * 1000
        : Number.isFinite(expires) ? Math.max(0, expires - Date.now()) : DEFAULT_MAX_AGE * 1000;
    const entry = {
        png: unchanged ? previous.png : await styleTile(Buffer.from(await upstream.arrayBuffer()), style),
        cacheControl,
        noStore,
        expiresAt: Date.now() + ttl,
        etag: upstream.headers.get('etag') || (unchanged ? previous.etag : null),
        lastModified: upstream.headers.get('last-modified') || (unchanged ? previous.lastModified : null),
    };

    cache.delete(cacheKey);
    if (!noStore) {
        cache.set(cacheKey, entry);
        if (cache.size > MAX_CACHED_TILES) cache.delete(cache.keys().next().value);
    }
    return entry;
}

// Serve the cached image or share an in-progress request for the same tile.
async function sendStyledTile(req, res, z, x, y) {
    const style = styles.get(req.params.style);
    if (!style) return res.status(404).send('Unknown map tile style');

    const tilePath = `${z}/${x}/${y}`;
    const cacheKey = `${req.params.style}/${tilePath}`;
    const previous = cache.get(cacheKey);

    try {
        let tile = previous;
        if (previous && previous.expiresAt > Date.now()) {
            cache.delete(cacheKey);
            cache.set(cacheKey, previous);
        } else {
            let request = pending.get(cacheKey);
            if (!request) {
                request = loadTile(tilePath, cacheKey, style, previous, req.get('referer')).finally(() => pending.delete(cacheKey));
                pending.set(cacheKey, request);
            }
            tile = await request;
        }
        const maxAge = Math.max(0, Math.floor((tile.expiresAt - Date.now()) / 1000));
        res.set('Cache-Control', tile.noStore ? 'no-store' : `public, max-age=${maxAge}`);
        return res.type('png').send(tile.png);
    } catch (error) {
        console.error('Styled map tile failed:', error.message);
        return res.set('Cache-Control', 'no-store').status(502).send('Map tile unavailable');
    }
}

module.exports = { sendStyledTile };
