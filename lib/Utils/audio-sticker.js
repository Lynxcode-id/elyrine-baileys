import { FFMPEG_VIDEO_FORMATS } from './messages-media.js';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { URL } from 'node:url';
import { proto } from '../../WAProto/index.js';
import { HttpError } from '../Addon/index.js';
import { downloadContentFromMessage, getImageProcessingLibrary, getStream, toBuffer } from './messages-media.js';
import { normalizeMessageContent, prepareWAMessageMedia } from './messages.js';
const STICKER_SIZE = 512;
const MAX_DOWNLOAD_BYTES = 64 * 1024 * 1024;
const STICKER_MIMETYPES = new Set(['image/webp', 'application/was']);
const isBinary = value => Buffer.isBuffer(value) || value instanceof Uint8Array;
const isStream = value => !!value && typeof value === 'object' && typeof value.pipe === 'function';
const isMessageLike = value => !!value && typeof value === 'object' && !isBinary(value) && !isStream(value) && !(value instanceof URL);
/** string / URL / Buffer / stream -> the `{ url }` or raw form `prepareWAMessageMedia` takes */
const mediaInput = value => {
    if (value instanceof URL) {
        return { url: value.href };
    }
    if (typeof value === 'string') {
        return { url: value };
    }
    return value;
};
const withMediaDomainInfo = message => {
    if (!message?.mediaKey) {
        return message;
    }
    message.contextInfo = {
        ...(message.contextInfo || {}),
        mediaDomainInfo: {
            mediaKeyDomain: proto.MediaKeyDomain.MEDIA_KEY_DOMAIN_E2EE,
            e2EeMediaKey: message.mediaKey
        }
    };
    return message;
};
const messageContent = value => {
    if (!isMessageLike(value)) {
        return undefined;
    }
    const message = value.message ?? value;
    if (!message || typeof message !== 'object' || isBinary(message) || isStream(message)) {
        return undefined;
    }
    return normalizeMessageContent(message);
};
const mediaField = (value, field) => {
    const content = messageContent(value);
    return content && typeof content === 'object' ? content[field] : undefined;
};
const hasRemoteMedia = message => !!message?.mediaKey && !!(message.directPath || message.url);
const downloadMessageMedia = async (message, type, options) => {
    if (!hasRemoteMedia(message)) {
        throw new HttpError(`quoted ${type} has no mediaKey/url; pass the media itself instead`, { statusCode: 400 });
    }
    const stream = await downloadContentFromMessage(message, type, { options: options.options ?? {} });
    const buffer = await toBuffer(stream);
    if (buffer.length > MAX_DOWNLOAD_BYTES) {
        throw new HttpError(`${type} is larger than ${MAX_DOWNLOAD_BYTES} bytes`, { statusCode: 413 });
    }
    return buffer;
};
const reuseSticker = stickerMessage => {
    if (!hasRemoteMedia(stickerMessage)) {
        throw new HttpError('quoted sticker has no mediaKey/url; pass the sticker media itself instead', { statusCode: 400 });
    }
    return { ...stickerMessage, stickerSentTs: stickerMessage.stickerSentTs ?? Date.now() };
};
const reusableAudio = audioMessage => {
    if (!hasRemoteMedia(audioMessage)) {
        return undefined;
    }
    return { ...audioMessage, ptt: false, viewOnce: false };
};
const directMedia = (value, mimetype) => isMessageLike(value) &&
    value.mediaKey &&
    (value.url || value.directPath) &&
    (!mimetype || String(value.mimetype ?? '').toLowerCase().startsWith(mimetype))
    ? value
    : undefined;
const directSticker = value => isMessageLike(value) &&
    value.mediaKey &&
    (value.url || value.directPath) &&
    STICKER_MIMETYPES.has(String(value.mimetype ?? 'image/webp').toLowerCase())
    ? value
    : undefined;
const quotedAudioOf = value => directMedia(value, 'audio/') ??
    mediaField(value, 'audioMessage') ??
    mediaField(value, 'stickerMessage')?.audioMessage;
const readInput = async (input) => {
    if (isBinary(input)) {
        return Buffer.from(input);
    }
    const { stream } = await getStream(mediaInput(input));
    return toBuffer(stream);
};
/** Runs ffmpeg over a temp file and returns what it wrote; ffmpeg has to be installed. */
const runFfmpeg = async (input, inputExt, args, outputExt) => {
    const dir = await mkdtemp(join(tmpdir(), 'elyrine-st-'));
    try {
        const inFile = join(dir, `in.${inputExt}`);
        const outFile = join(dir, `out.${outputExt}`);
        await writeFile(inFile, input);
        const child = spawn('ffmpeg', ['-y', '-v', 'error', '-nostdin', '-protocol_whitelist', 'file', '-format_whitelist', FFMPEG_VIDEO_FORMATS, '-i', `file:${inFile}`, ...args, outFile], { stdio: ['ignore', 'ignore', 'pipe'], timeout: 180000, killSignal: 'SIGKILL' });
        const stderr = [];
        child.stderr.on('data', chunk => stderr.push(chunk));
        const code = await new Promise((resolve, reject) => {
            child.once('error', err => reject(new HttpError(`ffmpeg is required for this conversion: ${err.message}`, { statusCode: 500 })));
            child.once('close', resolve);
        });
        if (code !== 0) {
            throw new HttpError(`ffmpeg failed (${code}): ${Buffer.concat(stderr).toString().slice(0, 300)}`, { statusCode: 500 });
        }
        return await readFile(outFile);
    }
    finally {
        await rm(dir, { recursive: true, force: true }).catch(() => { });
    }
};
/** Image (or animated image) -> 512x512 WebP sticker, using sharp or @napi-rs/image. */
const imageToWebp = async (input) => {
    const buffer = await readInput(input);
    const lib = await getImageProcessingLibrary();
    if ('sharp' in lib && lib.sharp?.default) {
        const out = await lib.sharp.default(buffer, { animated: true })
            .resize(STICKER_SIZE, STICKER_SIZE, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
            .webp({ quality: 80 })
            .toBuffer();
        return out;
    }
    if ('image' in lib && lib.image?.Transformer) {
        return new lib.image.Transformer(buffer)
            .resize(STICKER_SIZE, STICKER_SIZE)
            .webp(80);
    }
    throw new HttpError('No image processing library (sharp or @napi-rs/image) available for converting an image to a WebP sticker.', { statusCode: 500 });
};
/** Video -> animated 512x512 WebP sticker (max 8 s, looped). Needs ffmpeg. */
const videoToWebp = async (input) => {
    const buffer = await readInput(input);
    return runFfmpeg(buffer, 'mp4', [
        '-t', '8', '-an', '-vcodec', 'libwebp', '-loop', '0', '-preset', 'default', '-fps_mode', 'vfr',
        '-vf', `fps=15,scale=${STICKER_SIZE}:${STICKER_SIZE}:force_original_aspect_ratio=decrease,pad=${STICKER_SIZE}:${STICKER_SIZE}:-1:-1:color=0x00000000,format=rgba`,
        '-lossless', '0', '-q:v', '60'
    ], 'webp');
};
/** The sound of a video as AAC in an MP4 container. Needs ffmpeg. */
const videoToAudio = async (input) => {
    const buffer = await readInput(input);
    return runFfmpeg(buffer, 'mp4', ['-vn', '-c:a', 'aac', '-b:a', '96k', '-t', '30'], 'm4a');
};
export const buildAudioStickerMessage = (stickerMessage, audioMessage, options = {}) => {
    if (!stickerMessage || !audioMessage) {
        throw new HttpError('buildAudioStickerMessage needs stickerMessage and audioMessage', { statusCode: 400 });
    }
    const sticker = {
        ...stickerMessage,
        emojis: stickerMessage.emojis ?? '🔊',
        audioMessage: withMediaDomainInfo(audioMessage)
    };
    withMediaDomainInfo(sticker);
    return {
        messageContextInfo: {
            messageSecret: options.messageSecret || randomBytes(32)
        },
        audioStickerMessage: {
            message: { stickerMessage: sticker }
        }
    };
};
/**
 * Builds the `audioStickerMessage` content for `sendStAudioMessage`.
 * `content`: exactly one of `{ sticker | image | video }`, the sound as `{ audio | audioUrl }` (or taken from
 * `quoted` / `reply`, or from the video), plus `stickerOptions` / `audioOptions`.
 */
export const prepareAudioStickerMessage = async (input, options = {}) => {
    const content = { ...input };
    const quoted = content.quoted ?? content.reply;
    if (quoted != null) {
        const inner = messageContent(quoted) ?? {};
        if (content.sticker == null && content.image == null && content.video == null) {
            if (inner.stickerMessage) {
                content.sticker = quoted;
            }
            else if (inner.imageMessage) {
                content.image = quoted;
            }
            else if (inner.videoMessage) {
                content.video = quoted;
            }
        }
        if (content.audio == null && content.audioUrl == null && (inner.audioMessage || inner.stickerMessage?.audioMessage)) {
            content.audio = quoted;
        }
    }
    const kinds = ['sticker', 'image', 'video'].filter(kind => content?.[kind] != null);
    if (kinds.length !== 1) {
        throw new HttpError('sendStAudioMessage needs exactly one of { sticker, image, video }', { statusCode: 400 });
    }
    const audioSource = content.audio ?? content.audioUrl;
    const stickerOptions = { ...content.stickerOptions };
    const audioOptions = { ...content.audioOptions };
    stickerOptions.mimetype ||= 'image/webp';
    if (!STICKER_MIMETYPES.has(stickerOptions.mimetype.toLowerCase())) {
        throw new HttpError('audio sticker media must be image/webp or application/was', { statusCode: 400 });
    }
    const kind = kinds[0];
    const source = content[kind];
    let stickerMessage;
    let audioMessage;
    let derivedAudio = audioSource;
    const makeSticker = async (media, extra = {}) => (await prepareWAMessageMedia({ sticker: media, ...stickerOptions, ...extra }, options)).stickerMessage;
    if (kind === 'sticker') {
        const existing = mediaField(source, 'stickerMessage') ?? directSticker(source);
        stickerMessage = existing ? reuseSticker(existing) : await makeSticker(mediaInput(source));
    }
    else if (kind === 'video') {
        const existing = mediaField(source, 'videoMessage');
        const videoBuffer = existing ? await downloadMessageMedia(existing, 'video', options) : undefined;
        const visual = await videoToWebp(videoBuffer ?? source);
        stickerMessage = await makeSticker(visual, { mimetype: 'image/webp', width: STICKER_SIZE, height: STICKER_SIZE, isAnimated: true });
        derivedAudio ?? (derivedAudio = { __video: videoBuffer ?? source });
    }
    else {
        const existing = mediaField(source, 'imageMessage');
        const image = existing ? await downloadMessageMedia(existing, 'image', options) : source;
        stickerMessage = await makeSticker(await imageToWebp(image), { mimetype: 'image/webp' });
    }
    if (derivedAudio == null) {
        const reused = reusableAudio(stickerMessage.audioMessage);
        if (!reused) {
            throw new HttpError('sendStAudioMessage needs { audio }, { audioUrl }, a quoted audio, or a video to take the sound from', { statusCode: 400 });
        }
        audioMessage = reused;
    }
    else {
        const reused = reusableAudio(quotedAudioOf(derivedAudio));
        if (reused) {
            audioMessage = reused;
        }
        else {
            let audio = derivedAudio;
            if (derivedAudio.__video) {
                audio = await videoToAudio(derivedAudio.__video);
            }
            else {
                const videoMessage = mediaField(derivedAudio, 'videoMessage');
                if (videoMessage) {
                    audio = await videoToAudio(await downloadMessageMedia(videoMessage, 'video', options));
                }
            }
            audioMessage = (await prepareWAMessageMedia({
                audio: mediaInput(audio),
                ...audioOptions,
                ptt: false
            }, options)).audioMessage;
        }
    }
    return buildAudioStickerMessage(stickerMessage, audioMessage);
};
