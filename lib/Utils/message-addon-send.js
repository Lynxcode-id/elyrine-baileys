import { HttpError } from '../Addon/index.js';
import { randomBytes } from 'node:crypto';
import { proto } from '../../WAProto/index.js';
import { jidNormalizedUser } from '../WABinary/index.js';
import { sha256 } from './crypto.js';
import { messageSecretCrypto } from './message-secret-crypto.js';
import { messageAssociationTypes } from '../Types/MessageAssociation.js';
import { normalizeMessageContent } from './messages.js';
import { bytesField, stringField, varintField } from './proto-wire.js';
const { EventResponseType } = proto.Message.EventResponseMessage;
const EVENT_RESPONSES = {
    going: EventResponseType.GOING,
    notGoing: EventResponseType.NOT_GOING,
    maybe: EventResponseType.MAYBE
};
/** Only the fields a key has on the wire; Baileys keys also carry JID alternates */
const toWireKey = ({ remoteJid, fromMe, id, participant }) => ({
    remoteJid,
    fromMe: !!fromMe,
    id,
    ...(participant ? { participant } : {})
});
const encryptAddon = (plaintext, key, messageSecret, { originalSender, addonSender }, useCase) => {
    if (!key.id) {
        throw new HttpError(`${useCase} requires the ID of the message it answers`, { statusCode: 400 });
    }
    const encIv = randomBytes(12);
    const encPayload = messageSecretCrypto.encryptAddon(plaintext, messageSecret, encIv, key.id, { originalSender: jidNormalizedUser(originalSender), addonSender: jidNormalizedUser(addonSender) }, useCase);
    return { encPayload, encIv };
};
/**
 * Build an encrypted poll vote. `sendMessage` with `pollVote` does this for you, and
 * finds the poll's secret and the JIDs.
 */
export const buildPollVoteMessage = ({ key, selectedOptions }, messageSecret, jids) => {
    if (!Array.isArray(selectedOptions)) {
        throw new HttpError('pollVote.selectedOptions must be an array; pass an empty one to remove the vote', {
            statusCode: 400
        });
    }
    const hashes = new Map();
    for (const option of selectedOptions) {
        if (typeof option === 'string' ? !option : option?.length !== 32) {
            throw new HttpError('Each poll vote option must be an option name or its 32 byte hash', { statusCode: 400 });
        }
        const hash = typeof option === 'string' ? sha256(Buffer.from(option)) : option;
        hashes.set(Buffer.from(hash).toString('base64'), hash);
    }
    const plaintext = proto.Message.PollVoteMessage.encode({ selectedOptions: [...hashes.values()] }).finish();
    return {
        pollUpdateMessage: {
            pollCreationMessageKey: toWireKey(key),
            vote: encryptAddon(plaintext, key, messageSecret, jids, 'Poll Vote'),
            senderTimestampMs: Date.now()
        }
    };
};
/**
 * Build an encrypted answer to an event. `sendMessage` with `eventResponse` does this
 * for you, and finds the event's secret and the JIDs.
 */
export const buildEventResponseMessage = ({ key, response, extraGuestCount }, messageSecret, jids) => {
    if (!Object.prototype.hasOwnProperty.call(EVENT_RESPONSES, response)) {
        throw new HttpError('eventResponse.response must be going, notGoing or maybe', { statusCode: 400 });
    }
    if (extraGuestCount !== undefined && (!Number.isInteger(extraGuestCount) || extraGuestCount < 0)) {
        throw new HttpError('eventResponse.extraGuestCount must be a whole number, 0 or more', { statusCode: 400 });
    }
    const plaintext = proto.Message.EventResponseMessage.encode({
        response: EVENT_RESPONSES[response],
        timestampMs: Date.now(),
        extraGuestCount
    }).finish();
    return {
        encEventResponseMessage: {
            eventCreationMessageKey: toWireKey(key),
            ...encryptAddon(plaintext, key, messageSecret, jids, 'Event Response')
        }
    };
};
/**
 * The `<meta>` attributes of a vote or an event answer. Read from the message itself, so
 * a retry that resends the stored message is marked like the first send.
 */
export const getAddonMetaAttrs = (message) => {
    const content = normalizeMessageContent(message);
    if (content?.pollUpdateMessage?.vote) {
        // WA Web only sends content_type for statuses (WAWebSendMsgMetaNode), phones send it for every vote
        return { polltype: 'vote', content_type: 'add_on' };
    }
    return content?.encEventResponseMessage ? { event_type: 'response' } : undefined;
};
/** Normalises a stored `messageContextInfo.messageSecret` (bytes, base64 string or JSON Buffer) to bytes */
export const toMessageSecretBytes = (secret) => {
    if (!secret)
        return undefined;
    if (secret instanceof Uint8Array)
        return secret;
    if (typeof secret === 'string')
        return Buffer.from(secret, 'base64');
    if (secret.type === 'Buffer' && Array.isArray(secret.data))
        return Uint8Array.from(secret.data);
    return undefined;
};
/** `messageContextInfo.messageSecret` of a stored message, looking through futureproof wrappers */
export const getMessageSecret = (message) => toMessageSecretBytes(message?.messageContextInfo?.messageSecret ?? normalizeMessageContent(message)?.messageContextInfo?.messageSecret);

/** Types of secretEncryptedMessage (WAProto may predate some of them) */
export const SECRET_ENC_TYPE = { EVENT_EDIT: 1, MESSAGE_EDIT: 2, MESSAGE_SCHEDULE: 3, POLL_EDIT: 4, POLL_ADD_OPTION: 5 };
/** Message field number of `pollAddOptionMessage`, newer than the bundled WAProto */
const POLL_ADD_OPTION_MESSAGE_FIELD = 121;
export const encodePollAddOptionMessage = ({ pollCreationMessageKey, addOption, metadata }) => {
    const parts = [];
    if (pollCreationMessageKey) {
        parts.push(bytesField(1, proto.MessageKey.encode(pollCreationMessageKey).finish()));
    }
    if (addOption) {
        const option = [];
        if (addOption.optionName !== undefined)
            option.push(stringField(1, addOption.optionName));
        if (addOption.optionHash !== undefined)
            option.push(stringField(2, addOption.optionHash));
        if (addOption.optionDatetime !== undefined)
            option.push(varintField(3, addOption.optionDatetime));
        parts.push(bytesField(2, Buffer.concat(option)));
    }
    if (metadata) {
        const meta = [];
        if (metadata.pollNameHash)
            meta.push(bytesField(1, metadata.pollNameHash));
        if (metadata.lastEditStanzaId !== undefined)
            meta.push(stringField(2, metadata.lastEditStanzaId));
        parts.push(bytesField(3, Buffer.concat(meta)));
    }
    return Buffer.concat(parts);
};
/** Encrypted add-option addon for an existing poll, encrypted under the poll's message secret */
export const buildPollAddOptionMessage = (key, optionName, messageSecret, originalSender, addonSender) => {
    if (!key.id) {
        throw new HttpError('Poll add-option requires the poll message ID', { statusCode: 400 });
    }
    if (!optionName) {
        throw new HttpError('Poll add-option requires an option name', { statusCode: 400 });
    }
    const wireKey = toWireKey(key);
    const plaintext = bytesField(POLL_ADD_OPTION_MESSAGE_FIELD, encodePollAddOptionMessage({ pollCreationMessageKey: wireKey, addOption: { optionName } }));
    const { encPayload, encIv } = encryptAddon(plaintext, key, messageSecret, { originalSender, addonSender }, 'Poll Add Option');
    return {
        secretEncryptedMessage: {
            targetMessageKey: wireKey,
            secretEncType: SECRET_ENC_TYPE.POLL_ADD_OPTION,
            encPayload,
            encIv
        },
        messageContextInfo: {
            messageSecret: randomBytes(32),
            messageAssociation: {
                associationType: messageAssociationTypes.POLL_ADD_OPTION,
                parentMessageKey: wireKey
            }
        }
    };
};
/** The `<meta>` attributes of an add-option stanza, derived from the message so a retry keeps them */
export const getPollAddOptionMetaAttrs = (message) => {
    const content = normalizeMessageContent(message);
    if (Number(content?.secretEncryptedMessage?.secretEncType) !== SECRET_ENC_TYPE.POLL_ADD_OPTION) {
        return undefined;
    }
    return { message_association_type: 'poll_add_option', polltype: 'add_option' };
};
