export declare const buildPollVoteMessage: (content: { key: any; selectedOptions: (string | Uint8Array)[] }, messageSecret: Uint8Array, jids: { originalSender: string; addonSender: string }) => any;
export declare const buildEventResponseMessage: (content: { key: any; response: 'going' | 'notGoing' | 'maybe'; extraGuestCount?: number }, messageSecret: Uint8Array, jids: { originalSender: string; addonSender: string }) => any;
export declare const getAddonMetaAttrs: (message: any) => Record<string, string> | undefined;
export declare const toMessageSecretBytes: (secret: any) => Uint8Array | undefined;
export declare const getMessageSecret: (message: any) => Uint8Array | undefined;
export declare const SECRET_ENC_TYPE: { EVENT_EDIT: 1; MESSAGE_EDIT: 2; MESSAGE_SCHEDULE: 3; POLL_EDIT: 4; POLL_ADD_OPTION: 5 };
export declare const encodePollAddOptionMessage: (input: any) => Buffer;
export declare const buildPollAddOptionMessage: (key: any, optionName: string, messageSecret: Uint8Array, originalSender: string, addonSender: string) => any;
export declare const getPollAddOptionMetaAttrs: (message: any) => Record<string, string> | undefined;
