export declare const USERNAME_MIN_LENGTH = 3;
export declare const USERNAME_MAX_LENGTH = 35;
export declare const USERNAME_PIN_LENGTH = 4;
export type UsernameValidationErrorType = 'INVALID_CHARACTER' | 'INVALID_LENGTH' | 'INVALID_NO_LETTERS' | 'INVALID_PERIODS' | 'INVALID_DOMAIN_SUFFIX' | 'INVALID_WWW_PREFIX' | 'INVALID_WORD';
export declare const UsernameValidationError: Record<UsernameValidationErrorType, UsernameValidationErrorType>;
export declare const stripUsernamePrefix: (username: string) => string;
export declare const displayUsername: (username: string) => string;
export declare const validateUsername: (username: string) => {
    isValid: boolean;
    errorType?: UsernameValidationErrorType;
};
export declare const isUsernamePin: (pin: string) => boolean;
export declare const isUsernameKey: (key: string) => boolean;
export declare const normalizeUsername: (username: string) => string;
export declare const getMessageKeyUsernames: (key: any) => { id?: string | null; username?: string | null }[];
export declare const getGroupMetadataUsernames: (metadata: any) => { id?: string | null; username?: string | null }[];
export declare enum UsernameErrorCode {
    NOT_AVAILABLE = 40601,
    SET_OVER_LIMIT = 40602,
    CHANGE_BLOCKED = 40603,
    KEY_REQUESTOR_RATE_LIMITED = 42901,
    KEY_REQUESTEE_RATE_LIMITED = 42902
}
