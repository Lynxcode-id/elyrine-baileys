import type { proto } from '../../WAProto/index.js';
import type { WAMessage } from '../Types/index.js';
export declare const GROUP_HISTORY_MIMETYPE: string;
export declare const GROUP_HISTORY_MESSAGE_COUNT_LIMIT: number;
export declare const GROUP_HISTORY_TIME_LIMIT_SECONDS: number;
export declare const GROUP_HISTORY_BUNDLE_TIME_LIMIT_SECONDS: number;
export declare const isGroupHistoryReceiver: (metadata: proto.Message.IMessageHistoryMetadata | null | undefined, meIds: (string | undefined | null)[]) => boolean;
export declare const isGroupHistoryShareableMessage: (msg: WAMessage) => boolean;
export declare const selectGroupHistoryMessages: (groupJid: string, messages: WAMessage[], options?: {
    now?: number;
    limit?: number;
    timeLimitSeconds?: number;
}) => WAMessage[];
export type SendGroupHistoryOptions = {
    limit?: number;
    timeLimitSeconds?: number;
    sendNotice?: boolean;
    pinnedMessages?: WAMessage[];
    commentMessages?: WAMessage[];
    themeMessage?: WAMessage;
    pollAddOptionMessages?: WAMessage[];
    mediaUploadTimeoutMs?: number;
};
export type SendGroupHistoryResult = {
    bundle: WAMessage;
    notice?: WAMessage;
    noticeError?: Error;
    sharedMessageKeys: proto.IMessageKey[];
};
