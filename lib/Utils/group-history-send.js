/*
 * Shared group history, sending side (Baileys 7.3.1): bundle recent messages of a group,
 * upload them encrypted, and send the bundle only to the chosen members.
 */
import { randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { proto } from '../../WAProto/index.js';
import { HttpError } from '../Addon/index.js';
import { areJidsSameUser, isJidGroup, jidNormalizedUser } from '../WABinary/index.js';
import { toNumber, unixTimestampSeconds } from './generics.js';
import { buildGroupHistoryReportingNode, buildPollAddOptionLists, compressGroupHistory, encodeGroupHistory, generateGroupHistoryReportingTokens, GROUP_HISTORY_MAX_DOWNLOAD_BYTES, GROUP_HISTORY_MAX_INFLATED_BYTES, GROUP_HISTORY_MAX_RECORDS, GROUP_HISTORY_MIMETYPE, GROUP_HISTORY_TIME_LIMIT_SECONDS, isExpiredDisappearingMessage, resolveGroupDirectRecipients, selectGroupHistoryMessages, selectOutOfWindowPinnedMessages, toGroupHistoryWebMessageInfo } from './group-history.js';
import { generateWAMessageFromContent } from './messages.js';
import { encryptedStream } from './messages-media.js';

export const makeGroupHistorySender = ({ getMe, cachedGroupMetadata, groupMetadata, relayMessage, upload, emitOwnMessage, logger }) => {
    return async (groupJid, receivers, messages, options = {}) => {
        if (!isJidGroup(groupJid)) {
            throw new HttpError('group history can only be sent to a group', { statusCode: 400 });
        }
        if (!receivers?.length) {
            throw new HttpError('no history receivers given', { statusCode: 400 });
        }
        // receivers are named by their participant id, so a LID group gets LIDs
        const cachedMeta = cachedGroupMetadata ? await cachedGroupMetadata(groupJid) : undefined;
        const resolvesAll = participants => receivers.every(r => resolveGroupDirectRecipients([r], participants).length > 0);
        // a cache from before a receiver joined must not reject them, so an incomplete match reads the live roster
        const groupData = Array.isArray(cachedMeta?.participants) && resolvesAll(cachedMeta.participants)
            ? cachedMeta
            : await groupMetadata(groupJid);
        const historyReceivers = resolveGroupDirectRecipients(receivers, groupData?.participants || []);
        if (!historyReceivers.length) {
            throw new HttpError('none of the receivers is a participant of the group', { statusCode: 400 });
        }
        if (options.timeLimitSeconds !== undefined && !(Number.isFinite(options.timeLimitSeconds) && options.timeLimitSeconds > 0)) {
            throw new HttpError('timeLimitSeconds must be a positive number', { statusCode: 400 });
        }
        const timeLimitSeconds = Math.min(options.timeLimitSeconds ?? GROUP_HISTORY_TIME_LIMIT_SECONDS, GROUP_HISTORY_TIME_LIMIT_SECONDS);
        const selectionNow = unixTimestampSeconds();
        const selected = selectGroupHistoryMessages(groupJid, messages || [], { now: selectionNow, limit: options.limit, timeLimitSeconds });
        if (!selected.length) {
            throw new HttpError('none of the messages can be shared as group history', { statusCode: 400 });
        }
        const pins = selectOutOfWindowPinnedMessages(groupJid, options.pinnedMessages || [], selected, { now: selectionNow, timeLimitSeconds });
        const inGroup = msg => !!msg?.key?.remoteJid && jidNormalizedUser(msg.key.remoteJid) === jidNormalizedUser(groupJid);
        // only comments on bundled messages, so every imported comment has its parent
        const bundled = [...selected, ...pins].map(m => m.key);
        const hasBundledParent = parent => {
            const candidates = parent?.id ? bundled.filter(key => key.id === parent.id) : [];
            if (parent?.fromMe || parent?.participant) {
                return candidates.some(key => key.fromMe || parent.fromMe
                    ? !!key.fromMe === !!parent.fromMe
                    : !!key.participant && areJidsSameUser(key.participant, parent.participant));
            }
            return candidates.length === 1;
        };
        const comments = (options.commentMessages || []).filter(msg => !!msg.key?.id && inGroup(msg) &&
            !isExpiredDisappearingMessage(msg, selectionNow) &&
            hasBundledParent(msg.commentMetadata?.commentParentKey));
        const theme = inGroup(options.themeMessage) && !isExpiredDisappearingMessage(options.themeMessage, selectionNow)
            ? options.themeMessage
            : undefined;
        const pollLists = buildPollAddOptionLists(selected, options.pollAddOptionMessages || [], selectionNow);
        // receivers stop decoding past this many records
        const records = selected.length + pins.length + comments.length + (theme ? 1 : 0) +
            pollLists.reduce((total, list) => total + 1 + list.messages.length, 0);
        if (records > GROUP_HISTORY_MAX_RECORDS) {
            throw new HttpError('group history bundle has too many records', { statusCode: 413 });
        }
        const encoded = encodeGroupHistory({
            messages: selected.map(toGroupHistoryWebMessageInfo),
            ...(pins.length ? { outOfWindowPinnedMessages: pins.map(toGroupHistoryWebMessageInfo) } : {}),
            ...(comments.length ? { commentMessages: comments.map(toGroupHistoryWebMessageInfo) } : {}),
            ...(theme ? { themeMessage: toGroupHistoryWebMessageInfo(theme) } : {}),
            ...(pollLists.length ? { uncountedAssociatedMessageLists: pollLists } : {})
        });
        if (encoded.length > GROUP_HISTORY_MAX_INFLATED_BYTES) {
            throw new HttpError('group history bundle is too large', { statusCode: 413 });
        }
        const plaintext = compressGroupHistory(encoded);
        // AES-CBC padding adds up to 16 bytes and the MAC 10
        if (plaintext.length + 26 > GROUP_HISTORY_MAX_DOWNLOAD_BYTES) {
            throw new HttpError('group history bundle is too large', { statusCode: 413 });
        }
        const { mediaKey, encFilePath, fileSha256, fileEncSha256 } = await encryptedStream(plaintext, 'group-history', { logger });
        let directPath;
        try {
            // a message whose timer ran out while the bundle was built must not be uploaded
            const uploadNow = unixTimestampSeconds();
            const all = [...selected, ...pins, ...comments, ...(theme ? [theme] : []), ...pollLists.flatMap(l => l.messages)];
            if (all.some(msg => isExpiredDisappearingMessage(msg, uploadNow))) {
                throw new HttpError('a bundled message expired while the bundle was built', { statusCode: 409 });
            }
            ({ directPath } = await upload(encFilePath, {
                mediaType: 'group-history',
                fileEncSha256B64: fileEncSha256.toString('base64'),
                timeoutMs: options.mediaUploadTimeoutMs
            }));
        }
        finally {
            await fs.unlink(encFilePath).catch(() => { });
        }
        if (!directPath) {
            throw new HttpError('group history upload returned no direct path', { statusCode: 502 });
        }
        const metadata = {
            historyReceivers,
            oldestMessageTimestampInWindow: toNumber(selected[selected.length - 1].messageTimestamp),
            messageCount: selected.length
        };
        const me = getMe();
        const bundleSecret = randomBytes(32);
        const reportingNode = buildGroupHistoryReportingNode(generateGroupHistoryReportingTokens(encoded, bundleSecret, jidNormalizedUser(me.lid || me.id), groupJid));
        const bundle = generateWAMessageFromContent(groupJid, {
            messageHistoryBundle: {
                mimetype: GROUP_HISTORY_MIMETYPE,
                fileSha256,
                fileEncSha256,
                mediaKey,
                directPath,
                mediaKeyTimestamp: unixTimestampSeconds(),
                messageHistoryMetadata: metadata
            },
            messageContextInfo: { messageSecret: bundleSecret }
        }, { userJid: me.id });
        const sendNotice = options.sendNotice !== false;
        // the notice only follows an acknowledged bundle
        await relayMessage(groupJid, bundle.message, {
            messageId: bundle.key.id,
            groupDirectReceivers: historyReceivers,
            additionalNodes: reportingNode ? [reportingNode] : undefined,
            awaitServerAck: sendNotice
        });
        if (sendNotice) {
            bundle.status = proto.WebMessageInfo.Status.SERVER_ACK;
        }
        emitOwnMessage(bundle);
        const result = { bundle, sharedMessageKeys: selected.map(msg => msg.key) };
        if (!sendNotice) {
            return result;
        }
        const notice = generateWAMessageFromContent(groupJid, { messageHistoryNotice: { messageHistoryMetadata: metadata } }, { userJid: me.id });
        try {
            await relayMessage(groupJid, notice.message, { messageId: notice.key.id });
        }
        catch (err) {
            // the bundle is already delivered; report the notice failure without losing the result
            logger.warn({ err, group: groupJid, bundle: bundle.key.id }, 'failed to send the group history notice');
            result.noticeError = err instanceof Error ? err : new Error(String(err));
            return result;
        }
        emitOwnMessage(notice);
        result.notice = notice;
        return result;
    };
};
