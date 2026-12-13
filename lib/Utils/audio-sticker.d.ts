import type { proto } from '../../WAProto/index.js';
export type AudioStickerSource = string | URL | Buffer | Uint8Array | import('stream').Readable | proto.IMessage | { message?: proto.IMessage };
export type AudioStickerContent = {
    /** an existing sticker (media, URL, or a sticker message) */
    sticker?: AudioStickerSource;
    /** an image, converted to a 512x512 WebP sticker (needs sharp or @napi-rs/image) */
    image?: AudioStickerSource;
    /** a video, converted to an animated WebP sticker; its sound is used unless `audio` is given (needs ffmpeg) */
    video?: AudioStickerSource;
    quoted?: AudioStickerSource;
    reply?: AudioStickerSource;
    audio?: AudioStickerSource;
    audioUrl?: AudioStickerSource;
    stickerOptions?: Record<string, unknown> & { mimetype?: string; width?: number; height?: number };
    audioOptions?: Record<string, unknown>;
};
export function buildAudioStickerMessage(stickerMessage: any, audioMessage: any, options?: { messageSecret?: Uint8Array }): {
    messageContextInfo: { messageSecret: Uint8Array };
    audioStickerMessage: { message: { stickerMessage: any } };
};
export function prepareAudioStickerMessage(input: AudioStickerContent, options?: any): Promise<ReturnType<typeof buildAudioStickerMessage>>;
