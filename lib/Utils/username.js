/* Elaina Baileys maintained distribution. Upstream notices and license are preserved in LICENSE and NOTICE.md. */
import { isLidUser } from '../WABinary/index.js';
export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 35;
export const USERNAME_PIN_LENGTH = 4;
const LETTERS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
const DIGITS = '0123456789';
const LETTER_SET = new Set(LETTERS.split(''));
const ALLOWED_SET = new Set([...LETTERS.split(''), ...DIGITS.split(''), '_', '.']);
const RESERVED_SUFFIXES = ['.com', '.org', '.net', '.int', '.edu', '.gov', '.mil', '.arpa', '.html', '.htm', '.txt', '.xml'];
const RESERVED_WORDS = ['whatsapp', 'instagram', 'facebook', 'oculus'];
const PIN_PATTERN = /^[0-9]{4}$/;
export const UsernameValidationError = {
    INVALID_CHARACTER: 'INVALID_CHARACTER',
    INVALID_LENGTH: 'INVALID_LENGTH',
    INVALID_NO_LETTERS: 'INVALID_NO_LETTERS',
    INVALID_PERIODS: 'INVALID_PERIODS',
    INVALID_DOMAIN_SUFFIX: 'INVALID_DOMAIN_SUFFIX',
    INVALID_WWW_PREFIX: 'INVALID_WWW_PREFIX',
    INVALID_WORD: 'INVALID_WORD'
};
export const stripUsernamePrefix = (username) => {
    return typeof username === 'string' && username.startsWith('@') ? username.slice(1) : username;
};
export const displayUsername = (username) => {
    return '@' + stripUsernamePrefix(username);
};
export const validateUsername = (username) => {
    const value = stripUsernamePrefix(username);
    if (typeof value !== 'string') {
        return { isValid: false, errorType: UsernameValidationError.INVALID_CHARACTER };
    }
    const characters = Array.from(value);
    if (!characters.every(character => ALLOWED_SET.has(character))) {
        return { isValid: false, errorType: UsernameValidationError.INVALID_CHARACTER };
    }
    if (value.length < USERNAME_MIN_LENGTH || value.length > USERNAME_MAX_LENGTH) {
        return { isValid: false, errorType: UsernameValidationError.INVALID_LENGTH };
    }
    if (!characters.some(character => LETTER_SET.has(character))) {
        return { isValid: false, errorType: UsernameValidationError.INVALID_NO_LETTERS };
    }
    if (value.startsWith('.') || value.endsWith('.') || value.includes('..')) {
        return { isValid: false, errorType: UsernameValidationError.INVALID_PERIODS };
    }
    const lowered = value.toLowerCase();
    if (lowered.startsWith('www.')) {
        return { isValid: false, errorType: UsernameValidationError.INVALID_WWW_PREFIX };
    }
    if (RESERVED_SUFFIXES.some(suffix => lowered.endsWith(suffix))) {
        return { isValid: false, errorType: UsernameValidationError.INVALID_DOMAIN_SUFFIX };
    }
    if (RESERVED_WORDS.some(word => lowered.includes(word))) {
        return { isValid: false, errorType: UsernameValidationError.INVALID_WORD };
    }
    return { isValid: true };
};
export const isUsernamePin = (pin) => {
    return typeof pin === 'string' && PIN_PATTERN.test(pin);
};
// Default of the username_key_regex AB prop (WAWebUsernameTypes.isUsernameKey)
const USERNAME_KEY_REGEX = /^([0-9]{4}|[A-Z0-9]{6})$/;
/** Whether a string has the shape of a username key (the optional PIN others need to find you by username) */
export const isUsernameKey = (key) => typeof key === 'string' && USERNAME_KEY_REGEX.test(key);
/** Usernames are shown as `@name` but sent and received without the `@` (WAWebUsernameTypes.asUsername) */
export const normalizeUsername = (username) => (typeof username === 'string' && username.startsWith('@') ? username.slice(1) : username);
const preferLid = (jid, alt) => (isLidUser(alt ?? undefined) ? alt : jid);
/** Usernames a message key carries, keyed by the LID when the key has one */
export const getMessageKeyUsernames = (key) => [
    { id: preferLid(key.remoteJid, key.remoteJidAlt), username: key.remoteJidUsername },
    { id: preferLid(key.participant, key.participantAlt), username: key.participantUsername }
];
/** Usernames in group metadata: creator, subject and description owners, and participants (WAWebLidMappingUsernameLearnUtils) */
export const getGroupMetadataUsernames = (metadata) => [
    { id: metadata.owner, username: metadata.ownerUsername },
    { id: metadata.subjectOwner, username: metadata.subjectOwnerUsername },
    { id: metadata.descOwner, username: metadata.descOwnerUsername },
    ...(metadata.participants || []).map(({ id, lid, username }) => ({ id: preferLid(id, lid), username }))
];
/**
 * Codes WhatsApp sends when a username or username key request fails (WAWebUsernameErrorUtils).
 * They are put on the thrown error as `output.statusCode`.
 */
export var UsernameErrorCode;
(function (UsernameErrorCode) {
    UsernameErrorCode[UsernameErrorCode["NOT_AVAILABLE"] = 40601] = "NOT_AVAILABLE";
    UsernameErrorCode[UsernameErrorCode["SET_OVER_LIMIT"] = 40602] = "SET_OVER_LIMIT";
    UsernameErrorCode[UsernameErrorCode["CHANGE_BLOCKED"] = 40603] = "CHANGE_BLOCKED";
    UsernameErrorCode[UsernameErrorCode["KEY_REQUESTOR_RATE_LIMITED"] = 42901] = "KEY_REQUESTOR_RATE_LIMITED";
    UsernameErrorCode[UsernameErrorCode["KEY_REQUESTEE_RATE_LIMITED"] = 42902] = "KEY_REQUESTEE_RATE_LIMITED";
})(UsernameErrorCode || (UsernameErrorCode = {}));
