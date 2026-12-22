export function makeSocket(config: any): {
    type: string;
    ws: WebSocketClient;
    ev: {
        process(handler: any): () => void;
        emit(event: any, evData: any): any;
        isBuffering(): boolean;
        buffer: () => void;
        flush: () => boolean;
        createBufferedFunction(work: any): (...args: any[]) => Promise<any>;
        on: (...args: any[]) => any;
        off: (...args: any[]) => any;
        removeAllListeners: (...args: any[]) => any;
        destroy(): void;
    };
    authState: {
        creds: any;
        keys: {
            get: (type: any, ids: any) => Promise<any>;
            set: (data: any) => Promise<void>;
            isInTransaction: () => boolean;
            transaction: (work: any, key: any) => Promise<any>;
            disposeTransactionStorage: () => void;
        };
    };
    signalRepository: any;
    readonly user: any;
    generateMessageTag: () => string;
    query: (node: any, timeoutMs: any) => Promise<any>;
    waitForMessage: (msgId: any, timeoutMs?: any) => Promise<any>;
    waitForSocketOpen: () => Promise<void>;
    sendRawMessage: (data: any) => Promise<void>;
    sendNode: (frame: any) => Promise<void>;
    logout: (msg: any) => Promise<void>;
    end: (error: any) => Promise<void>;
    /** Connects (for sockets created with `autoConnect: false`). Resolves once logged in. */
    connect: () => Promise<void>;
    /** Closes the connection but keeps the socket; `connect()` can start a new one. */
    disconnect: (error?: Error) => Promise<void>;
    /** Releases the socket for good. */
    destroy: (error?: Error) => Promise<void>;
    getStatus: () => 'idle' | 'connecting' | 'open' | 'closing' | 'reconnecting' | 'closed' | 'destroyed';
    readonly status: 'idle' | 'connecting' | 'open' | 'closing' | 'reconnecting' | 'closed' | 'destroyed';
    registerSocketEndHandler: (handler: any) => void;
    registerConnectionEndHandler: (handler: any) => void;
    onUnexpectedError: (err: any, msg: any) => void;
    uploadPreKeys: (count?: number) => Promise<void>;
    uploadPreKeysToServerIfRequired: () => Promise<void>;
    digestKeyBundle: () => Promise<void>;
    rotateSignedPreKey: () => Promise<void>;
    requestPairingCode: (phoneNumber: any, customPairingCode: any) => Promise<any>;
    updateServerTimeOffset: ({ attrs }: {
        attrs: any;
    }) => void;
    sendUnifiedSession: () => Promise<void>;
    wamBuffer: BinaryInfo;
    /** Waits for the connection to WA to reach a state */
    waitForConnectionUpdate: (check: any, timeoutMs: any) => Promise<void>;
    sendWAMBuffer: (wamBuffer: any) => Promise<any>;
    executeUSyncQuery: (usyncQuery: any) => Promise<any>;
    onWhatsApp: (...phoneNumber: any[]) => Promise<any>;
    onWhatsAppUsername: (...usernames: (string | { username: string; pin?: string | number; usernameKey?: string | number })[]) => Promise<{ jid: string; exists: boolean }[]>;
    getUsernames: (...jids: (string | string[])[]) => Promise<{ jid: string; username: string }[]>;
    getLIDForUsername: (username: string) => Promise<string | null>;
    getUsernameForLID: (lid: string) => Promise<string | null>;
    /** your own username, its state and username key (`null` when you have none) */
    getUsername: () => Promise<{ username: string | null; state: 'ACTIVE' | 'RESERVED' | null; key: string | null }>;
    setUsername: (username: string) => Promise<any>;
    removeUsername: () => Promise<any>;
    checkUsernameAvailability: (username: string) => Promise<{ available: boolean; suggestions: string[] }>;
    setUsernameKey: (key: string | number) => Promise<any>;
    removeUsernameKey: () => Promise<any>;
    resolveUsername: (username: string, key?: string | number) => Promise<any>;
    fetchUsernames: (...jids: string[]) => Promise<{ id: string; username: string | null }[]>;
    cancelPairingCode: () => boolean;
    fetchAccountReachoutTimelock: () => Promise<{
        isActive: boolean;
        timeEnforcementEnds: Date | undefined;
        enforcementType: any;
    }>;
    fetchNewChatMessageCap: () => Promise<any>;
};
import { WebSocketClient } from './Client/index.js';
import { BinaryInfo } from '../WAM/BinaryInfo.js';
