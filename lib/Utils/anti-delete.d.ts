import { proto } from '../../WAProto/index.js';
export interface StoredMessage {
    message: proto.IWebMessageInfo;
    storedAt: number;
    isDeleted: boolean;
    deletedAt?: number;
    deletedBy?: string;
}
export interface DeletedMessageInfo {
    originalMessage: proto.IWebMessageInfo;
    key: proto.IMessageKey;
    deletedAt: number;
    deletedBy?: string;
    isRevokedBySender: boolean;
}
export interface MessageStoreOptions {
    maxMessagesPerChat?: number;
    /** ms a stored message is kept (default 24h) */
    ttl?: number;
    /** ms between cleanups (default 1h) */
    cleanupInterval?: number;
}
export class MessageStore {
    constructor(options?: MessageStoreOptions);
    startCleanup(): void;
    stopCleanup(): void;
    cleanup(): void;
    storeMessage(message: proto.IWebMessageInfo): void;
    storeMessages(messages: proto.IWebMessageInfo[]): void;
    getMessage(key: proto.IMessageKey): StoredMessage | undefined;
    getOriginalMessage(key: proto.IMessageKey): proto.IWebMessageInfo | undefined;
    markAsDeleted(key: proto.IMessageKey, deletedBy?: string): DeletedMessageInfo | null;
    getDeletedMessage(key: proto.IMessageKey): DeletedMessageInfo | undefined;
    getAllDeletedMessages(): DeletedMessageInfo[];
    getDeletedMessagesByChat(chatId: string): DeletedMessageInfo[];
    getChatMessages(chatId: string): proto.IWebMessageInfo[];
    getChatIds(): string[];
    getStats(): { totalChats: number; totalMessages: number; totalDeleted: number };
    clear(): void;
    clearChat(chatId: string): void;
    getAllMessages(): Record<string, proto.IWebMessageInfo[]>;
}
export function isDeleteMessage(message: proto.IWebMessageInfo): boolean;
export function getDeletedMessageKey(message: proto.IWebMessageInfo): proto.IMessageKey | null;
export function createAntiDeleteHandler(store: MessageStore, onDelete?: (info: DeletedMessageInfo) => void): (updates: any[]) => DeletedMessageInfo[];
export function createAntiDeleteUpsertHandler(store: MessageStore, onDelete?: (info: DeletedMessageInfo) => void): (upsert: { messages: proto.IWebMessageInfo[] }) => DeletedMessageInfo[];
export function createMessageStoreHandler(store: MessageStore): (upsert: { messages: proto.IWebMessageInfo[] }) => void;
declare const _default: {
    MessageStore: typeof MessageStore;
    isDeleteMessage: typeof isDeleteMessage;
    getDeletedMessageKey: typeof getDeletedMessageKey;
    createAntiDeleteHandler: typeof createAntiDeleteHandler;
    createAntiDeleteUpsertHandler: typeof createAntiDeleteUpsertHandler;
    createMessageStoreHandler: typeof createMessageStoreHandler;
};
export default _default;
