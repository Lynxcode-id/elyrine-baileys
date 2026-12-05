/**
 * Elyrine Link Preview
 * - Metadata: link-preview-js (optional peer) with fallback to the built-in lightweight scraper.
 * - Thumbnail: adaptive. The aspect ratio of the source image is preserved (16:9 stays 16:9,
 *   1:1 stays 1:1, 9:16 stays 9:16, ...), never cropped and never stretched.
 * - SSRF guard: every hop is resolved and rejected when it points to a private/loopback address.
 */
import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { Readable } from 'node:stream';
import zlib from 'node:zlib';
import { HttpError, getLinkPreview as getBuiltinLinkPreview } from '../Addon/index.js';
import { prepareWAMessageMedia } from './messages.js';
import { getImageProcessingLibrary } from './messages-media.js';
const URL_PROTOCOL_REGEX = /^https?:\/\//i;
const REDIRECT_CODES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 5;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const DEFAULT_TIMEOUT = 5000;
const DEFAULT_THUMB_SIDE = 192;
const NEWSLETTER_THUMB_SIDE = 320;
const DEFAULT_HEADERS = {
    'User-Agent': 'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)',
    'Accept-Language': 'en-US,en;q=0.9'
};
// ───────────────────────────── SSRF guard ─────────────────────────────
/** Addresses a link preview must never reach: loopback, private, link-local and other non-public ranges */
const NON_PUBLIC_ADDRESSES = new net.BlockList();
for (const [network, prefix] of [
    ['0.0.0.0', 8],
    ['10.0.0.0', 8],
    ['100.64.0.0', 10],
    ['127.0.0.0', 8],
    ['169.254.0.0', 16],
    ['172.16.0.0', 12],
    ['192.0.0.0', 24],
    ['192.0.2.0', 24],
    ['192.168.0.0', 16],
    ['198.18.0.0', 15],
    ['198.51.100.0', 24],
    ['203.0.113.0', 24],
    ['224.0.0.0', 4],
    ['240.0.0.0', 4]
]) {
    NON_PUBLIC_ADDRESSES.addSubnet(network, prefix, 'ipv4');
}
for (const [network, prefix] of [
    // unspecified, loopback and IPv4-compatible (::a.b.c.d)
    ['::', 96],
    // IPv4-translated (SIIT)
    ['::ffff:0:0:0', 96],
    // NAT64, well-known and local-use prefixes
    ['64:ff9b::', 96],
    ['64:ff9b:1::', 48],
    ['100::', 64],
    ['2001:db8::', 32],
    ['2002::', 16],
    ['fc00::', 7],
    ['fe80::', 10],
    // deprecated site-local
    ['fec0::', 10],
    ['ff00::', 8]
]) {
    NON_PUBLIC_ADDRESSES.addSubnet(network, prefix, 'ipv6');
}
const isPublicAddress = (address) => {
    const family = net.isIP(address);
    if (!family)
        return false;
    // BlockList matches IPv4-mapped IPv6 addresses (::ffff:a.b.c.d) against the IPv4 rules
    return !NON_PUBLIC_ADDRESSES.check(address, family === 6 ? 'ipv6' : 'ipv4');
};
const nonPublicAddressError = () => new HttpError('SSRF request detected: link preview URL does not resolve to a public address', { statusCode: 403 });
const resolvePublicAddresses = async (hostname) => {
    const addresses = await dns.lookup(hostname, { all: true, verbatim: true });
    if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) {
        throw nonPublicAddressError();
    }
    return addresses;
};
/** Throws when the URL is not http(s) or resolves to an internal address. */
export const assertPublicUrl = async (input) => {
    let url;
    try {
        url = new URL(input);
    }
    catch {
        throw new HttpError('SSRF request detected: invalid link preview URL', { statusCode: 400 });
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        throw new HttpError('SSRF request detected: only http(s) is allowed', { statusCode: 400 });
    }
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal') || host.endsWith('.local')) {
        throw new HttpError('SSRF request detected: internal hostname', { statusCode: 403 });
    }
    await resolvePublicAddresses(host);
    return url;
};
/**
 * DNS lookup for preview connections. Checking the address here, when the socket
 * connects, means a host cannot pass the check and then resolve somewhere else.
 */
const publicOnlyLookup = (hostname, options, callback) => {
    resolvePublicAddresses(hostname).then(addresses => {
        if (options?.all) {
            callback(null, addresses);
        }
        else {
            callback(null, addresses[0].address, addresses[0].family);
        }
    }, error => callback(error, '', 0));
};
/**
 * Headers sent to an origin other than the one the preview was requested for.
 * Any other header (Authorization, Cookie, an API key) may be a credential
 * for the requested origin, so it is not sent elsewhere.
 */
const CROSS_ORIGIN_HEADERS = new Set(['accept', 'accept-language', 'accept-encoding', 'user-agent', 'cache-control', 'pragma']);
const toHeaderRecord = (headers) => {
    const record = {};
    new Headers(headers ?? {}).forEach((value, key) => {
        record[key] = value;
    });
    return record;
};
const headersForOrigin = (headers, credentialOrigin, url) => {
    if (url.origin === credentialOrigin) {
        return headers;
    }
    return Object.fromEntries(Object.entries(headers).filter(([name]) => CROSS_ORIGIN_HEADERS.has(name)));
};
const createDecoder = (coding) => {
    switch (coding) {
        case 'gzip':
        case 'x-gzip':
            return zlib.createGunzip();
        case 'deflate':
            return zlib.createInflate();
        case 'br':
            return zlib.createBrotliDecompress();
        default:
            throw new HttpError(`Unsupported content encoding for link preview: ${coding}`, { statusCode: 415 });
    }
};
/** node http does not decode response bodies, unlike fetch. Codings are undone from last to first. */
const decodeBody = (res) => {
    const codings = (res.headers['content-encoding'] ?? '')
        .split(',')
        .map(coding => coding.trim().toLowerCase())
        .filter(coding => coding && coding !== 'identity')
        .reverse();
    let body = res;
    for (const coding of codings) {
        const decoder = createDecoder(coding);
        const source = body;
        source.on('error', err => decoder.destroy(err));
        decoder.on('close', () => source.destroy());
        body = source.pipe(decoder);
    }
    return body;
};
/** One request with node http(s), with the address checked at connect time */
const requestDirect = (url, headers, signal) => new Promise((resolve, reject) => {
    const client = url.protocol === 'https:' ? https : http;
    let responded = false;
    const req = client.request(url, { method: 'GET', headers, lookup: publicOnlyLookup, agent: false, signal }, res => {
        responded = true;
        const responseHeaders = {};
        for (const [key, value] of Object.entries(res.headers)) {
            if (typeof value !== 'undefined') {
                responseHeaders[key] = Array.isArray(value) ? value.join(', ') : value;
            }
        }
        const status = res.statusCode ?? 0;
        let body = res;
        try {
            // only a 2xx body is read; redirect and error bodies are discarded undecoded
            if (status >= 200 && status < 300) {
                body = decodeBody(res);
            }
        }
        catch (error) {
            res.destroy();
            reject(error);
            return;
        }
        resolve({ url: url.toString(), status, headers: responseHeaders, body });
    });
    req.on('error', reject);
    // some responses (an upgrade, for one) close the request without a response or an error
    req.on('close', () => {
        if (!responded) {
            reject(new HttpError('Link preview request closed without a response', { statusCode: 502 }));
        }
    });
    req.end();
});
/**
 * Fetches a URL for a link preview. Every hop, redirects included, must be http(s) and
 * resolve to public addresses only, checked again when the socket connects. Headers
 * other than CROSS_ORIGIN_HEADERS go only to `credentialOrigin` (default: the origin of `input`).
 * Returns a fetch Response.
 */
const safeFetch = async (input, { timeout = DEFAULT_TIMEOUT, headers, credentialOrigin } = {}) => {
    const allHeaders = toHeaderRecord({ ...DEFAULT_HEADERS, ...headers });
    const signal = AbortSignal.timeout(timeout);
    let current = new URL(input.toString());
    credentialOrigin ??= current.origin;
    for (let hop = 0;; hop++) {
        // also covers IP literals, which skip the connect-time lookup
        await assertPublicUrl(current.toString());
        const response = await requestDirect(current, headersForOrigin(allHeaders, credentialOrigin, current), signal);
        const location = response.headers['location'];
        if (REDIRECT_CODES.has(response.status) && location) {
            response.body.destroy();
            if (hop >= MAX_REDIRECTS) {
                throw new HttpError('Too many redirects for link preview', { statusCode: 400 });
            }
            current = new URL(location, current);
            continue;
        }
        const ok = response.status >= 200 && response.status < 300;
        const nullBody = !ok || response.status === 204 || response.status === 205;
        if (nullBody)
            response.body.destroy();
        const out = new Response(nullBody ? null : Readable.toWeb(response.body), {
            status: response.status >= 200 && response.status <= 599 ? response.status : 502,
            headers: response.headers
        });
        Object.defineProperty(out, 'url', { value: response.url });
        return out;
    }
};
const originOf = (link) => {
    try {
        return new URL(URL_PROTOCOL_REGEX.test(link) ? link : 'https://' + link).origin;
    }
    catch {
        return undefined;
    }
};
const readLimited = async (res, maxBytes) => {
    const chunks = [];
    let size = 0;
    for await (const chunk of res.body) {
        size += chunk.length;
        if (size > maxBytes) {
            await res.body.cancel?.();
            throw new Error(`Image exceeds ${maxBytes} bytes`);
        }
        chunks.push(chunk);
    }
    return Buffer.concat(chunks);
};
// ───────────────────────────── Image helpers ─────────────────────────────
/** Reads the real pixel size from the file header (PNG, JPEG, GIF, WebP). No dependency needed. */
export const probeImageSize = (buf) => {
    if (!Buffer.isBuffer(buf) || buf.length < 24)
        return null;
    if (buf.readUInt32BE(0) === 0x89504e47) {
        return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    }
    if (buf.toString('ascii', 0, 4) === 'GIF8') {
        return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
    }
    if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
        const kind = buf.toString('ascii', 12, 16);
        if (kind === 'VP8 ')
            return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
        if (kind === 'VP8L') {
            const b = buf.readUInt32LE(21);
            return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 };
        }
        if (kind === 'VP8X')
            return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
        return null;
    }
    if (buf[0] === 0xff && buf[1] === 0xd8) {
        let off = 2;
        while (off + 9 < buf.length) {
            if (buf[off] !== 0xff) {
                off++;
                continue;
            }
            const marker = buf[off + 1];
            if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
                off += 2;
                continue;
            }
            const len = buf.readUInt16BE(off + 2);
            const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
            if (isSof)
                return { height: buf.readUInt16BE(off + 5), width: buf.readUInt16BE(off + 7) };
            off += 2 + len;
        }
    }
    return null;
};
/** Human readable ratio, snapped to the common ones (16:9, 4:3, 1:1, 9:16 ...) */
export const classifyAspectRatio = (width, height) => {
    if (!width || !height)
        return 'unknown';
    const r = width / height;
    const known = [['16:9', 16 / 9], ['4:3', 4 / 3], ['3:2', 3 / 2], ['1:1', 1], ['3:4', 3 / 4], ['2:3', 2 / 3], ['9:16', 9 / 16], ['21:9', 21 / 9], ['1.91:1', 1.91]];
    const hit = known.find(([, v]) => Math.abs(r - v) / v < 0.03);
    return hit ? hit[0] : `${r.toFixed(2)}:1`;
};
const fitInside = (width, height, maxSide) => {
    const scale = Math.min(1, maxSide / Math.max(width, height));
    return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
};
/**
 * Builds a JPEG thumbnail that keeps the ratio of the source (no crop, no stretch, no upscaling).
 * @returns { buffer, width, height, original: {width,height}, aspect }
 */
export const makeAdaptiveThumbnail = async (input, { maxSide = DEFAULT_THUMB_SIDE, quality = 60 } = {}) => {
    const lib = await getImageProcessingLibrary();
    if ('sharp' in lib && lib.sharp?.default) {
        const meta = await lib.sharp.default(input).metadata();
        const swap = meta.orientation >= 5;
        const original = { width: swap ? meta.height : meta.width, height: swap ? meta.width : meta.height };
        const { data, info } = await lib.sharp.default(input)
            .rotate()
            .resize({ width: maxSide, height: maxSide, fit: 'inside', withoutEnlargement: true })
            .jpeg({ quality })
            .toBuffer({ resolveWithObject: true });
        return { buffer: data, width: info.width, height: info.height, original, aspect: classifyAspectRatio(original.width, original.height) };
    }
    const original = probeImageSize(input);
    if ('image' in lib && lib.image?.Transformer) {
        const t = new lib.image.Transformer(input);
        const dims = original ?? await t.metadata();
        const size = fitInside(dims.width, dims.height, maxSide);
        const buffer = await new lib.image.Transformer(input).resize(size.width, size.height, 0).jpeg(quality);
        return { buffer, ...size, original: { width: dims.width, height: dims.height }, aspect: classifyAspectRatio(dims.width, dims.height) };
    }
    if ('jimp' in lib && lib.jimp?.Jimp) {
        const img = await lib.jimp.Jimp.read(input);
        const dims = { width: img.width, height: img.height };
        const size = fitInside(dims.width, dims.height, maxSide);
        const buffer = await img.resize({ w: size.width, h: size.height, mode: lib.jimp.ResizeStrategy.BILINEAR }).getBuffer('image/jpeg', { quality });
        return { buffer, ...size, original: dims, aspect: classifyAspectRatio(dims.width, dims.height) };
    }
    throw new Error('No image processing library available');
};
/** Accepts a Buffer, an http(s) URL or a local file path */
const loadImageBuffer = async (source, opts) => {
    if (Buffer.isBuffer(source))
        return source;
    if (typeof source !== 'string')
        throw new TypeError('thumbnail must be a Buffer, URL or file path');
    if (URL_PROTOCOL_REGEX.test(source)) {
        const res = await safeFetch(source, { timeout: opts.timeout, headers: { Accept: 'image/*', ...opts.headers }, credentialOrigin: opts.credentialOrigin });
        if (!res.ok)
            throw new Error(`Failed to fetch image: HTTP ${res.status}`);
        return readLimited(res, MAX_IMAGE_BYTES);
    }
    const { readFile } = await import('node:fs/promises');
    return readFile(source);
};
// ───────────────────────────── Metadata ─────────────────────────────
let linkPreviewJs;
const loadLinkPreviewJs = async () => {
    if (linkPreviewJs !== undefined)
        return linkPreviewJs;
    try {
        linkPreviewJs = await import('link-preview-js');
    }
    catch {
        linkPreviewJs = null;
    }
    return linkPreviewJs;
};
const sameSite = (a, b) => {
    const x = new URL(a).hostname.replace(/^www\./, '');
    const y = new URL(b).hostname.replace(/^www\./, '');
    return x === y;
};
/** Normalised metadata: { url, title, description, siteName, image, video, favicon } */
export const fetchLinkMetadata = async (link, { timeout = DEFAULT_TIMEOUT, headers } = {}) => {
    const url = URL_PROTOCOL_REGEX.test(link) ? link : 'https://' + link;
    await assertPublicUrl(url);
    const lib = await loadLinkPreviewJs();
    const getter = lib?.getLinkPreview ?? lib?.default?.getLinkPreview;
    if (getter) {
        const info = await getter(url, {
            timeout,
            headers: { ...DEFAULT_HEADERS, ...headers },
            followRedirects: 'manual',
            handleRedirects: (base, forwarded) => sameSite(base, forwarded)
        });
        return {
            url: info.url,
            title: info.title,
            description: info.description,
            siteName: info.siteName,
            image: info.images?.[0],
            video: info.videos?.[0]?.url,
            favicon: info.favicons?.[0]
        };
    }
    const info = await getBuiltinLinkPreview(url, timeout, (target, init) => safeFetch(target, { timeout, headers: { ...init?.headers, ...headers } }));
    return { url: info.url, title: info.title, description: info.description, image: info.image, video: info.video, favicon: info.favicon };
};
// ───────────────────────────── Builder ─────────────────────────────
/**
 * Builds the `linkPreview` object understood by sendMessage({ text, linkPreview }).
 * Anything passed in `custom` (title, description, thumbnail, favicon ...) overrides the scraped value.
 */
export const buildLinkPreview = async (link, custom = {}, opts = {}) => {
    const { timeout = DEFAULT_TIMEOUT, headers, upload, logger, newsletter = false } = opts;
    const hasAll = custom.title && custom.thumbnail !== undefined;
    let meta = {};
    if (!hasAll) {
        try {
            meta = await fetchLinkMetadata(link, { timeout, headers });
        }
        catch (error) {
            if (!custom.title)
                throw error;
            logger?.debug({ err: error?.message }, 'metadata fetch failed, using custom data');
        }
    }
    const canonical = custom.canonicalUrl ?? meta.url ?? link;
    const title = custom.title ?? meta.title;
    if (!title)
        return undefined;
    const urlInfo = {
        'canonical-url': canonical,
        'matched-text': custom.matchedText ?? link,
        title,
        description: custom.description ?? meta.description,
        originalThumbnailUrl: typeof custom.thumbnail === 'string' ? custom.thumbnail : meta.image,
        'preview-type': custom.previewType ?? (meta.video ? 1 : 0)
    };
    const imageSource = custom.thumbnail ?? meta.image;
    if (imageSource) {
        try {
            const raw = await loadImageBuffer(imageSource, { timeout, headers, credentialOrigin: originOf(link) });
            const thumb = await makeAdaptiveThumbnail(raw, {
                maxSide: custom.thumbnailSize ?? (newsletter ? NEWSLETTER_THUMB_SIDE : DEFAULT_THUMB_SIDE)
            });
            urlInfo.jpegThumbnail = thumb.buffer;
            urlInfo.thumbnailInfo = { width: thumb.width, height: thumb.height, original: thumb.original, aspect: thumb.aspect };
            // High quality: upload the untouched original, with its real resolution.
            if (upload && !newsletter && custom.highQuality !== false) {
                const { imageMessage } = await prepareWAMessageMedia({ image: raw, jpegThumbnail: thumb.buffer }, { upload, mediaTypeOverride: 'thumbnail-link', options: { timeout } });
                imageMessage.width = thumb.original.width;
                imageMessage.height = thumb.original.height;
                urlInfo.highQualityThumbnail = imageMessage;
            }
        }
        catch (error) {
            logger?.debug({ err: error?.message, url: link }, 'error in generating thumbnail');
        }
    }
    const faviconSource = custom.favicon ?? meta.favicon;
    if (faviconSource && upload && !newsletter) {
        try {
            const raw = await loadImageBuffer(faviconSource, { timeout, headers, credentialOrigin: originOf(link) });
            const { imageMessage } = await prepareWAMessageMedia({ image: raw }, { upload, mediaTypeOverride: 'thumbnail-link', options: { timeout } });
            urlInfo.favicon = imageMessage;
        }
        catch (error) {
            logger?.debug({ err: error?.message }, 'favicon skipped');
        }
    }
    return urlInfo;
};
/**
 * Drop-in `getUrlInfo` used by sendMessage for automatic previews.
 * Returns undefined when the page has no usable title.
 */
export const getUrlInfo = async (text, opts = {}) => {
    const { fetchOpts = {}, uploadImage, logger, thumbnailWidth, newsletter } = opts;
    try {
        return await buildLinkPreview(text, { thumbnailSize: thumbnailWidth }, {
            timeout: fetchOpts.timeout ?? DEFAULT_TIMEOUT,
            headers: fetchOpts.headers,
            upload: uploadImage,
            logger,
            newsletter
        });
    }
    catch (error) {
        if (error?.message?.includes('SSRF') || error?.message?.includes('receive a valid')) {
            logger?.debug({ err: error.message }, 'link preview skipped');
            return undefined;
        }
        throw error;
    }
};
