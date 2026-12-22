export declare const buildPollVoteMessage: (content: { key: any; selectedOptions: (string | Uint8Array)[] }, messageSecret: Uint8Array, jids: { originalSender: string; addonSender: string }) => any;
export declare const buildEventResponseMessage: (content: { key: any; response: 'going' | 'notGoing' | 'maybe'; extraGuestCount?: number }, messageSecret: Uint8Array, jids: { originalSender: string; addonSender: string }) => any;
export declare const getAddonMetaAttrs: (message: any) => Record<string, string> | undefined;
export declare const toMessageSecretBytes: (secret: any) => Uint8Array | undefined;
export declare const getMessageSecret: (message: any) => Uint8Array | undefined;
