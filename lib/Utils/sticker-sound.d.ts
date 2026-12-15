import type { WAMediaUpload, WAMessageContent } from '../Types/index.js'
export declare const canCarryStickerSound: (jid: string | undefined) => boolean
export declare const readStickerSound: (
	sound: WAMediaUpload,
	opts?: any
) => Promise<{ audio: Buffer; mimetype: string; seconds: number }>
export declare const wrapSoundSticker: (content: WAMessageContent) => WAMessageContent
