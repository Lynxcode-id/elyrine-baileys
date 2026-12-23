export declare const buildAckCacheKey: (node: any, errorCode?: number | string) => string | undefined;
export declare const createAckSender: (options: {
    send: (node: any, errorCode?: number | string) => Promise<void>;
    onSkip?: (node: any, errorCode?: number | string) => void;
    ttl?: number;
}) => (node: any, errorCode?: number | string) => Promise<void>;
