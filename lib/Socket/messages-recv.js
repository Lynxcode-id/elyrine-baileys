import { randomBytes } from 'node:crypto';
import { proto } from '../../WAProto/index.js';
import { HttpError, createCache } from '../Addon/index.js';
import { DEFAULT_CACHE_TTLS, KEY_BUNDLE_TYPE, MIN_PREKEY_COUNT, PLACEHOLDER_MAX_AGE_SECONDS, STATUS_EXPIRY_SECONDS } from '../Defaults/index.js';
import { ReachoutTimelockEnforcementType, WAMessageStatus, WAMessageStubType } from '../Types/index.js';
import { ACCOUNT_RESTRICTED_TEXT, aesDecryptCTR, aesEncryptGCM, cleanMessage, Curve, decodeMediaRetryNode, decodeMessageNode, decryptMessageNode, delay, derivePairingCodeKey, encodeBigEndian, encodeSignedDeviceIdentity, extractAddressingContext, extractE2ESessionFromRetryReceipt, getCallStatusFromNode, getChatId, getGroupMetadataUsernames, getHistoryMsg, getNextPreKeys, getStatusFromReceiptType, handleIdentityChange, hkdf, MISSING_KEYS_ERROR_TEXT, NACK_REASONS, NO_MESSAGE_FOUND_ERROR_TEXT, RETRYABLE_ACK_CODES, SERVER_ERROR_CODES, toNumber, unixTimestampSeconds, xmppPreKey, xmppSignedPreKey } from '../Utils/index.js';
import { RetryReason } from '../Utils/message-retry-manager.js';
import { makeKeyedMutex, makeMutex } from '../Utils/make-mutex.js';
import { cancelledScheduledMessageCacheKey, decodeScheduledMessageRevealKey, decryptConditionalRevealMessage, orphanRevealKeyCacheKey, parseScheduledMessageMeta, pendingScheduledMessageCacheKey, sentScheduledMessageCacheKey } from '../Utils/scheduled-messages.js';
import { parseUsernameNotification } from '../Utils/username-notification.js';
import { isOfflineNode, makeOfflineNodeProcessor } from '../Utils/offline-node-processor.js';
import { buildAckStanza } from '../Utils/stanza-ack.js';
import { createAckSender } from '../Utils/ack-dedupe.js';
import { buildMergedTcTokenIndexWrite, isTcTokenExpired, readTcTokenIndex, resolveIssuanceJid, resolveTcTokenJid, storeTcTokensFromIqResult, TC_TOKEN_INDEX_KEY } from '../Utils/tc-token-utils.js';
import { areJidsSameUser, binaryNodeToString, getAllBinaryNodeChildren, getBinaryNodeChild, getBinaryNodeChildBuffer, getBinaryNodeChildren, getBinaryNodeChildString, getBinaryNodeChildUInt, isJidBroadcast, isJidGroup, isJidNewsletter, isJidStatusBroadcast, isLidUser, isPnUser, jidDecode, jidNormalizedUser, S_WHATSAPP_NET , isHostedLidUser, isHostedPnUser, isJidMetaAI } from '../WABinary/index.js';
import { createBoundedMap, createRetryAuthorizer } from '../Utils/retry-recipients.js';
import { extractGroupMetadata } from './groups.js';
import { makeMessagesSocket, messageAckKey } from './messages-send.js';
import { makeGroupHistoryImporter } from '../Utils/group-history-import.js';
const ENFORCEMENT_TYPE_VALUES = new Set(Object.values(ReachoutTimelockEnforcementType));
import { deviceCacheKey, matchesDeviceRoster } from './device-cache.js';
function isValidEnforcementType(value) {
    return typeof value === 'string' && ENFORCEMENT_TYPE_VALUES.has(value);
}
export const makeMessagesRecvSocket = (config) => {
    const { logger, retryRequestDelayMs, maxMsgRetryCount, ackRetryDelayMs, maxAckRetryCount, getMessage, shouldIgnoreJid, enableAutoSessionRecreation } = config;
    // ack bookkeeping shared with the send side: stanzas still awaiting their ack, and the server id of
    // each channel post (needed by later edits). The server id table is bounded: oldest entries go first.
    const pendingMessageAcks = new Map();
    const newsletterServerIds = (() => {
        const MAX_ENTRIES = 1024;
        const entries = new Map();
        return {
            get: key => entries.get(key),
            set: (key, value) => {
                entries.delete(key);
                entries.set(key, value);
                if (entries.size > MAX_ENTRIES) {
                    entries.delete(entries.keys().next().value);
                }
            },
            delete: key => entries.delete(key),
            clear: () => entries.clear()
        };
    })();
    /** recipients of each sent group / status message, used to authorize retry receipts */
    const sentMessageRecipients = createBoundedMap(1024);
    const sock = makeMessagesSocket(config, pendingMessageAcks, newsletterServerIds, sentMessageRecipients);
    const { userDevicesCache, devicesMutex, ev, authState, ws, messageMutex, notificationMutex, receiptMutex, signalRepository, query, upsertMessage, learnUsernames, getUsername, applySyncedOwnUsername, scheduledMessageCache, resyncAppState, onUnexpectedError, assertSessions, sendNode, relayMessage, forgetGroupSenderKey, sendReceipt, uploadPreKeys, sendPeerDataOperationMessage, messageRetryManager, registerSocketEndHandler, registerConnectionEndHandler, issuePrivacyTokens, fetchAccountReachoutTimelock, placeholderResendCache, outboundResendCache, groupMetadata, getMediaHost } = sock;
    const { importGroupHistoryBundle, maybeAutoImportGroupHistory } = makeGroupHistoryImporter({
        config,
        logger,
        ev,
        getMe: () => authState.creds.me,
        getMediaHost
    });
    const isAllowedRetryRequester = createRetryAuthorizer({
        getMe: () => authState.creds.me,
        lidMapping: signalRepository.lidMapping,
        groupMetadata,
        cachedGroupMetadata: config.cachedGroupMetadata,
        sentMessageRecipients,
        logger
    });
    const getLIDForPN = signalRepository.lidMapping.getLIDForPN.bind(signalRepository.lidMapping);
    /** this mutex ensures that each retryRequest will wait for the previous one to finish */
    const retryMutex = makeMutex();
    /** serializes the check-and-store of a scheduled message and its reveal key, keyed by reveal key id */
    const scheduledMessageLocks = makeKeyedMutex();
    const msgRetryCache = config.msgRetryCounterCache ||
        createCache({
            ttl: DEFAULT_CACHE_TTLS.MSG_RETRY // 1 hour
        });
    const callOfferCache = config.callOfferCache ||
        createCache({
            ttl: DEFAULT_CACHE_TTLS.CALL_OFFER // 5 mins
        });
    // Debounce identity-change session refreshes per JID to avoid bursts
    const identityAssertDebounce = createCache({ ttl: 5 });
    const pHashMismatchDebounce = createCache({
        ttl: DEFAULT_CACHE_TTLS.MSG_RETRY // 1 hour
    });
    let sendActiveReceipts = false;
    const fetchMessageHistory = async (count, oldestMsgKey, oldestMsgTimestamp) => {
        if (!authState.creds.me?.id) {
            throw new HttpError('Not authenticated');
        }
        const pdoMessage = {
            historySyncOnDemandRequest: {
                chatJid: oldestMsgKey.remoteJid,
                oldestMsgFromMe: oldestMsgKey.fromMe,
                oldestMsgId: oldestMsgKey.id,
                oldestMsgTimestampMs: oldestMsgTimestamp,
                onDemandMsgCount: count
            },
            peerDataOperationRequestType: proto.Message.PeerDataOperationRequestType.HISTORY_SYNC_ON_DEMAND
        };
        return sendPeerDataOperationMessage(pdoMessage);
    };
    /**
     * Baileys 7.2.3 #3142: ids whose resend request is still in its delay, each with the token of the request that owns it.
     * A decrypted message removes its id to cancel the request; a newer request replaces the token.
     */
    const pendingPlaceholderResends = new Map();
    // sender_drop and hosted fanouts never get an answer from the phone, so no resend is asked for them
    const isExcludedPlaceholderNode = (node) => {
        const unavailableNode = getBinaryNodeChild(node, 'unavailable');
        if (!unavailableNode)
            return false;
        const unavailableType = unavailableNode.attrs?.type;
        if (unavailableNode.attrs?.hosted === 'true')
            return true;
        if (unavailableType === 'view_once')
            return !config.viewOnce?.placeholderResend;
        return (unavailableType === 'sender_drop' ||
            unavailableType === 'bot_unavailable_fanout' ||
            unavailableType === 'hosted_unavailable_fanout' ||
            unavailableType === 'view_once_unavailable_fanout');
    };
    const isPlaceholderTooOld = (timestamp) => {
        const ts = toNumber(timestamp);
        return ts > 0 && unixTimestampSeconds() - ts > PLACEHOLDER_MAX_AGE_SECONDS;
    };
    /** Cancels a pending placeholder resend at once: the request checks its marker before it asks the phone. */
    const cancelPlaceholderResend = (msgId) => {
        pendingPlaceholderResends.delete(msgId);
        Promise.resolve(placeholderResendCache.del(msgId)).catch(error => logger.warn({ error, msgId }, 'failed to clear placeholder resend cache'));
    };
    const requestPlaceholderResend = async (messageKey, msgData) => {
        if (!authState.creds.me?.id) {
            throw new HttpError('Not authenticated');
        }
        const resendId = messageKey?.id;
        const attemptToken = Symbol(resendId);
        // only release our own marker: a cancelled request must not clear or act on a newer one
        const releaseAttempt = () => {
            if (pendingPlaceholderResends.get(resendId) === attemptToken) {
                pendingPlaceholderResends.delete(resendId);
            }
        };
        const ownsAttempt = () => pendingPlaceholderResends.get(resendId) === attemptToken;
        if (await placeholderResendCache.get(resendId)) {
            logger.debug({ messageKey }, 'already requested resend');
            return;
        }
        // mark first, so a message that arrives while the cache write is pending still cancels this request
        pendingPlaceholderResends.set(resendId, attemptToken);
        try {
            // Store original message data so PDO response handler can preserve
            // metadata (LID details, timestamps, etc.) that the phone may omit
            await placeholderResendCache.set(resendId, msgData || true);
        }
        catch (error) {
            releaseAttempt();
            throw error;
        }
        let shouldSend = false;
        try {
            await delay(2000);
            // keep the marker through the cache read, so a message arriving during it still cancels this request
            shouldSend = ownsAttempt() && !!(await placeholderResendCache.get(resendId)) && ownsAttempt();
        }
        finally {
            releaseAttempt();
        }
        if (!shouldSend) {
            logger.debug({ messageKey }, 'message received while resend requested');
            return 'RESOLVED';
        }
        const pdoMessage = {
            placeholderMessageResendRequest: [
                {
                    messageKey
                }
            ],
            peerDataOperationRequestType: proto.Message.PeerDataOperationRequestType.PLACEHOLDER_MESSAGE_RESEND
        };
        setTimeout(async () => {
            try {
                if (await placeholderResendCache.get(messageKey?.id)) {
                    logger.debug({ messageKey }, 'PDO message without response after 8 seconds. Phone possibly offline');
                    await placeholderResendCache.del(messageKey?.id);
                }
            }
            catch (error) {
                logger.warn({ error, msgId: messageKey?.id }, 'failed to clear placeholder resend cache');
            }
        }, 8000);
        return sendPeerDataOperationMessage(pdoMessage);
    };
    const handleUsernameNotification = async (notification) => {
        const id = notification.id ? jidNormalizedUser(notification.id) : null;
        if (id) {
            if (notification.username || notification.hasInfo) {
                ev.emit('username-mapping.update', { lid: id, username: notification.username });
            }
            ev.emit('contacts.update', [{ id, username: notification.username }]);
        }
        ev.emit('username.update', { ...notification, id });
        // your own username changed on another device (WAWebMexUsernameAccountSyncNotificationHandler)
        if (notification.self) {
            const me = authState.creds.me;
            if (!id || !me?.lid || !areJidsSameUser(id, me.lid)) {
                logger.warn('username account sync notification not for this account');
                return;
            }
            try {
                if (notification.hasInfo) {
                    // applied after any username read or change in flight, so their older answer cannot overwrite it
                    await applySyncedOwnUsername(notification.username || null);
                }
                else {
                    await getUsername();
                }
            }
            catch (error) {
                logger.warn({ error }, 'failed to apply own username from account sync');
            }
        }
    };
    /**
     * A scheduled message arrives early as a `conditionalRevealMessage`, and its key comes later in a
     * reveal notification (WAWebConditionalRevealPreProcessor). If the key already came, the message is
     * decrypted now. Otherwise it is delivered as it is and kept until the key arrives.
     */
    const preProcessScheduledMessage = async (node, msg) => {
        const scheduled = msg.message?.conditionalRevealMessage;
        const revealKeyId = scheduled?.revealKeyId;
        if (!scheduled || !revealKeyId || !scheduled.encIv?.length || !scheduled.encPayload?.length)
            return;
        try {
            await scheduledMessageLocks.mutex(revealKeyId, () => storeOrRevealScheduledMessage(node, msg, scheduled, revealKeyId));
        }
        catch (error) {
            logger.warn({ error, key: msg.key }, 'failed to process scheduled message');
        }
    };
    const storeOrRevealScheduledMessage = async (node, msg, scheduled, revealKeyId) => {
        const outerMessageSecret = msg.message?.messageContextInfo?.messageSecret;
        const meta = parseScheduledMessageMeta(node);
        const stanzaMeta = meta?.revealKeyId === revealKeyId ? meta : undefined;
        // a key in the stanza means you scheduled it from your phone: it is shown once it is posted
        if (!stanzaMeta?.revealKey) {
            const orphanKey = await scheduledMessageCache.get(orphanRevealKeyCacheKey(revealKeyId));
            if (orphanKey) {
                try {
                    msg.message = decryptConditionalRevealMessage(scheduled, Buffer.from(orphanKey, 'base64'), outerMessageSecret);
                    await scheduledMessageCache.del(orphanRevealKeyCacheKey(revealKeyId));
                    logger.debug({ key: msg.key }, 'revealed scheduled message with a key that arrived first');
                    return;
                }
                catch (error) {
                    logger.warn({ error, key: msg.key }, 'failed to decrypt scheduled message with an early reveal key');
                }
            }
        }
        const pending = {
            key: { ...msg.key },
            pushName: msg.pushName,
            verifiedBizName: msg.verifiedBizName,
            encIv: Buffer.from(scheduled.encIv).toString('base64'),
            encPayload: Buffer.from(scheduled.encPayload).toString('base64'),
            ...(outerMessageSecret?.length ? { outerMessageSecret: Buffer.from(outerMessageSecret).toString('base64') } : {}),
            ...(stanzaMeta?.revealKey ? { revealKey: Buffer.from(stanzaMeta.revealKey).toString('base64') } : {}),
            scheduledTimestamp: stanzaMeta?.scheduledTimestamp || 0
        };
        await scheduledMessageCache.set(pendingScheduledMessageCacheKey(revealKeyId), pending);
    };
    /** Decrypts a held scheduled message and emits it with its original key */
    const revealScheduledMessage = async (revealKeyId, pending, revealKey, timestamp) => {
        let message;
        try {
            message = decryptConditionalRevealMessage({ encIv: Buffer.from(pending.encIv, 'base64'), encPayload: Buffer.from(pending.encPayload, 'base64') }, revealKey, pending.outerMessageSecret ? Buffer.from(pending.outerMessageSecret, 'base64') : undefined);
        }
        catch (error) {
            // WA Web drops a record it can't decrypt
            logger.warn({ error, key: pending.key }, 'failed to decrypt scheduled message');
            await scheduledMessageCache.del(pendingScheduledMessageCacheKey(revealKeyId));
            return;
        }
        const revealed = {
            key: pending.key,
            message,
            messageTimestamp: timestamp || unixTimestampSeconds(),
            ...(pending.pushName ? { pushName: pending.pushName } : {}),
            ...(pending.verifiedBizName ? { verifiedBizName: pending.verifiedBizName } : {})
        };
        // the placeholder already went through processMessage (unread count, chat, contact), so the
        // revealed copy replaces its content and moves the chat to the scheduled time
        await messageMutex.mutex(pending.key.remoteJid ?? '__no-chat__', async () => {
            // an unschedule handled after this reveal claimed the message (in the same chat mutex)
            const cancelledKey = cancelledScheduledMessageCacheKey(revealKeyId);
            if (await scheduledMessageCache.get(cancelledKey)) {
                await scheduledMessageCache.del(cancelledKey);
                logger.debug({ key: pending.key }, 'scheduled message was unscheduled before its reveal');
                return;
            }
            cleanMessage(revealed, authState.creds.me.id, authState.creds.me.lid || '');
            ev.emit('messages.upsert', { messages: [revealed], type: 'notify' });
            ev.emit('chats.update', [
                {
                    id: jidNormalizedUser(getChatId(revealed.key)),
                    conversationTimestamp: toNumber(revealed.messageTimestamp),
                    messages: [{ message: revealed }]
                }
            ]);
        });
        await scheduledMessageCache.del(pendingScheduledMessageCacheKey(revealKeyId));
    };
    /** WAWebScheduledMsgRevealNotificationHandler: the key arrives for someone else's scheduled message */
    const handleScheduledMessageReveal = async (data) => {
        const payload = data.xwa2_notify_scheduled_message_reveal;
        const revealKeyId = typeof payload?.rkid === 'string' ? payload.rkid : undefined;
        const revealKey = typeof payload?.rk === 'string' ? decodeScheduledMessageRevealKey(payload.rk) : undefined;
        if (!revealKeyId || !revealKey) {
            logger.warn('scheduled message reveal notification missing rkid or a valid rk');
            return;
        }
        const notificationChat = typeof payload?.chat_jid === 'string' ? payload.chat_jid : undefined;
        // claim the pending message under the lock, so a message being stored right now either sees the
        // orphan key or is found here. The chat mutex is taken after the lock is released.
        const pending = await scheduledMessageLocks.mutex(revealKeyId, async () => {
            const pending = await scheduledMessageCache.get(pendingScheduledMessageCacheKey(revealKeyId));
            if (!pending) {
                // the key can come before the message
                await scheduledMessageCache.set(orphanRevealKeyCacheKey(revealKeyId), Buffer.from(revealKey).toString('base64'));
                return;
            }
            // your own scheduled messages are shown by the post notification
            if (pending.revealKey)
                return;
            if (pending.key.fromMe || isIgnoredScheduledMessage(pending)) {
                await scheduledMessageCache.del(pendingScheduledMessageCacheKey(revealKeyId));
                return;
            }
            if (!(await isSameScheduledMessageChat(notificationChat, pending.key.remoteJid ?? undefined))) {
                logger.warn({ key: pending.key }, 'scheduled message reveal is for another chat, ignoring');
                return;
            }
            await scheduledMessageCache.del(pendingScheduledMessageCacheKey(revealKeyId));
            return pending;
        });
        if (!pending)
            return;
        await revealScheduledMessage(revealKeyId, pending, revealKey, toNumber(Number(payload?.st) || 0) || pending.scheduledTimestamp);
    };
    /** WAWebScheduledMsgPostNotificationHandler: a message you scheduled from your phone was posted, or failed */
    const handleScheduledMessagePost = async (data) => {
        const payload = data.xwa2_notify_scheduled_message_post;
        const revealKeyId = typeof payload?.rkid === 'string' ? payload.rkid : undefined;
        const status = typeof payload?.status === 'string' ? payload.status : undefined;
        if (!revealKeyId || !status) {
            logger.warn('scheduled message post notification missing rkid or status');
            return;
        }
        // under the lock, so a message being stored right now is found, and a posted message is claimed
        // before an unschedule can look for it
        const pending = await scheduledMessageLocks.mutex(revealKeyId, async () => {
            const pending = await scheduledMessageCache.get(pendingScheduledMessageCacheKey(revealKeyId));
            if (pending && status === 'SUCCESS' && pending.revealKey && !isIgnoredScheduledMessage(pending)) {
                await scheduledMessageCache.del(pendingScheduledMessageCacheKey(revealKeyId));
                if (pending.key.remoteJid && pending.key.id) {
                    await scheduledMessageCache.del(sentScheduledMessageCacheKey(pending.key.remoteJid, pending.key.id));
                }
            }
            return pending;
        });
        if (!pending) {
            logger.debug({ revealKeyId }, 'no scheduled message for post notification');
            return;
        }
        if (isIgnoredScheduledMessage(pending)) {
            await scheduledMessageCache.del(pendingScheduledMessageCacheKey(revealKeyId));
            return;
        }
        if (status !== 'SUCCESS') {
            logger.warn({ key: pending.key, status }, 'scheduled message failed to post');
            ev.emit('messages.update', [{ key: pending.key, update: { status: WAMessageStatus.ERROR } }]);
            return;
        }
        // WA Web keeps a record without a key
        if (!pending.revealKey)
            return;
        await revealScheduledMessage(revealKeyId, pending, Buffer.from(pending.revealKey, 'base64'), pending.scheduledTimestamp);
    };
    /** the reveal and post notifications come from the server, so the chat is checked here */
    const isIgnoredScheduledMessage = (pending) => !!pending.key.remoteJid && shouldIgnoreJid(pending.key.remoteJid) === true;
    /** WA Web compares users by LID, since one side can be a phone number */
    const isSameScheduledMessageChat = async (notificationChat, pendingChat) => {
        if (!pendingChat)
            return true;
        if (!notificationChat)
            return false;
        const a = jidNormalizedUser(notificationChat);
        const b = jidNormalizedUser(pendingChat);
        if (a === b)
            return true;
        const isUser = (jid) => isPnUser(jid) || isLidUser(jid);
        if (!isUser(a) || !isUser(b))
            return false;
        const toLid = async (jid) => (isLidUser(jid) ? jid : await signalRepository.lidMapping.getLIDForPN(jid));
        const [lidA, lidB] = await Promise.all([toLid(a), toLid(b)]);
        return !!lidA && !!lidB && jidNormalizedUser(lidA) === jidNormalizedUser(lidB);
    };
    const handleGroupShareHistoryModeNotification = (data) => {
        const payload = data.xwa2_notify_group_on_prop_change;
        const mode = payload?.properties?.member_share_group_history_mode;
        const groupId = typeof payload?.id === 'string' ? jidNormalizedUser(payload.id) : '';
        if (!isJidGroup(groupId) || typeof mode !== 'string' || !mode) {
            logger.warn({ id: payload?.id }, 'group share history mode notification missing or invalid payload');
            return;
        }
        if (shouldIgnoreJid(groupId)) {
            return;
        }
        const author = typeof payload.updated_by?.id === 'string' && payload.updated_by.id ? payload.updated_by.id : undefined;
        const authorPn = typeof payload.updated_by?.pn === 'string' && payload.updated_by.pn ? payload.updated_by.pn : undefined;
        ev.emit('groups.update', [{
                id: groupId,
                memberShareGroupHistoryMode: mode === 'ALL_MEMBER_SHARE' ? 'all_member_share' : 'admin_share',
                ...(author ? { author } : {}),
                ...(authorPn ? { authorPn } : {})
            }]);
    };
    const handleMexNotification = async (node) => {
        const updateNode = getBinaryNodeChild(node, 'update');
        if (updateNode) {
            const opName = updateNode.attrs?.op_name;
            if (!opName) {
                logger.warn({ node: binaryNodeToString(node) }, 'mex notification missing op_name, fallback to legacy');
                await handleLegacyMexNewsletterNotification(node);
                return;
            }
            let mexResponse;
            try {
                mexResponse = JSON.parse(updateNode.content.toString());
            }
            catch (error) {
                logger.error({ err: error, opName }, 'failed to parse mex notification JSON');
                return;
            }
            if (mexResponse.errors?.length) {
                logger.warn({ errors: mexResponse.errors, opName }, 'mex notification has GQL errors');
                return;
            }
            const data = mexResponse.data;
            if (!data) {
                logger.warn({ opName }, 'mex notification has null data');
                return;
            }
            logger.debug({ opName }, 'processing mex notification');
            switch (opName) {
                case 'NotificationUserReachoutTimelockUpdate':
                    handleReachoutTimelockNotification(data);
                    break;
                case 'MessageCappingInfoNotification':
                    handleMessageCappingNotification(data);
                    break;
                case 'NotificationGroupMemberShareGroupHistoryModePropertyUpdate':
                    handleGroupShareHistoryModeNotification(data);
                    break;
                case 'UsernameSetNotification':
                case 'UsernameDeleteNotification':
                case 'UsernameUpdateNotification':
                case 'NotificationScheduledMessageReveal':
                    await handleScheduledMessageReveal(data);
                    break;
                case 'NotificationScheduledMessagePost':
                    await handleScheduledMessagePost(data);
                    break;
                case 'AccountSyncUsernameNotification': {
                    const notification = parseUsernameNotification(opName, data);
                    if (notification) {
                        await handleUsernameNotification(notification);
                    }
                    else {
                        logger.warn({ opName }, 'username notification missing payload');
                    }
                    break;
                }
                // newsletter ops still use the legacy <mex> child structure
                case 'NotificationNewsletterUpdate':
                case 'NotificationLinkedProfilesUpdates':
                case 'NotificationNewsletterAdminPromote':
                case 'NotificationNewsletterAdminDemote':
                case 'NotificationNewsletterUserSettingChange':
                case 'NotificationNewsletterJoin':
                case 'NotificationNewsletterLeave':
                case 'NotificationNewsletterStateChange':
                case 'NotificationNewsletterAdminMetadataUpdate':
                case 'NotificationNewsletterOwnerUpdate':
                case 'NotificationNewsletterAdminInviteRevoke':
                case 'NotificationNewsletterWamoSubStatusChange':
                case 'NotificationNewsletterBlockUser':
                case 'NotificationNewsletterPaidPartnership':
                case 'NotificationNewsletterMilestone':
                case 'NewsletterResponseStateUpdate':
                    await handleLegacyMexNewsletterNotification(node);
                    break;
                default:
                    logger.debug({ opName }, 'unhandled mex notification');
                    break;
            }
            return;
        }
        await handleLegacyMexNewsletterNotification(node);
    };
    const handleReachoutTimelockNotification = (data) => {
        const payload = data.xwa2_notify_account_reachout_timelock;
        if (!payload) {
            logger.warn('reachout timelock notification missing payload');
            return;
        }
        if (!payload.is_active) {
            logger.info('reachout timelock restriction lifted');
            ev.emit('connection.update', {
                reachoutTimeLock: {
                    isActive: false,
                    enforcementType: ReachoutTimelockEnforcementType.DEFAULT
                }
            });
            return;
        }
        // WA Web defaults to now+60s when the server omits the expiry
        const timeEnforcementEnds = payload.time_enforcement_ends
            ? new Date(parseInt(payload.time_enforcement_ends, 10) * 1000)
            : new Date(Date.now() + 60000);
        const enforcementType = isValidEnforcementType(payload.enforcement_type)
            ? payload.enforcement_type
            : ReachoutTimelockEnforcementType.DEFAULT;
        logger.info({ enforcementType, timeEnforcementEnds }, 'reachout timelock restriction set');
        ev.emit('connection.update', {
            reachoutTimeLock: {
                isActive: true,
                timeEnforcementEnds,
                enforcementType
            }
        });
    };
    const handleMessageCappingNotification = (data) => {
        const payload = data.xwa2_notify_new_chat_messages_capping_info_update;
        if (!payload) {
            logger.warn('message capping notification missing payload');
            return;
        }
        logger.info({ payload }, 'received message capping update');
        ev.emit('message-capping.update', payload);
    };
    const handleLegacyMexNewsletterNotification = async (node) => {
        const mexNode = getBinaryNodeChild(node, 'mex');
        const updateNode = mexNode?.content ? null : getBinaryNodeChild(node, 'update') || getAllBinaryNodeChildren(node)[0];
        const payloadNode = mexNode?.content ? mexNode : updateNode;
        if (!payloadNode?.content) {
            logger.warn({ node: binaryNodeToString(node) }, 'invalid mex newsletter notification');
            return;
        }
        let data;
        try {
            const payloadContent = payloadNode.content;
            if (Array.isArray(payloadContent)) {
                logger.warn({ payloadNode }, 'invalid mex newsletter notification payload format');
                return;
            }
            const contentBuf = typeof payloadContent === 'string' ? Buffer.from(payloadContent, 'binary') : Buffer.from(payloadContent);
            data = JSON.parse(contentBuf.toString());
        }
        catch (error) {
            logger.error({ err: error, node: binaryNodeToString(node) }, 'failed to parse mex newsletter notification');
            return;
        }
        const operation = data?.operation ?? payloadNode?.attrs?.op_name;
        let updates = data?.updates;
        if (!updates) {
            const linkedProfiles = data?.data?.xwa2_notify_linked_profiles;
            if (linkedProfiles) {
                updates = [linkedProfiles];
            }
        }
        if (!updates || !operation) {
            logger.warn({ data }, 'invalid mex newsletter notification content');
            return;
        }
        logger.info({ operation, updates }, 'got mex newsletter notification');
        switch (operation) {
            case 'NotificationNewsletterUpdate':
                for (const update of updates) {
                    if (update.jid && update.settings && Object.keys(update.settings).length > 0) {
                        ev.emit('newsletter-settings.update', {
                            id: update.jid,
                            update: update.settings
                        });
                    }
                }
                break;
            case 'NotificationNewsletterAdminPromote':
                for (const update of updates) {
                    if (update.jid && update.user) {
                        ev.emit('newsletter-participants.update', {
                            id: update.jid,
                            author: node.attrs.from,
                            user: update.user,
                            new_role: 'ADMIN',
                            action: 'promote'
                        });
                    }
                }
                break;
            case 'NotificationLinkedProfilesUpdates':
                for (const update of updates) {
                    const lid = update?.jid;
                    const addedProfiles = Array.isArray(update?.added_profiles) ? update.added_profiles : [];
                    const mappings = [];
                    for (const profile of addedProfiles) {
                        const pn = typeof profile === 'string' ? profile : (profile?.pn ?? profile?.jid ?? null);
                        if (lid && pn) {
                            const mapping = { lid, pn };
                            ev.emit('lid-mapping.update', mapping);
                            mappings.push(mapping);
                        }
                    }
                    await signalRepository.lidMapping.storeLIDPNMappings(mappings);
                }
                break;
            default:
                logger.info({ operation, data }, 'unhandled mex newsletter notification');
                break;
        }
    };
    // Handles newsletter notifications
    const handleNewsletterNotification = async (node) => {
        const from = node.attrs.from;
        const children = getAllBinaryNodeChildren(node);
        const author = node.attrs.participant;
        for (const child of children) {
            logger.debug({ from, child }, 'got newsletter notification');
            switch (child.tag) {
                case 'reaction': {
                    const reactionUpdate = {
                        id: from,
                        server_id: child.attrs.message_id,
                        reaction: {
                            code: getBinaryNodeChildString(child, 'reaction'),
                            count: 1
                        }
                    };
                    ev.emit('newsletter.reaction', reactionUpdate);
                    break;
                }
                case 'view': {
                    const viewUpdate = {
                        id: from,
                        server_id: child.attrs.message_id,
                        count: parseInt(child.content?.toString() || '0', 10)
                    };
                    ev.emit('newsletter.view', viewUpdate);
                    break;
                }
                case 'participant': {
                    const participantUpdate = {
                        id: from,
                        author,
                        user: child.attrs.jid,
                        action: child.attrs.action,
                        new_role: child.attrs.role
                    };
                    ev.emit('newsletter-participants.update', participantUpdate);
                    break;
                }
                case 'update': {
                    const settingsNode = getBinaryNodeChild(child, 'settings');
                    if (settingsNode) {
                        const update = {};
                        const nameNode = getBinaryNodeChild(settingsNode, 'name');
                        if (nameNode?.content)
                            update.name = nameNode.content.toString();
                        const descriptionNode = getBinaryNodeChild(settingsNode, 'description');
                        if (descriptionNode?.content)
                            update.description = descriptionNode.content.toString();
                        ev.emit('newsletter-settings.update', {
                            id: from,
                            update
                        });
                    }
                    break;
                }
                case 'message': {
                    const plaintextNode = getBinaryNodeChild(child, 'plaintext');
                    if (plaintextNode?.content) {
                        try {
                            const contentBuf = typeof plaintextNode.content === 'string'
                                ? Buffer.from(plaintextNode.content, 'binary')
                                : Buffer.from(plaintextNode.content);
                            const messageProto = proto.Message.decode(contentBuf).toJSON();
                            const fullMessage = proto.WebMessageInfo.fromObject({
                                key: {
                                    remoteJid: from,
                                    id: child.attrs.message_id || child.attrs.server_id,
                                    fromMe: false // TODO: is this really true though
                                },
                                message: messageProto,
                                messageTimestamp: +child.attrs.t
                            }).toJSON();
                            await upsertMessage(fullMessage, 'append');
                            logger.debug('Processed plaintext newsletter message');
                        }
                        catch (error) {
                            logger.error({ error }, 'Failed to decode plaintext newsletter message');
                        }
                    }
                    break;
                }
                default:
                    logger.warn({ node, child }, 'Unknown newsletter notification child');
                    break;
            }
        }
    };
    const sendMessageAck = createAckSender({
        send: async (node, errorCode) => {
            const stanza = buildAckStanza(node, errorCode, authState.creds.me.id);
            logger.debug({ recv: { tag: node.tag, attrs: node.attrs }, sent: stanza.attrs }, 'sent ack');
            await sendNode(stanza);
        },
        onSkip: node => {
            logger.debug({ tag: node.tag, id: node.attrs.id }, 'skipping duplicate ack');
        }
    });
    const rejectCall = async (callId, callFrom) => {
        const stanza = {
            tag: 'call',
            attrs: {
                from: authState.creds.me.id,
                to: callFrom
            },
            content: [
                {
                    tag: 'reject',
                    attrs: {
                        'call-id': callId,
                        'call-creator': callFrom,
                        count: '0'
                    },
                    content: undefined
                }
            ]
        };
        await query(stanza);
    };
    const sendRetryRequest = async (node, forceIncludeKeys = false, errorCode) => {
        const { fullMessage } = decodeMessageNode(node, authState.creds.me.id, authState.creds.me.lid || '');
        const { key: msgKey } = fullMessage;
        const msgId = msgKey.id;
        let retryCount;
        if (messageRetryManager) {
            // the durable count outlives the in-memory one, e.g. across a reconnect (Baileys 7.2.2 #3107)
            const durableKey = `${msgId}:${msgKey?.participant}`;
            messageRetryManager.restoreRetryCount(msgId, (await msgRetryCache.get(durableKey)) || 0);
            const attempt = messageRetryManager.tryIncrement(msgId);
            if (!attempt.proceed) {
                logger.debug({ msgId, count: attempt.count }, 'reached retry limit with new retry manager');
                messageRetryManager.markRetryFailed(msgId);
                return false;
            }
            await msgRetryCache.set(durableKey, attempt.count);
            retryCount = attempt.count;
        }
        else {
            // Fallback to old system
            const key = `${msgId}:${msgKey?.participant}`;
            const current = (await msgRetryCache.get(key)) || 0;
            if (current >= maxMsgRetryCount) {
                // an exhausted counter is kept until it expires (Baileys 7.2.2 #3107)
                logger.debug({ retryCount: current, msgId }, 'reached retry limit');
                return false;
            }
            retryCount = current + 1;
            await msgRetryCache.set(key, retryCount);
        }
        const { account, signedPreKey, signedIdentityKey: identityKey } = authState.creds;
        const fromJid = node.attrs.from;
        const failedEncNode = getBinaryNodeChild(node, 'enc');
        // only a failed 1:1 (msg / pkmsg) payload says something about the pairwise session;
        // a failed sender key (skmsg) must not delete it
        const isDirectSessionFailure = failedEncNode?.attrs.type === 'msg' || failedEncNode?.attrs.type === 'pkmsg';
        // Check if we should recreate the session
        let shouldRecreateSession = false;
        let recreateReason = '';
        if (enableAutoSessionRecreation && messageRetryManager && retryCount > 1 && isDirectSessionFailure) {
            try {
                // in groups the pairwise session is with the participant, not with the group
                const sessionJid = node.attrs.participant || fromJid;
                const sessionId = signalRepository.jidToSignalProtocolAddress(sessionJid);
                const hasSession = await signalRepository.validateSession(sessionJid);
                const result = messageRetryManager.shouldRecreateSession(sessionJid, hasSession.exists, errorCode);
                shouldRecreateSession = result.recreate;
                recreateReason = result.reason;
                if (shouldRecreateSession) {
                    logger.debug({ fromJid: sessionJid, retryCount, errorCode, reason: recreateReason }, 'recreating session for retry');
                    // Delete existing session to force recreation
                    await authState.keys.set({ session: { [sessionId]: null } });
                    forceIncludeKeys = true;
                }
            }
            catch (error) {
                logger.warn({ error, fromJid }, 'failed to check session recreation');
            }
        }
        // the phone is asked once, on the first retry, and never for messages it can't send (Baileys 7.2.3 #3142)
        if (retryCount === 1 && !isExcludedPlaceholderNode(node) && !isPlaceholderTooOld(fullMessage.messageTimestamp)) {
            // Use new retry manager for phone requests if available
            if (messageRetryManager) {
                // Schedule phone request with delay (like whatsmeow)
                messageRetryManager.schedulePhoneRequest(msgId, async () => {
                    try {
                        const requestId = await requestPlaceholderResend(msgKey);
                        logger.debug(`sendRetryRequest: requested placeholder resend (${requestId}) for message ${msgId} (scheduled)`);
                    }
                    catch (error) {
                        logger.warn({ error, msgId }, 'failed to send scheduled phone request');
                    }
                });
            }
            else {
                // Fallback to immediate request
                const msgId = await requestPlaceholderResend(msgKey);
                logger.debug(`sendRetryRequest: requested placeholder resend for message ${msgId}`);
            }
        }
        const deviceIdentity = encodeSignedDeviceIdentity(account, true);
        let sent = false;
        await authState.keys.transaction(async () => {
            const receipt = {
                tag: 'receipt',
                attrs: {
                    id: msgId,
                    type: 'retry',
                    to: node.attrs.from
                },
                content: [
                    {
                        tag: 'retry',
                        attrs: {
                            count: retryCount.toString(),
                            id: node.attrs.id,
                            t: node.attrs.t,
                            v: '1',
                            // left out when unknown, like WA Web
                            ...(errorCode !== undefined ? { error: errorCode.toString() } : {})
                        }
                    },
                    {
                        tag: 'registration',
                        attrs: {},
                        content: encodeBigEndian(authState.creds.registrationId)
                    }
                ]
            };
            if (node.attrs.recipient) {
                receipt.attrs.recipient = node.attrs.recipient;
            }
            if (node.attrs.participant) {
                receipt.attrs.participant = node.attrs.participant;
            }
            if (retryCount > 1 || forceIncludeKeys || shouldRecreateSession) {
                const { update, preKeys } = await getNextPreKeys(authState, 1);
                const [keyId] = Object.keys(preKeys);
                const key = preKeys[+keyId];
                const content = receipt.content;
                content.push({
                    tag: 'keys',
                    attrs: {},
                    content: [
                        { tag: 'type', attrs: {}, content: Buffer.from(KEY_BUNDLE_TYPE) },
                        { tag: 'identity', attrs: {}, content: identityKey.public },
                        xmppPreKey(key, +keyId),
                        xmppSignedPreKey(signedPreKey),
                        { tag: 'device-identity', attrs: {}, content: deviceIdentity }
                    ]
                });
                ev.emit('creds.update', update);
            }
            await sendNode(receipt);
            sent = true;
            logger.info({ msgAttrs: node.attrs, retryCount }, 'sent retry receipt');
        }, authState?.creds?.me?.id || 'sendRetryRequest');
        return sent;
    };
    // Mirrors WAWeb/Handle/PreKeyLow.js: skip a re-issued notification with the same stanza id.
    const inFlightPreKeyLow = new Set();
    /**
     * Fire-and-forget tctoken re-issuance after a peer's device identity changed.
     * Mirrors WAWebSendTcTokenWhenDeviceIdentityChange — runs in parallel with
     * the session refresh (not after it).
     */
    const reissueTcTokenAfterIdentityChange = (from) => {
        void (async () => {
            const normalizedJid = jidNormalizedUser(from);
            const tcJid = await resolveTcTokenJid(normalizedJid, getLIDForPN);
            const tcTokenData = await authState.keys.get('tctoken', [tcJid]);
            const senderTs = tcTokenData?.[tcJid]?.senderTimestamp;
            if (senderTs === null || senderTs === undefined || isTcTokenExpired(senderTs)) {
                return;
            }
            logger.debug({ jid: normalizedJid, senderTimestamp: senderTs }, 'identity changed, re-issuing tctoken');
            const getPNForLID = signalRepository.lidMapping.getPNForLID.bind(signalRepository.lidMapping);
            const issueJid = await resolveIssuanceJid(normalizedJid, sock.serverProps.lidTrustedTokenIssueToLid, getLIDForPN, getPNForLID);
            const result = await issuePrivacyTokens([issueJid], senderTs);
            await storeTcTokensFromIqResult({
                result,
                fallbackJid: tcJid,
                keys: authState.keys,
                getLIDForPN,
                onNewJidStored: trackTcTokenJid
            });
        })().catch(err => {
            logger.debug({ jid: from, err: err?.message }, 'failed to re-issue tctoken after identity change');
        });
    };
    const handleEncryptNotification = async (node) => {
        const from = node.attrs.from;
        if (from === S_WHATSAPP_NET) {
            const stanzaId = node.attrs.id;
            if (stanzaId && inFlightPreKeyLow.has(stanzaId)) {
                return;
            }
            const countChild = getBinaryNodeChild(node, 'count');
            const count = +countChild.attrs.value;
            const shouldUploadMorePreKeys = count < MIN_PREKEY_COUNT;
            logger.debug({ count, shouldUploadMorePreKeys }, 'recv pre-key count');
            if (shouldUploadMorePreKeys) {
                if (stanzaId)
                    inFlightPreKeyLow.add(stanzaId);
                try {
                    await uploadPreKeys();
                }
                finally {
                    if (stanzaId)
                        inFlightPreKeyLow.delete(stanzaId);
                }
            }
        }
        else {
            const result = await handleIdentityChange(node, {
                meId: authState.creds.me?.id,
                meLid: authState.creds.me?.lid,
                validateSession: signalRepository.validateSession,
                assertSessions,
                debounceCache: identityAssertDebounce,
                logger,
                onBeforeSessionRefresh: reissueTcTokenAfterIdentityChange
            });
            if (result.action === 'no_identity_node') {
                logger.info({ node }, 'unknown encrypt notification');
            }
        }
    };
    const handleGroupNotification = (fullNode, child, msg) => {
        // TODO: Support PN/LID (Here is only LID now)
        const actingParticipantLid = fullNode.attrs.participant;
        const actingParticipantPn = fullNode.attrs.participant_pn;
        const actingParticipantUsername = fullNode.attrs.participant_username;
        const affectedParticipantLid = getBinaryNodeChild(child, 'participant')?.attrs?.jid || actingParticipantLid;
        const affectedParticipantPn = getBinaryNodeChild(child, 'participant')?.attrs?.phone_number || actingParticipantPn;
        switch (child?.tag) {
            case 'create':
                const metadata = extractGroupMetadata(child);
                learnUsernames(getGroupMetadataUsernames(metadata));
                msg.messageStubType = WAMessageStubType.GROUP_CREATE;
                msg.messageStubParameters = [metadata.subject];
                msg.key = { participant: metadata.owner, participantAlt: metadata.ownerPn };
                ev.emit('chats.upsert', [
                    {
                        id: metadata.id,
                        name: metadata.subject,
                        conversationTimestamp: metadata.creation
                    }
                ]);
                ev.emit('groups.upsert', [
                    {
                        ...metadata,
                        author: actingParticipantLid,
                        authorPn: actingParticipantPn,
                        authorUsername: actingParticipantUsername
                    }
                ]);
                break;
            case 'ephemeral':
            case 'not_ephemeral':
                msg.message = {
                    protocolMessage: {
                        type: proto.Message.ProtocolMessage.Type.EPHEMERAL_SETTING,
                        ephemeralExpiration: +(child.attrs.expiration || 0)
                    }
                };
                break;
            case 'modify':
                msg.messageStubParameters = getBinaryNodeChildren(child, 'participant').map(({ attrs }) => JSON.stringify({
                    id: attrs.jid,
                    phoneNumber: isLidUser(attrs.jid) && isPnUser(attrs.phone_number) ? attrs.phone_number : undefined,
                    lid: isPnUser(attrs.jid) && isLidUser(attrs.lid) ? attrs.lid : undefined,
                    username: attrs.participant_username || attrs.username || undefined
                }));
                msg.messageStubType = WAMessageStubType.GROUP_PARTICIPANT_CHANGE_NUMBER;
                break;
            case 'promote':
            case 'demote':
            case 'remove':
            case 'add':
            case 'leave':
                const stubType = `GROUP_PARTICIPANT_${child.tag.toUpperCase()}`;
                msg.messageStubType = WAMessageStubType[stubType];
                const participants = getBinaryNodeChildren(child, 'participant').map(({ attrs }) => {
                    // TODO: Store LID MAPPINGS
                    return {
                        id: attrs.jid,
                        phoneNumber: isLidUser(attrs.jid) && isPnUser(attrs.phone_number) ? attrs.phone_number : undefined,
                        lid: isPnUser(attrs.jid) && isLidUser(attrs.lid) ? attrs.lid : undefined,
                        username: attrs.participant_username || attrs.username || undefined,
                        admin: (attrs.type || null)
                    };
                });
                // keyed by the LID when the stanza gives one, like message keys
                learnUsernames(participants.map(({ id, lid, username }) => ({ id: lid || id, username })));
                if (participants.length === 1 &&
                    // if recv. "remove" message and sender removed themselves
                    // mark as left
                    (areJidsSameUser(participants[0].id, actingParticipantLid) ||
                        areJidsSameUser(participants[0].id, actingParticipantPn)) &&
                    child.tag === 'remove') {
                    msg.messageStubType = WAMessageStubType.GROUP_PARTICIPANT_LEAVE;
                }
                msg.messageStubParameters = participants.map(a => JSON.stringify(a));
                break;
            case 'subject':
                msg.messageStubType = WAMessageStubType.GROUP_CHANGE_SUBJECT;
                msg.messageStubParameters = [child.attrs.subject];
                break;
            case 'description':
                const description = getBinaryNodeChild(child, 'body')?.content?.toString();
                msg.messageStubType = WAMessageStubType.GROUP_CHANGE_DESCRIPTION;
                msg.messageStubParameters = description ? [description] : undefined;
                break;
            case 'announcement':
            case 'not_announcement':
                msg.messageStubType = WAMessageStubType.GROUP_CHANGE_ANNOUNCE;
                msg.messageStubParameters = [child.tag === 'announcement' ? 'on' : 'off'];
                break;
            case 'locked':
            case 'unlocked':
                msg.messageStubType = WAMessageStubType.GROUP_CHANGE_RESTRICT;
                msg.messageStubParameters = [child.tag === 'locked' ? 'on' : 'off'];
                break;
            case 'allow_admin_reports':
            case 'not_allow_admin_reports':
                // no stub type exists for this setting, so it only updates the metadata
                ev.emit('groups.update', [
                    {
                        id: jidNormalizedUser(fullNode.attrs.from),
                        allowAdminReports: child.tag === 'allow_admin_reports',
                        ...(actingParticipantLid ? { author: actingParticipantLid } : {}),
                        ...(actingParticipantPn ? { authorPn: actingParticipantPn } : {}),
                        ...(actingParticipantUsername ? { authorUsername: actingParticipantUsername } : {})
                    }
                ]);
                break;
            case 'suspended':
            case 'unsuspended':
                // WA Web (WAWebHandleGroupNotification) maps both tags to a SUSPEND action that only
                // updates the stored metadata; it adds no system message to the chat
                ev.emit('groups.update', [
                    {
                        id: jidNormalizedUser(fullNode.attrs.from),
                        suspended: child.tag === 'suspended',
                        author: actingParticipantLid,
                        authorPn: actingParticipantPn,
                        authorUsername: actingParticipantUsername
                    }
                ]);
                break;
            case 'invite':
                msg.messageStubType = WAMessageStubType.GROUP_CHANGE_INVITE_LINK;
                msg.messageStubParameters = [child.attrs.code];
                break;
            case 'member_add_mode':
                const addMode = child.content;
                if (addMode) {
                    msg.messageStubType = WAMessageStubType.GROUP_MEMBER_ADD_MODE;
                    msg.messageStubParameters = [addMode.toString()];
                }
                break;
            case 'membership_approval_mode':
                const approvalMode = getBinaryNodeChild(child, 'group_join');
                if (approvalMode) {
                    msg.messageStubType = WAMessageStubType.GROUP_MEMBERSHIP_JOIN_APPROVAL_MODE;
                    msg.messageStubParameters = [approvalMode.attrs.state];
                }
                break;
            case 'created_membership_requests':
                msg.messageStubType = WAMessageStubType.GROUP_MEMBERSHIP_JOIN_APPROVAL_REQUEST_NON_ADMIN_ADD;
                msg.messageStubParameters = [
                    JSON.stringify({ lid: affectedParticipantLid, pn: affectedParticipantPn }),
                    'created',
                    child.attrs.request_method
                ];
                break;
            case 'revoked_membership_requests':
                const isDenied = areJidsSameUser(affectedParticipantLid, actingParticipantLid);
                // TODO: LIDMAPPING SUPPORT
                msg.messageStubType = WAMessageStubType.GROUP_MEMBERSHIP_JOIN_APPROVAL_REQUEST_NON_ADMIN_ADD;
                msg.messageStubParameters = [
                    JSON.stringify({ lid: affectedParticipantLid, pn: affectedParticipantPn }),
                    isDenied ? 'revoked' : 'rejected'
                ];
                break;
        }
        // WA Web (WAWebHandleGroupNotification) reads `notify` on every w:gp2 notification as the
        // author's push name; for a join request that is the only name the requester comes with.
        // Only set it on notifications that become a message, so it never creates one on its own.
        const notify = fullNode.attrs.notify;
        if (notify && (msg.messageStubType || msg.message)) {
            msg.pushName = notify;
        }
    };
    const handleDevicesNotification = async (node) => {
        const [child] = getAllBinaryNodeChildren(node);
        const from = jidNormalizedUser(node.attrs.from);
        if (!child) {
            logger.debug({ from }, 'devices notification missing child, skipping');
            return;
        }
        const tag = child.tag;
        const deviceHash = child.attrs.device_hash;
        const devices = getBinaryNodeChildren(child, 'device');
        if (areJidsSameUser(from, authState.creds.me.id) || areJidsSameUser(from, authState.creds.me.lid)) {
            const deviceJids = devices.map(d => d.attrs.jid);
            logger.info({ deviceJids }, 'got my own devices');
        }
        if (!devices.length) {
            logger.debug({ from, tag }, 'no devices in notification, skipping');
            return;
        }
        const decoded = [];
        for (const d of devices) {
            const jid = d.attrs.jid;
            if (!jid)
                continue;
            const parts = jidDecode(jid);
            if (!parts) {
                logger.debug({ jid }, 'failed to decode device jid, skipping');
                continue;
            }
            decoded.push({ jid, user: parts.user, server: parts.server, device: parts.device });
        }
        if (!decoded.length)
            return;
        await devicesMutex.mutex(async () => {
            const byUser = new Map();
            for (const d of decoded) {
                const key = deviceCacheKey(d);
                const list = byUser.get(key) || [];
                list.push(d);
                byUser.set(key, list);
            }
            for (const [user, entries] of byUser) {
                if (tag === 'update') {
                    logger.debug({ user }, `${user}'s device list updated, dropping cached devices`);
                    await userDevicesCache?.del(user);
                    continue;
                }
                if (tag === 'remove') {
                    await signalRepository.deleteSession(entries.map(e => e.jid));
                }
                const existingCache = (await userDevicesCache?.get(user)) || [];
                if (!existingCache.length || !matchesDeviceRoster(user, existingCache)) {
                    // No baseline yet; skip applying the delta so getUSyncDevices can
                    // later fetch the full device list. Caching just the notification
                    // entries would make a partial list look authoritative.
                    logger.debug({ user, tag }, 'device list not cached, deferring to USync refresh');
                    continue;
                }
                const affected = new Set(entries.map(e => e.device));
                let updatedDevices;
                switch (tag) {
                    case 'add':
                        logger.info({ deviceHash, count: entries.length }, 'devices added');
                        updatedDevices = [
                            ...existingCache.filter(d => !affected.has(d.device)),
                            ...entries.map(e => ({ user: e.user, server: e.server, device: e.device }))
                        ];
                        break;
                    case 'remove':
                        logger.info({ deviceHash, count: entries.length }, 'devices removed');
                        updatedDevices = existingCache.filter(d => !affected.has(d.device));
                        break;
                    default:
                        logger.debug({ tag }, 'Unknown device list change tag');
                        continue;
                }
                if (updatedDevices.length === 0) {
                    await userDevicesCache?.del(user);
                }
                else {
                    await userDevicesCache?.set(user, updatedDevices);
                }
            }
        });
    };
    const processNotification = async (node) => {
        const result = {};
        const [child] = getAllBinaryNodeChildren(node);
        const nodeType = node.attrs.type;
        const from = jidNormalizedUser(node.attrs.from);
        switch (nodeType) {
            case 'newsletter':
                await handleNewsletterNotification(node);
                break;
            case 'mex':
                await handleMexNotification(node);
                break;
            case 'w:gp2':
                // TODO: HANDLE PARTICIPANT_PN
                handleGroupNotification(node, child, result);
                break;
            case 'mediaretry':
                const event = decodeMediaRetryNode(node);
                ev.emit('messages.media-update', [event]);
                break;
            case 'encrypt':
                await handleEncryptNotification(node);
                break;
            case 'devices':
                try {
                    await handleDevicesNotification(node);
                }
                catch (error) {
                    logger.error({ error, node }, 'failed to handle devices notification');
                }
                break;
            case 'server_sync':
                const update = getBinaryNodeChild(node, 'collection');
                if (update) {
                    const name = update.attrs.name;
                    await resyncAppState([name], false);
                }
                break;
            case 'picture':
                const setPicture = getBinaryNodeChild(node, 'set');
                const delPicture = getBinaryNodeChild(node, 'delete');
                // TODO: WAJIDHASH stuff proper support inhouse
                ev.emit('contacts.update', [
                    {
                        id: jidNormalizedUser(node?.attrs?.from) || (setPicture || delPicture)?.attrs?.hash || '',
                        imgUrl: setPicture ? 'changed' : 'removed'
                    }
                ]);
                if (isJidGroup(from)) {
                    const node = setPicture || delPicture;
                    result.messageStubType = WAMessageStubType.GROUP_CHANGE_ICON;
                    if (setPicture) {
                        result.messageStubParameters = [setPicture.attrs.id];
                    }
                    result.participant = node?.attrs.author;
                    result.key = {
                        ...(result.key || {}),
                        participant: setPicture?.attrs.author
                    };
                }
                break;
            case 'account_sync':
                if (child.tag === 'disappearing_mode') {
                    const newDuration = +child.attrs.duration;
                    const timestamp = +child.attrs.t;
                    logger.info({ newDuration }, 'updated account disappearing mode');
                    ev.emit('creds.update', {
                        accountSettings: {
                            ...authState.creds.accountSettings,
                            defaultDisappearingMode: {
                                ephemeralExpiration: newDuration,
                                ephemeralSettingTimestamp: timestamp
                            }
                        }
                    });
                }
                else if (child.tag === 'blocklist') {
                    const blocklists = getBinaryNodeChildren(child, 'item');
                    for (const { attrs } of blocklists) {
                        const blocklist = [attrs.jid];
                        const type = attrs.action === 'block' ? 'add' : 'remove';
                        ev.emit('blocklist.update', { blocklist, type });
                    }
                }
                break;
            case 'link_code_companion_reg': {
                const linkCodeCompanionReg = getBinaryNodeChild(node, 'link_code_companion_reg');
                // Server sends two notifications: immediately after companion_hello (stage=undefined,
                // only link_code_pairing_ref) and after phone enters code (stage="primary_hello",
                // all 3 crypto fields). Only process the latter.
                if (linkCodeCompanionReg?.attrs?.stage !== 'primary_hello')
                    break;
                const ref = toRequiredBuffer(getBinaryNodeChildBuffer(linkCodeCompanionReg, 'link_code_pairing_ref'));
                const primaryIdentityPublicKey = toRequiredBuffer(getBinaryNodeChildBuffer(linkCodeCompanionReg, 'primary_identity_pub'));
                const primaryEphemeralPublicKeyWrapped = toRequiredBuffer(getBinaryNodeChildBuffer(linkCodeCompanionReg, 'link_code_pairing_wrapped_primary_ephemeral_pub'));
                const codePairingPublicKey = await decipherLinkPublicKey(primaryEphemeralPublicKeyWrapped);
                const companionSharedKey = Curve.sharedKey(authState.creds.pairingEphemeralKeyPair.private, codePairingPublicKey);
                const random = randomBytes(32);
                const linkCodeSalt = randomBytes(32);
                const linkCodePairingExpanded = hkdf(companionSharedKey, 32, {
                    salt: linkCodeSalt,
                    info: 'link_code_pairing_key_bundle_encryption_key'
                });
                const encryptPayload = Buffer.concat([
                    Buffer.from(authState.creds.signedIdentityKey.public),
                    primaryIdentityPublicKey,
                    random
                ]);
                const encryptIv = randomBytes(12);
                const encrypted = aesEncryptGCM(encryptPayload, linkCodePairingExpanded, encryptIv, Buffer.alloc(0));
                const encryptedPayload = Buffer.concat([linkCodeSalt, encryptIv, encrypted]);
                const identitySharedKey = Curve.sharedKey(authState.creds.signedIdentityKey.private, primaryIdentityPublicKey);
                const identityPayload = Buffer.concat([companionSharedKey, identitySharedKey, random]);
                authState.creds.advSecretKey = Buffer.from(hkdf(identityPayload, 32, { info: 'adv_secret' })).toString('base64');
                await query({
                    tag: 'iq',
                    attrs: {
                        to: S_WHATSAPP_NET,
                        type: 'set',
                        id: sock.generateMessageTag(),
                        xmlns: 'md'
                    },
                    content: [
                        {
                            tag: 'link_code_companion_reg',
                            attrs: {
                                jid: authState.creds.me.id,
                                stage: 'companion_finish'
                            },
                            content: [
                                {
                                    tag: 'link_code_pairing_wrapped_key_bundle',
                                    attrs: {},
                                    content: encryptedPayload
                                },
                                {
                                    tag: 'companion_identity_public',
                                    attrs: {},
                                    content: authState.creds.signedIdentityKey.public
                                },
                                {
                                    tag: 'link_code_pairing_ref',
                                    attrs: {},
                                    content: ref
                                }
                            ]
                        }
                    ]
                });
                authState.creds.registered = true;
                ev.emit('creds.update', authState.creds);
                break;
            }
            case 'privacy_token':
                await handlePrivacyTokenNotification(node);
                break;
        }
        if (Object.keys(result).length) {
            return result;
        }
    };
    /**
     * In-memory cache of storage JIDs with stored tctokens, seeded from the persisted index.
     * Used to coalesce writes during a session; pruning always re-reads the persisted index
     * to cover writes made by other layers (e.g. history sync).
     */
    const tcTokenKnownJids = new Set();
    const tcTokenIndexLoaded = (async () => {
        try {
            const jids = await readTcTokenIndex(authState.keys);
            for (const jid of jids)
                tcTokenKnownJids.add(jid);
            logger.debug({ count: tcTokenKnownJids.size }, 'loaded tctoken index');
        }
        catch (err) {
            logger.warn({ err: err?.message }, 'failed to load tctoken index');
        }
    })();
    let tcTokenIndexTimer;
    async function flushTcTokenIndex() {
        if (tcTokenIndexTimer) {
            clearTimeout(tcTokenIndexTimer);
            tcTokenIndexTimer = undefined;
        }
        // Merge with whatever is already persisted so we don't clobber writes from other
        // paths (history sync, concurrent sessions on the same store).
        const write = await buildMergedTcTokenIndexWrite(authState.keys, tcTokenKnownJids);
        return authState.keys.set({ tctoken: write });
    }
    function scheduleTcTokenIndexSave() {
        if (tcTokenIndexTimer) {
            clearTimeout(tcTokenIndexTimer);
        }
        tcTokenIndexTimer = setTimeout(() => {
            tcTokenIndexTimer = undefined;
            flushTcTokenIndex().catch(err => {
                logger.warn({ err: err?.message }, 'failed to save tctoken index');
            });
        }, 5000);
    }
    function trackTcTokenJid(jid) {
        if (jid && jid !== TC_TOKEN_INDEX_KEY && !tcTokenKnownJids.has(jid)) {
            tcTokenKnownJids.add(jid);
            scheduleTcTokenIndexSave();
        }
    }
    const handlePrivacyTokenNotification = async (node) => {
        const tokensNode = getBinaryNodeChild(node, 'tokens');
        if (!tokensNode)
            return;
        const from = jidNormalizedUser(node.attrs.from);
        // WA Web uses: senderLid ?? toLid(from) for the storage key
        // The sender_lid attribute provides the LID directly when available
        const senderLid = node.attrs.sender_lid && isLidUser(jidNormalizedUser(node.attrs.sender_lid))
            ? jidNormalizedUser(node.attrs.sender_lid)
            : undefined;
        const fallbackJid = senderLid ?? (await resolveTcTokenJid(from, getLIDForPN));
        logger.debug({ from, storageJid: fallbackJid }, 'processing privacy token notification');
        await storeTcTokensFromIqResult({
            result: node,
            fallbackJid,
            keys: authState.keys,
            getLIDForPN,
            onNewJidStored: trackTcTokenJid
        });
    };
    async function decipherLinkPublicKey(data) {
        const buffer = toRequiredBuffer(data);
        const salt = buffer.slice(0, 32);
        const secretKey = await derivePairingCodeKey(authState.creds.pairingCode, salt);
        const iv = buffer.slice(32, 48);
        const payload = buffer.slice(48, 80);
        return aesDecryptCTR(payload, secretKey, iv);
    }
    function toRequiredBuffer(data) {
        if (data === undefined) {
            throw new HttpError('Invalid buffer', { statusCode: 400 });
        }
        return data instanceof Buffer ? data : Buffer.from(data);
    }
    const willSendMessageAgain = async (id, participant) => {
        const key = `${id}:${participant}`;
        const retryCount = (await msgRetryCache.get(key)) || 0;
        return retryCount < maxMsgRetryCount;
    };
    const updateSendMessageAgainCount = async (id, participant) => {
        const key = `${id}:${participant}`;
        const newValue = ((await msgRetryCache.get(key)) || 0) + 1;
        await msgRetryCache.set(key, newValue);
    };
    /**
     * Checks and charges the resend budget once per id of a retry receipt and returns the ids that may be resent.
     * Each id has its own budget, so an exhausted first id of a batched receipt does not block the others.
     */
    const acceptRetryIds = async (ids, participant) => {
        const accepted = [];
        for (const id of ids) {
            if (id && (await willSendMessageAgain(id, participant))) {
                await updateSendMessageAgainCount(id, participant);
                accepted.push(id);
            }
        }
        return accepted;
    };
    // Lia@Changes 01-11-26 --- Get cached message from messageRetryManager or user implementation of getMessage()
    const getCachedMessage = async (key, { markSuccess = true } = {}) => {
        // only messages this device sent itself may be re-sent (retry receipts and acks can carry any key)
        if (!key.fromMe) {
            return undefined;
        }
        let msg;
        // Try to get from retry cache first if enabled
        if (messageRetryManager) {
            const cachedMsg = messageRetryManager.getRecentMessage(key.remoteJid, key.id);
            if (cachedMsg) {
                msg = cachedMsg.message;
                logger.debug({ jid: key.remoteJid, id: key.id }, 'found message in retry cache');
                if (markSuccess) {
                    messageRetryManager.markRetrySuccess(key.id, key.remoteJid);
                }
            }
        }
        // Fallback to getMessage if not found in cache
        if (!msg) {
            msg = await getMessage(key);
            if (msg) {
                logger.debug({ jid: key.remoteJid, id: key.id }, 'found message via getMessage');
                // Also mark as successful if found via getMessage
                if (messageRetryManager && markSuccess) {
                    messageRetryManager.markRetrySuccess(key.id, key.remoteJid);
                }
            }
        }
        return msg;
    };
    const sendMessagesAgain = async (key, ids, retryNode, receiptNode) => {
        const remoteJid = key.remoteJid;
        const participant = key.participant || remoteJid;
        const retryCount = +retryNode.attrs.count || 1;
        const msgId = ids[0];
        // Try to get messages from cache first, then fallback to getMessage
        const msgs = [];
        let deniedUnauthorized = false;
        for (const id of ids) {
            let msg = await getCachedMessage({ ...key, id }, { markSuccess: false });
            if (msg && !(await isAllowedRetryRequester(remoteJid, id, msg, participant))) {
                logger.warn({ jid: remoteJid, id, participant }, 'ignoring retry request from a non-recipient');
                msg = undefined;
                deniedUnauthorized = true;
            }
            else if (msg && messageRetryManager && !isJidBroadcast(remoteJid)) {
                // broadcast / status payloads stay cached so the rest of the audience can still retry
                messageRetryManager.markRetrySuccess(id, remoteJid);
            }
            msgs.push(msg);
        }
        const hasMessage = msgs.some(Boolean);
        // a denied retry must not inject keys, reset the requester's session, or clear sender-key markers
        if (deniedUnauthorized && !hasMessage) {
            return;
        }
        const sessionId = signalRepository.jidToSignalProtocolAddress(participant);
        let injectedFromBundle = false;
        const bundle = extractE2ESessionFromRetryReceipt(receiptNode);
        if (bundle) {
            try {
                await signalRepository.injectE2ESession({ jid: participant, session: bundle });
                injectedFromBundle = true;
                logger.debug({ participant, retryCount }, 'injected session from retry receipt key bundle');
            }
            catch (error) {
                logger.warn({ error, participant }, 'failed to inject session from retry receipt');
            }
        }
        if (!injectedFromBundle) {
            const receivedRegId = getBinaryNodeChildUInt(receiptNode, 'registration', 4);
            if (typeof receivedRegId === 'number' && Number.isInteger(receivedRegId)) {
                const info = await signalRepository.getSessionInfo(participant);
                if (info && info.registrationId !== 0 && info.registrationId !== receivedRegId) {
                    logger.info({ participant, stored: info.registrationId, received: receivedRegId }, 'reg id mismatch on retry without bundle, deleting session');
                    await authState.keys.set({ session: { [sessionId]: null } });
                }
            }
        }
        const BASE_KEY_CHECK_RETRY = 2;
        if (msgId && messageRetryManager) {
            const info = await signalRepository.getSessionInfo(participant);
            if (info) {
                if (retryCount === BASE_KEY_CHECK_RETRY) {
                    messageRetryManager.saveBaseKey(sessionId, msgId, info.baseKey);
                }
                else if (retryCount > BASE_KEY_CHECK_RETRY) {
                    if (messageRetryManager.hasSameBaseKey(sessionId, msgId, info.baseKey)) {
                        logger.warn({ participant, retryCount }, 'base key collision on retry, forcing fresh session');
                        await authState.keys.set({ session: { [sessionId]: null } });
                    }
                    messageRetryManager.deleteBaseKey(sessionId, msgId);
                }
            }
        }
        let shouldRecreateSession = false;
        let recreateReason = '';
        if (hasMessage && enableAutoSessionRecreation && messageRetryManager && retryCount > 1 && !injectedFromBundle) {
            try {
                const hasSession = await signalRepository.validateSession(participant);
                const result = messageRetryManager.shouldRecreateSession(participant, hasSession.exists);
                shouldRecreateSession = result.recreate;
                recreateReason = result.reason;
                if (shouldRecreateSession) {
                    logger.debug({ participant, retryCount, reason: recreateReason }, 'recreating session for outgoing retry');
                    await authState.keys.set({ session: { [sessionId]: null } });
                }
            }
            catch (error) {
                logger.warn({ error, participant }, 'failed to check session recreation for outgoing retry');
            }
        }
        if (!injectedFromBundle && hasMessage) {
            // fetch keys only when no session is left (the checks above already dropped a stale one)
            await assertSessions([participant]);
        }
        if (isJidGroup(remoteJid)) {
            await forgetGroupSenderKey(remoteJid, participant);
        }
        logger.debug({ participant, shouldRecreateSession, recreateReason, injectedFromBundle }, 'prepared session for retry resend');
        for (const [i, msg] of msgs.entries()) {
            if (!ids[i])
                continue;
            // every id was checked and charged once by `acceptRetryIds` before it got here
            if (msg) {
                // only the device that asked gets the resend, a primary phone too
                const msgRelayOpts = {
                    messageId: ids[i],
                    participant: { jid: participant, count: retryCount }
                };
                await relayMessage(key.remoteJid, msg, msgRelayOpts);
            }
            else {
                logger.debug({ jid: key.remoteJid, id: ids[i] }, 'recv retry request, but message not available');
            }
        }
    };
    // Lia@Changes 01-11-26 --- Hypothesis: on phash mismatch, invalidate skm and resend the associated message using key.id if cached
    const recoverPHashMismatch = async (key) => {
        const { remoteJid, id } = key;
        if (!isJidGroup(remoteJid))
            return false;
        if (pHashMismatchDebounce.has(remoteJid))
            return true;
        pHashMismatchDebounce.set(remoteJid, true);
        try {
            await authState.keys.set('sender-key-memory', { [remoteJid]: null });
            logger.info({ key }, 'received phash in ack, resending message...');
            const msg = await getCachedMessage(key);
            if (!msg)
                return false;
            await relayMessage(remoteJid, msg, {
                messageId: id,
                useUserDevicesCache: false
            });
            return true;
        }
        catch (error) {
            logger?.error({ err: error }, 'error when handling phash mismatch');
            return false;
        }
    };
    const handleReceipt = async (node) => {
        const { attrs, content } = node;
        // group receipts carry the reader's username (WAWebHandleMsgReceiptParser)
        learnUsernames([{ id: attrs.participant, username: attrs.participant_username }]);
        const isLid = attrs.from.includes('lid');
        const isNodeFromMe = areJidsSameUser(attrs.participant || attrs.from, isLid ? authState.creds.me?.lid : authState.creds.me?.id);
        const remoteJid = !isNodeFromMe || isJidGroup(attrs.from) ? attrs.from : attrs.recipient;
        const fromMe = !attrs.recipient || ((attrs.type === 'retry' || attrs.type === 'sender') && isNodeFromMe);
        const key = {
            remoteJid,
            id: '',
            fromMe,
            participant: attrs.participant
        };
        const ids = [attrs.id];
        if (Array.isArray(content)) {
            const items = getBinaryNodeChildren(content[0], 'item');
            ids.push(...items.map(i => i.attrs.id));
        }
        try {
            await Promise.all([
                receiptMutex.mutex(async () => {
                    const status = getStatusFromReceiptType(attrs.type);
                    if (typeof status !== 'undefined' &&
                        // basically, we only want to know when a message from us has been delivered to/read by the other person
                        // or another device of ours has read some messages
                        (status >= proto.WebMessageInfo.Status.SERVER_ACK || !isNodeFromMe)) {
                        if (isJidGroup(remoteJid) || isJidStatusBroadcast(remoteJid)) {
                            if (attrs.participant) {
                                const updateKey = status === proto.WebMessageInfo.Status.DELIVERY_ACK ? 'receiptTimestamp' : 'readTimestamp';
                                ev.emit('message-receipt.update', ids.map(id => ({
                                    key: { ...key, id },
                                    receipt: {
                                        userJid: jidNormalizedUser(attrs.participant),
                                        [updateKey]: +attrs.t
                                    }
                                })));
                            }
                        }
                        else {
                            ev.emit('messages.update', ids.map(id => ({
                                key: { ...key, id },
                                update: { status, messageTimestamp: toNumber(+(attrs.t ?? 0)) }
                            })));
                        }
                    }
                    if (attrs.type === 'retry') {
                        // correctly set who is asking for the retry
                        key.participant = key.participant || attrs.from;
                        const retryNode = getBinaryNodeChild(node, 'retry');
                        if (!key.fromMe) {
                            logger.info({ attrs, key }, 'recv retry for not fromMe message');
                        }
                        else if (key.participant) {
                            try {
                                const acceptedIds = await acceptRetryIds(ids, key.participant);
                                if (acceptedIds.length) {
                                    logger.debug({ attrs, key, ids: acceptedIds }, 'recv retry request');
                                    await sendMessagesAgain(key, acceptedIds, retryNode, node);
                                }
                                else {
                                    logger.info({ attrs, key }, 'will not send message again, as sent too many times');
                                }
                            }
                            catch (error) {
                                logger.error({ key, ids, trace: error instanceof Error ? error.stack : 'Unknown error' }, 'error in sending message again');
                            }
                        }
                    }
                })
            ]);
        }
        finally {
            await sendMessageAck(node).catch(ackErr => logger.error({ ackErr }, 'failed to ack receipt'));
        }
    };
    const handleNotification = async (node) => {
        const remoteJid = node.attrs.from;
        try {
            await Promise.all([
                notificationMutex.mutex(async () => {
                    const msg = await processNotification(node);
                    if (msg) {
                        const fromMe = areJidsSameUser(node.attrs.participant || remoteJid, authState.creds.me.id);
                        const { senderAlt: participantAlt, addressingMode } = extractAddressingContext(node);
                        msg.key = {
                            remoteJid,
                            fromMe,
                            participant: node.attrs.participant,
                            participantAlt,
                            participantUsername: node.attrs.participant_username,
                            addressingMode,
                            id: node.attrs.id,
                            ...(msg.key || {})
                        };
                        msg.participant ?? (msg.participant = node.attrs.participant);
                        msg.messageTimestamp = +node.attrs.t;
                        const fullMsg = proto.WebMessageInfo.fromObject(msg);
                        await upsertMessage(fullMsg, 'append');
                    }
                })
            ]);
        }
        finally {
            await sendMessageAck(node).catch(ackErr => logger.error({ ackErr }, 'failed to ack notification'));
        }
    };
    const handleMessage = async (node) => {
        const encNode = getBinaryNodeChild(node, 'enc');
        // TODO: temporary fix for crashes and issues resulting of failed msmsg decryption
        if (encNode?.attrs.type === 'msmsg') {
            logger.debug({ key: node.attrs.key }, 'ignored msmsg');
            await sendMessageAck(node, NACK_REASONS.MissingMessageSecret);
            return;
        }
        let acked = false;
        try {
            const { fullMessage: msg, category, author, decrypt } = decryptMessageNode(node, authState.creds.me.id, authState.creds.me.lid || '', signalRepository, logger);
            const alt = msg.key.participantAlt || msg.key.remoteJidAlt;
            // store new mappings we didn't have before
            if (!!alt) {
                const altServer = jidDecode(alt)?.server;
                const primaryJid = msg.key.participant || msg.key.remoteJid;
                if (altServer === 'lid') {
                    if (!(await signalRepository.lidMapping.getPNForLID(alt))) {
                        await signalRepository.lidMapping.storeLIDPNMappings([{ lid: alt, pn: primaryJid }]);
                        await signalRepository.migrateSession(primaryJid, alt);
                    }
                }
                else {
                    await signalRepository.lidMapping.storeLIDPNMappings([{ lid: primaryJid, pn: alt }]);
                    await signalRepository.migrateSession(alt, primaryJid);
                }
            }
            await messageMutex.mutex(async () => {
                const decryptionErrorCode = await decrypt();
                // Received messages must not go into the retry cache. It answers retry receipts by re-sending the
                // cached message from this account, so caching a received message let its sender get it re-sent
                // under our identity with a forged retry receipt (Baileys 7.2.2 security fix).
                // Messages we send are cached in relayMessage.
                // message failed to decrypt
                if (msg.messageStubType === proto.WebMessageInfo.StubType.CIPHERTEXT && msg.category !== 'peer') {
                    if (msg?.messageStubParameters?.[0] === MISSING_KEYS_ERROR_TEXT) {
                        acked = true;
                        return sendMessageAck(node, NACK_REASONS.ParsingError);
                    }
                    const unavailableAttrs = getBinaryNodeChild(node, 'unavailable')?.attrs;
                    const unavailableKind = unavailableAttrs?.hosted === 'true' ? 'hosted' : unavailableAttrs?.type;
                    if (msg.messageStubParameters?.[0] === NO_MESSAGE_FOUND_ERROR_TEXT &&
                        (unavailableKind === 'sender_drop' || unavailableKind === 'hosted')) {
                        // "Restricted chat" keeps the message off linked devices, and the phone never answers a resend
                        // for it. WA Web shows a placeholder without asking (ACP_UNAVAILABLE_FANOUT), so the stub is
                        // emitted with the reason (Baileys 7.2.2 #3127).
                        msg.messageStubParameters = [NO_MESSAGE_FOUND_ERROR_TEXT, unavailableKind];
                        acked = true;
                        await sendMessageAck(node);
                    }
                    else if (msg.messageStubParameters?.[0] === NO_MESSAGE_FOUND_ERROR_TEXT) {
                        // Message arrived without encryption (e.g. CTWA ads messages).
                        // Check if this is eligible for placeholder resend (matching WA Web filters).
                        const unavailableNode = getBinaryNodeChild(node, 'unavailable');
                        const unavailableType = unavailableNode?.attrs?.type;
                        if (unavailableType === 'view_once' && !config.viewOnce?.placeholderResend) {
                            logger.debug({ msgId: msg.key.id, unavailableType }, 'acking view-once placeholder without requesting a resend');
                            acked = true;
                            await sendMessageAck(node);
                            return;
                        }
                        if (isExcludedPlaceholderNode(node)) {
                            logger.debug({ msgId: msg.key.id, unavailableType }, 'skipping placeholder resend for excluded unavailable type');
                            acked = true;
                            return sendMessageAck(node);
                        }
                        const messageAge = unixTimestampSeconds() - toNumber(msg.messageTimestamp);
                        if (isPlaceholderTooOld(msg.messageTimestamp)) {
                            logger.debug({ msgId: msg.key.id, messageAge }, 'skipping placeholder resend for old message');
                            acked = true;
                            return sendMessageAck(node);
                        }
                        // Request the real content from the phone via placeholder resend PDO.
                        // Upsert the CIPHERTEXT stub as a placeholder (like WA Web's processPlaceholderMsg),
                        // and store the requestId in stubParameters[1] so users can correlate
                        // with the incoming PDO response event.
                        const cleanKey = {
                            remoteJid: msg.key.remoteJid,
                            fromMe: msg.key.fromMe,
                            id: msg.key.id,
                            participant: msg.key.participant
                        };
                        // Cache the original message metadata so the PDO response handler
                        // can preserve key fields (LID details etc.) that the phone may omit
                        const msgData = {
                            key: msg.key,
                            messageTimestamp: msg.messageTimestamp,
                            pushName: msg.pushName,
                            participant: msg.participant,
                            verifiedBizName: msg.verifiedBizName
                        };
                        requestPlaceholderResend(cleanKey, msgData)
                            .then(requestId => {
                            if (requestId && requestId !== 'RESOLVED') {
                                logger.debug({ msgId: msg.key.id, requestId }, 'requested placeholder resend for unavailable message');
                                ev.emit('messages.update', [
                                    {
                                        key: msg.key,
                                        update: { messageStubParameters: [NO_MESSAGE_FOUND_ERROR_TEXT, requestId] }
                                    }
                                ]);
                            }
                        })
                            .catch(err => {
                            logger.warn({ err, msgId: msg.key.id }, 'failed to request placeholder resend for unavailable message');
                        });
                        acked = true;
                        await sendMessageAck(node);
                        // Don't return — fall through to upsertMessage so the stub is emitted
                    }
                    else {
                        // A retry receipt only makes sense for a message from SOMEONE ELSE.
                        // An undecryptable `fromMe` message is the echo of our own account
                        // synced from another of our devices (sender fanout / deviceSentMessage),
                        // encrypted under the ORIGINATING device's session — not under a session
                        // this client holds. Asking for a resend is asking ourselves; the server
                        // answers with `<stream:error><ack/>` and tears the stream down (surfaces
                        // as a 500 "bad session" close, which it is not). Measured 26/08/2026 on a
                        // 6.7.x production client: a burst of 28 `SessionError: No matching
                        // sessions`, all fromMe, and the `<ack>` id inside the stream:error was one
                        // of them. Ack and move on: a retry for our own message cannot bring the
                        // content back, and keeping the connection alive is what matters.
                        if (msg.key.fromMe) {
                            logger.debug({ key: msg.key }, 'undecryptable fromMe message: acking without a retry receipt');
                            acked = true;
                            return sendMessageAck(node);
                        }
                        // Skip retry for expired status messages (>24h old)
                        if (isJidStatusBroadcast(msg.key.remoteJid)) {
                            const messageAge = unixTimestampSeconds() - toNumber(msg.messageTimestamp);
                            if (messageAge > STATUS_EXPIRY_SECONDS) {
                                logger.debug({ msgId: msg.key.id, messageAge, remoteJid: msg.key.remoteJid }, 'skipping retry for expired status message');
                                acked = true;
                                return sendMessageAck(node);
                            }
                        }
                        logger.debug('[handleMessage] Attempting retry request for failed decryption');
                        // WAWeb only retry-receipts here; server emits PreKeyLow if prekeys run low.
                        await retryMutex.mutex(async () => {
                            let retrySent = false;
                            try {
                                if (!ws.isOpen) {
                                    logger.debug({ node }, 'Connection closed, skipping retry');
                                    return;
                                }
                                const encNode = getBinaryNodeChild(node, 'enc');
                                retrySent = !!(await sendRetryRequest(node, !encNode, decryptionErrorCode));
                                if (retryRequestDelayMs) {
                                    await delay(retryRequestDelayMs);
                                }
                            }
                            catch (err) {
                                logger.error({ err }, 'Failed to send retry');
                            }
                            acked = true;
                            // The retry receipt already answers the stanza: WA Web sends nothing after it.
                            // Nack only when no receipt went out (Baileys 7.2.2 #3113).
                            if (!retrySent && ws.isOpen) {
                                await sendMessageAck(node, NACK_REASONS.UnhandledError);
                            }
                        });
                    }
                }
                else {
                    if (msg.key.id && category !== 'peer') {
                        messageRetryManager?.cancelPendingPhoneRequest(msg.key.id);
                        if (pendingPlaceholderResends.has(msg.key.id)) {
                            // the message is here, so its delivery never waits for the cache store
                            cancelPlaceholderResend(msg.key.id);
                        }
                    }
                    const isNewsletter = isJidNewsletter(msg.key.remoteJid);
                    if (!isNewsletter) {
                        // no type in the receipt => message delivered
                        let type = undefined;
                        let participant = msg.key.participant;
                        if (category === 'peer') {
                            // special peer message
                            type = 'peer_msg';
                        }
                        else if (msg.key.fromMe) {
                            // message was sent by us from a different device
                            type = 'sender';
                            // WA Web (WAWebSendDeliveryReceiptJob): 1:1 sender receipts go to the sending device (author),
                            // with the chat peer as `recipient` (Baileys 7.2.3 #3140)
                            const remoteJid = msg.key.remoteJid ?? undefined;
                            if (isPnUser(remoteJid) || isLidUser(remoteJid) || isHostedPnUser(remoteJid) || isHostedLidUser(remoteJid)) {
                                participant = author;
                            }
                        }
                        else if (!sendActiveReceipts) {
                            type = 'inactive';
                        }
                        acked = true;
                        await answerDecrypted(node, () => sendReceipt(msg.key.remoteJid, participant, [msg.key.id], type));
                        // send ack for history message
                        const isAnyHistoryMsg = getHistoryMsg(msg.message);
                        if (isAnyHistoryMsg) {
                            const jid = jidNormalizedUser(msg.key.remoteJid);
                            // TODO: investigate
                            await sendReceipt(jid, undefined, [msg.key.id], 'hist_sync').catch(error => logger.error({ error, msgId: msg.key.id }, 'failed to send history sync receipt'));
                        }
                    }
                    else {
                        acked = true;
                        await sendMessageAck(node);
                        logger.debug({ key: msg.key }, 'processed newsletter message without receipts');
                    }
                }
                if (msg.message?.conditionalRevealMessage) {
                    await preProcessScheduledMessage(node, msg);
                }
                else if (msg.message?.protocolMessage?.type === proto.Message.ProtocolMessage.Type.MESSAGE_UNSCHEDULE) {
                    // the message will not be revealed; processMessage removes it like a revoke
                    const revealKeyId = parseScheduledMessageMeta(node)?.revealKeyId;
                    if (revealKeyId) {
                        await scheduledMessageLocks.mutex(revealKeyId, async () => {
                            const pendingKey = pendingScheduledMessageCacheKey(revealKeyId);
                            if (await scheduledMessageCache.get(pendingKey)) {
                                await scheduledMessageCache.del(pendingKey);
                            }
                            else {
                                // a reveal may have claimed it already; it checks this mark before it emits
                                await scheduledMessageCache.set(cancelledScheduledMessageCacheKey(revealKeyId), true);
                            }
                        });
                    }
                }
                cleanMessage(msg, authState.creds.me.id, authState.creds.me.lid);
                await upsertMessage(msg, isOfflineNode(node) ? 'append' : 'notify');
                maybeAutoImportGroupHistory(msg);
            });
        }
        catch (error) {
            logger.error({ error, node: binaryNodeToString(node) }, 'error in handling message');
            if (!acked && ws.isOpen) {
                await sendMessageAck(node, NACK_REASONS.UnhandledError).catch(ackErr => logger.error({ ackErr }, 'failed to ack message after error'));
            }
        }
    };
    /**
     * Sends the delivery receipt for a decrypted message. A failure never stops the message from being emitted:
     * the server redelivers it after a reconnect, but the same ciphertext can't be decrypted twice (Baileys 7.2.3 #3143).
     */
    const answerDecrypted = async (node, sendDeliveryReceipt) => {
        try {
            await sendDeliveryReceipt();
        }
        catch (error) {
            logger.error({ error, msgId: node.attrs.id }, 'failed to send delivery receipt');
            if (ws.isOpen) {
                await sendMessageAck(node).catch(ackErr => logger.error({ ackErr }, 'failed to ack message without receipt'));
            }
        }
    };
    const handleCall = async (node) => {
        try {
            const { attrs } = node;
            const [infoChild] = getAllBinaryNodeChildren(node);
            if (!infoChild) {
                throw new HttpError('Missing call info in call node');
            }
            const status = getCallStatusFromNode(infoChild);
            const callId = infoChild.attrs['call-id'];
            const from = infoChild.attrs.from || infoChild.attrs['call-creator'];
            const call = {
                chatId: attrs.from,
                from,
                callerPn: infoChild.attrs['caller_pn'],
                id: callId,
                date: new Date(+attrs.t * 1000),
                offline: isOfflineNode(node),
                status
            };
            if (status === 'relaylatency') {
                const latencyValue = infoChild.attrs.latency || infoChild.attrs['latency_ms'] || infoChild.attrs['latency-ms'];
                const latencyMs = latencyValue ? Number(latencyValue) : undefined;
                if (Number.isFinite(latencyMs)) {
                    call.latencyMs = latencyMs;
                }
            }
            if (status === 'offer') {
                call.isVideo = !!getBinaryNodeChild(infoChild, 'video');
                call.isGroup = infoChild.attrs.type === 'group' || !!infoChild.attrs['group-jid'];
                call.groupJid = infoChild.attrs['group-jid'];
                await callOfferCache.set(call.id, call);
            }
            const existingCall = await callOfferCache.get(call.id);
            // use existing call info to populate this event
            if (existingCall) {
                call.isVideo = existingCall.isVideo;
                call.isGroup = existingCall.isGroup;
                call.callerPn = call.callerPn || existingCall.callerPn;
                if (existingCall.groupJid && !call.groupJid) {
                    call.groupJid = existingCall.groupJid;
                }
            }
            // delete data once call has ended. A 'timeout' keeps it: WhatsApp can send a
            // terminate after a timeout without repeating the offer metadata (the cache entry expires by TTL)
            if (status === 'reject' || status === 'accept' || status === 'terminate') {
                await callOfferCache.del(call.id);
            }
            ev.emit('call', [call]);
        }
        catch (error) {
            logger.error({ error, node: binaryNodeToString(node) }, 'error in handling call');
        }
        finally {
            await sendMessageAck(node).catch(ackErr => logger.error({ ackErr }, 'failed to ack call'));
        }
    };
    const ackRetryCounts = createCache({ ttl: DEFAULT_CACHE_TTLS.MSG_RETRY });
    const resendAfterRetryableNack = async (key, attempt) => {
        const remembered = await outboundResendCache?.get(key.id);
        const message = remembered?.message || (await getMessage(key).catch(() => undefined));
        if (!message) {
            logger.warn({ msgId: key.id }, 'cannot resend after retryable nack: message not in outbound cache and getMessage returned nothing');
            return false;
        }
        await delay(ackRetryDelayMs * attempt);
        await relayMessage(remembered?.jid || key.remoteJid, message, { messageId: key.id, useUserDevicesCache: false });
        return true;
    };
    const handleBadAck = async (ack) => {
        const { attrs } = ack;
        const key = { remoteJid: attrs.from, fromMe: true, id: attrs.id };
        // hand the ack to whoever is waiting for it (a channel post/edit/delete, or an HD copy waiting for its parent)
        const isNewsletter = isJidNewsletter(attrs.from);
        const ackKey = attrs.from && attrs.id ? messageAckKey(attrs.from, attrs.id) : undefined;
        const pending = ackKey ? pendingMessageAcks.get(ackKey) : undefined;
        const mutation = isNewsletter && (attrs.edit === '3' || attrs.edit === '7' || attrs.edit === '8');
        if ((isNewsletter ? !mutation : !attrs.edit) || pending?.mutation) {
            pending?.finish(ack);
        }
        // Channel mutations reuse the post id, but their ack only completes the mutation.
        if (mutation || pending?.mutation) {
            return;
        }
        if (isNewsletter && ackKey && attrs.server_id && !attrs.error) {
            newsletterServerIds.set(ackKey, attrs.server_id);
            ev.emit('messages.update', [
                {
                    key,
                    update: { key: { ...key, server_id: attrs.server_id }, status: WAMessageStatus.SERVER_ACK }
                }
            ]);
        }
        if (!attrs.error) {
            await ackRetryCounts.del(attrs.id);
        }
        else if (RETRYABLE_ACK_CODES.has(attrs.error)) {
            // transient server error: resend the same message a few times before giving up
            const attempt = ((await ackRetryCounts.get(attrs.id)) || 0) + 1;
            await ackRetryCounts.set(attrs.id, attempt);
            if (attempt <= maxAckRetryCount) {
                logger.info({ msgId: attrs.id, error: attrs.error, attempt, maxAckRetryCount }, 'retryable nack, resending message');
                const resent = await resendAfterRetryableNack(key, attempt).catch(error => {
                    logger.warn({ err: error, msgId: attrs.id }, 'resend after retryable nack failed');
                    return false;
                });
                if (resent) {
                    return;
                }
            }
            else {
                logger.warn({ msgId: attrs.id, error: attrs.error, attempt }, 'retryable nack gave up after max attempts');
            }
        }
        // current hypothesis is that if pash is sent in the ack
        // it means -- the message hasn't reached all devices yet
        // we'll retry sending the message here
        if (attrs.phash) {
            await recoverPHashMismatch(key);
        }
        // error in acknowledgement,
        // device could not display the message
        if (attrs.error) {
            const isReachoutTimelocked = attrs.error === String(NACK_REASONS.SenderReachoutTimelocked);
            if (attrs.error === SERVER_ERROR_CODES.MessageAccountRestriction) {
                // 463 = 1:1 message missing privacy token (tctoken). Usually means the
                // account is restricted: WhatsApp blocks starting new chats but preserves
                // existing ones, since established chats already carry a tctoken.
                // WA Web prevents this client-side (disables the compose bar).
                // No retry — retrying counts as another "reach out" and worsens the restriction.
                logger.warn({ msgId: attrs.id, from: attrs.from }, 'error 463: account restricted or missing tctoken for contact');
                const ackFrom = attrs.from;
                if (ackFrom && !inFlight463Recoveries.has(ackFrom)) {
                    inFlight463Recoveries.add(ackFrom);
                    void (async () => {
                        try {
                            const getPNForLID = signalRepository.lidMapping.getPNForLID.bind(signalRepository.lidMapping);
                            const tcStorageJid = await resolveTcTokenJid(ackFrom, getLIDForPN);
                            const issueJid = await resolveIssuanceJid(ackFrom, sock.serverProps.lidTrustedTokenIssueToLid, getLIDForPN, getPNForLID);
                            const result = await issuePrivacyTokens([issueJid], unixTimestampSeconds());
                            await storeTcTokensFromIqResult({
                                result,
                                fallbackJid: tcStorageJid,
                                keys: authState.keys,
                                getLIDForPN,
                                onNewJidStored: trackTcTokenJid
                            });
                            logger.debug({ from: ackFrom }, 'completed 463 token recovery issuance');
                        }
                        catch (err) {
                            logger.debug({ from: ackFrom, err: err?.message }, 'failed 463 token recovery issuance');
                        }
                        finally {
                            inFlight463Recoveries.delete(ackFrom);
                        }
                    })();
                }
            }
            else if (attrs.error === SERVER_ERROR_CODES.SmaxInvalid) {
                logger.warn({ msgId: attrs.id, from: attrs.from }, 'smax-invalid (479): stanza rejected by server — likely stale device session or malformed addressing');
            }
            else if (isReachoutTimelocked) {
                // user is temporarily restricted, fetch current restriction details
                await fetchAccountReachoutTimelock().catch(err => logger.warn({ err }, 'failed to fetch reachout timelock'));
                logger.warn({ attrs }, 'received error in ack');
            }
            else {
                logger.warn({ attrs }, 'received error in ack');
            }
            ev.emit('messages.update', [
                {
                    key,
                    update: {
                        status: WAMessageStatus.ERROR,
                        messageStubParameters: isReachoutTimelocked ? [attrs.error, ACCOUNT_RESTRICTED_TEXT] : [attrs.error]
                    }
                }
            ]);
        }
    };
    /// processes a node with the given function
    /// and adds the task to the existing buffer if we're buffering events
    const processNodeWithBuffer = async (node, identifier, exec) => {
        ev.buffer();
        await execTask();
        ev.flush();
        function execTask() {
            return exec(node, false).catch(err => onUnexpectedError(err, identifier));
        }
    };
    const offlineNodeProcessor = makeOfflineNodeProcessor(new Map([
        ['message', handleMessage],
        ['call', handleCall],
        ['receipt', handleReceipt],
        ['notification', handleNotification]
    ]), {
        isWsOpen: () => ws.isOpen,
        onUnexpectedError,
        yieldToEventLoop: () => new Promise(resolve => setImmediate(resolve))
    });
    const processNode = async (type, node, identifier, exec) => {
        // Fast path: ack and drop ignored JIDs before entering the buffer/queue
        const from = node.attrs.from;
        let ignoreJid = from;
        if ((type === 'receipt' || type === 'message') && from) {
            const attrs = node.attrs;
            const senderJid = type === 'receipt' ? attrs.participant || from : from;
            const isLid = isLidUser(senderJid) || isHostedLidUser(senderJid);
            const isNodeFromMe = areJidsSameUser(senderJid, isLid ? authState.creds.me?.lid : authState.creds.me?.id);
            if (type === 'receipt') {
                ignoreJid = !isNodeFromMe || isJidGroup(from) ? from : attrs.recipient;
            }
            else if (isNodeFromMe) {
                // our own devices' messages: shouldIgnoreJid sees the chat we wrote to, never the sync itself (Baileys 7.2.3 #3145)
                if (attrs.category === 'peer') {
                    ignoreJid = undefined;
                }
                else if (attrs.recipient && !isJidMetaAI(attrs.recipient)) {
                    ignoreJid = attrs.recipient;
                }
            }
        }
        if (ignoreJid && ignoreJid !== S_WHATSAPP_NET && shouldIgnoreJid(ignoreJid)) {
            // a plain ack: ignoring a chat is the user's choice, not a failure to report to the server
            await sendMessageAck(node);
            return;
        }
        const isOffline = isOfflineNode(node);
        if (isOffline) {
            offlineNodeProcessor.enqueue(type, node);
        }
        else {
            await processNodeWithBuffer(node, identifier, exec);
        }
    };
    // recv a message
    ws.on('CB:message', async (node) => {
        await processNode('message', node, 'processing message', handleMessage);
    });
    ws.on('CB:call', async (node) => {
        await processNode('call', node, 'handling call', handleCall);
    });
    ws.on('CB:receipt', async (node) => {
        await processNode('receipt', node, 'handling receipt', handleReceipt);
    });
    ws.on('CB:notification', async (node) => {
        await processNode('notification', node, 'handling notification', handleNotification);
    });
    // Some accounts now get contacts' statuses as a top-level <status> stanza
    // instead of <message from="status@broadcast">. It isn't decoded here, but it
    // must be acked: the server ends the stream about 50 minutes later otherwise.
    ws.on('CB:status', (node) => {
        sendMessageAck(node).catch(error => onUnexpectedError(error, 'acking status'));
    });
    ws.on('CB:ack,class:message', (node) => {
        handleBadAck(node).catch(error => onUnexpectedError(error, 'handling bad ack'));
    });
    ev.on('call', async ([call]) => {
        if (!call) {
            return;
        }
        // missed call + group call notification message generation
        if (call.status === 'timeout' || (call.status === 'offer' && call.isGroup)) {
            const msg = {
                key: {
                    remoteJid: call.chatId,
                    id: call.id,
                    fromMe: false
                },
                messageTimestamp: unixTimestampSeconds(call.date)
            };
            if (call.status === 'timeout') {
                if (call.isGroup) {
                    msg.messageStubType = call.isVideo
                        ? WAMessageStubType.CALL_MISSED_GROUP_VIDEO
                        : WAMessageStubType.CALL_MISSED_GROUP_VOICE;
                }
                else {
                    msg.messageStubType = call.isVideo ? WAMessageStubType.CALL_MISSED_VIDEO : WAMessageStubType.CALL_MISSED_VOICE;
                }
            }
            else {
                msg.message = { call: { callKey: Buffer.from(call.id) } };
            }
            const protoMsg = proto.WebMessageInfo.fromObject(msg);
            await upsertMessage(protoMsg, call.offline ? 'append' : 'notify');
        }
    });
    /** timestamp of last tctoken prune run — throttles to once per 24h */
    let lastTcTokenPruneTs = 0;
    /** dedupe in-flight 463 recovery token issuance by target JID */
    const inFlight463Recoveries = new Set();
    ev.on('connection.update', ({ isOnline, connection }) => {
        if (typeof isOnline !== 'undefined') {
            sendActiveReceipts = isOnline;
            logger.trace(`sendActiveReceipts set to "${sendActiveReceipts}"`);
        }
        // Flush pending tctoken index save on disconnect to avoid writing after close
        if (connection === 'close' && tcTokenIndexTimer) {
            clearTimeout(tcTokenIndexTimer);
            tcTokenIndexTimer = undefined;
            // Best-effort flush — may fail if store is already closed
            try {
                void Promise.resolve(flushTcTokenIndex()).catch(() => { });
            }
            catch {
                /* ignore sync errors */
            }
        }
        // Prune expired tctokens when coming online, at most once per 24 hours
        // Matches WA Web's CLEAN_TC_TOKENS task
        // Note: don't gate on tcTokenKnownJids.size — the index may still be loading
        if (isOnline) {
            const now = Date.now();
            const DAY_MS = 24 * 60 * 60 * 1000;
            if (now - lastTcTokenPruneTs >= DAY_MS) {
                lastTcTokenPruneTs = now;
                void pruneExpiredTcTokens();
            }
        }
    });
    registerSocketEndHandler(() => {
        // a cache passed in by the caller can outlive this socket, so don't leave entries that block later requests
        for (const msgId of [...pendingPlaceholderResends.keys()]) {
            cancelPlaceholderResend(msgId);
        }
        if (!config.msgRetryCounterCache && msgRetryCache.close) {
            msgRetryCache.close();
        }
        if (!config.callOfferCache && callOfferCache.close) {
            callOfferCache.close();
        }
        if (!config.scheduledMessageCache && scheduledMessageCache.close) {
            scheduledMessageCache.close();
        }
        identityAssertDebounce.flushAll();
        newsletterServerIds.clear();
        sentMessageRecipients.clear();
        sendActiveReceipts = false;
    });
    registerConnectionEndHandler(() => {
        sendActiveReceipts = false;
    });
    async function pruneExpiredTcTokens() {
        try {
            await tcTokenIndexLoaded;
            // Union with the persisted index picks up JIDs added by other layers
            // (history sync) without needing inter-module wiring.
            const persisted = await readTcTokenIndex(authState.keys);
            const allJids = new Set(tcTokenKnownJids);
            for (const jid of persisted)
                allJids.add(jid);
            if (!allJids.size)
                return;
            const jids = [...allJids];
            const allTokens = await authState.keys.get('tctoken', jids);
            const writes = {};
            const survivors = new Set();
            let mutated = 0;
            for (const jid of jids) {
                const entry = allTokens[jid];
                if (!entry) {
                    // Tracked but nothing in store — drop from index.
                    mutated++;
                    continue;
                }
                const hasPeerToken = !!entry.token?.length;
                const peerTokenExpired = hasPeerToken && isTcTokenExpired(entry.timestamp);
                const hasSenderTs = entry.senderTimestamp !== undefined;
                const senderTsExpired = hasSenderTs && isTcTokenExpired(entry.senderTimestamp);
                const keepPeerToken = hasPeerToken && !peerTokenExpired;
                const keepSenderTs = hasSenderTs && !senderTsExpired;
                if (!keepPeerToken && !keepSenderTs) {
                    writes[jid] = null;
                    mutated++;
                }
                else if (peerTokenExpired && keepSenderTs) {
                    writes[jid] = { token: Buffer.alloc(0), senderTimestamp: entry.senderTimestamp };
                    survivors.add(jid);
                    mutated++;
                }
                else {
                    survivors.add(jid);
                }
            }
            if (mutated === 0)
                return;
            await authState.keys.set({
                tctoken: {
                    ...writes,
                    [TC_TOKEN_INDEX_KEY]: {
                        token: Buffer.from(JSON.stringify([...survivors]))
                    }
                }
            });
            tcTokenKnownJids.clear();
            for (const jid of survivors)
                tcTokenKnownJids.add(jid);
            logger.debug({ mutated, remaining: survivors.size }, 'pruned expired tctokens');
        }
        catch (err) {
            logger.warn({ err: err?.message }, 'failed to prune expired tctokens');
        }
    }
    return {
        ...sock,
        sendMessageAck,
        sendRetryRequest,
        rejectCall,
        fetchMessageHistory,
        requestPlaceholderResend,
        messageRetryManager,
        getCachedMessage,
        importGroupHistoryBundle
    };
};
