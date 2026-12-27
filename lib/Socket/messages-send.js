import { randomBytes } from 'node:crypto';
import { proto } from '../../WAProto/index.js';
import { HttpError, createCache } from '../Addon/index.js';
import { BIZ_BOT_SUPPORT_PAYLOAD, DEFAULT_CACHE_TTLS, WA_DEFAULT_EPHEMERAL } from '../Defaults/index.js';
import { aggregateMessageKeysNotFromMe, assertMediaContent, assertMeId, bindWaitForEvent, getContentType, promiseTimeout, decryptMediaRetryData, DEF_MEDIA_HOST, delay, encodeNewsletterMessage, extractUrlFromText, encodeSignedDeviceIdentity, encodeWAMessage, encryptMediaRetryRequest, extractDeviceJids, generateMessageIDV2, generateParticipantHashV2, generateWAMessage, generateWAMessageFromContent, getStatusCodeForMediaRetry, getUrlFromDirectPath, getWAUploadToServer, hasValidAlbumMedia, isViewOnceMessage, MessageRetryManager, extractMessageContent, getBizNodeForMessage, normalizeMessageContent, parseAndInjectE2ESessions, shouldIncludeBizBinaryNode, prepareAudioStickerMessage, prepareChatThemeMessages, isChatThemeExample, getChatThemeExamples, unixTimestampSeconds } from '../Utils/index.js';
import { buildScheduledMessageMetaNode, encryptScheduledMessage, getUnschedulableReason, pendingScheduledMessageCacheKey, SCHEDULED_MESSAGE_LIMIT_NACK_CODE, SCHEDULED_MESSAGE_RETENTION_SECONDS, sentScheduledMessageCacheKey } from '../Utils/scheduled-messages.js';
import { AssociationType, DisconnectReason, WAMessageStatus } from '../Types/index.js';
import { messageAssociationTypes } from '../Types/MessageAssociation.js';
import { isSameNewsletterUpload, newsletterMediaHandles } from '../Utils/newsletter-media.js';
import { buildLinkPreview, getUrlInfo } from '../Utils/link-preview.js';
import { makeKeyedMutex, makeMutex } from '../Utils/make-mutex.js';
import { getMessageReportingToken, shouldIncludeReportingToken } from '../Utils/reporting-utils.js';
import { buildMergedTcTokenIndexWrite, isTcTokenExpired, resolveIssuanceJid, resolveTcTokenJid, shouldSendNewTcToken, storeTcTokensFromIqResult } from '../Utils/tc-token-utils.js';
import { areJidsSameUser, assertNodeErrorFree, isJidBroadcast, getBinaryNodeChild, getBinaryNodeChildren, getBizBinaryNode, isHostedLidUser, isHostedPnUser, isJidBot, isJidGroup, isJidMetaAI, isJidNewsletter, isLidUser, isPnUser, jidDecode, jidEncode, jidNormalizedUser, PSA_WID, S_WHATSAPP_NET } from '../WABinary/index.js';
import { resolveGroupDirectRecipients, isSameAccount } from '../Utils/group-history.js';
import { AIRich } from '../MessageBuilder/index.js';
import { sendHtmlApp } from '../MessageBuilder/extras.js';
import { makeGroupHistorySender } from '../Utils/group-history-send.js';
import { createRecipientRecorder } from '../Utils/retry-recipients.js';
import { USyncQuery, USyncUser } from '../WAUSync/index.js';
import { patchInteractiveMessageForDevice, isFormMessage } from '../Utils/interactive.js';
import { mapYielding } from '../Utils/map-yielding.js';
import { buildEventResponseMessage, buildPollAddOptionMessage, buildPollVoteMessage, getPollAddOptionMetaAttrs, SECRET_ENC_TYPE, getAddonMetaAttrs, getMessageSecret, toMessageSecretBytes } from '../Utils/message-addon-send.js';
import { deviceCacheKey, matchesDeviceRoster } from './device-cache.js';
import { makeNewsletterSocket } from './newsletter.js';
// Media types WhatsApp Web sends on a channel `<plaintext mediatype>`
const NEWSLETTER_MEDIA_TYPES = new Set(['audio', 'document', 'gif', 'image', 'ptt', 'ptv', 'sticker', 'url', 'vcard', 'video']);
// The channel delivery schema defines the HD values. WA Web currently publishes this attribute for media polls.
const newsletterAssociationTypes = {
    [AssociationType.MEDIA_POLL]: 'media_poll',
    [AssociationType.HD_IMAGE_DUAL_UPLOAD]: 'hd_image_dual_upload',
    [AssociationType.HD_VIDEO_DUAL_UPLOAD]: 'hd_video_dual_upload',
    [AssociationType.HEVC_VIDEO_DUAL_UPLOAD]: 'hevc_video_dual_upload'
};
const getNewsletterMediaPayload = (message) => {
    const key = getContentType(message);
    const payload = key && message[key];
    return payload && typeof payload === 'object' ? payload : undefined;
};
/** Writes the association into `message` (the child) in the shape WhatsApp Web uses for each type */
const associateMessage = (message, associationType, parentKey, isNewsletterMutation, jid) => {
    const edit = message.message?.protocolMessage;
    // Legacy album associations are written on the outer message, including for edits.
    const attachToEdit = associationType !== AssociationType.MEDIA_ALBUM &&
        (isNewsletterMutation || (associationType === AssociationType.MEDIA_POLL && !!edit?.editedMessage));
    const child = attachToEdit ? edit?.editedMessage : message.message;
    if (!child)
        return;
    const { messageContextInfo, ...payload } = child;
    const childContext = {
        ...messageContextInfo,
        messageAssociation: { associationType, parentMessageKey: parentKey }
    };
    if (associationType === AssociationType.MEDIA_POLL) {
        const wrapped = { pollCreationOptionImageMessage: { message: payload }, messageContextInfo: childContext };
        if (attachToEdit && edit) {
            edit.editedMessage = wrapped;
        }
        else {
            message.message = wrapped;
        }
    }
    else if (associationType === AssociationType.HD_IMAGE_DUAL_UPLOAD && !isJidNewsletter(jid)) {
        // WA Web wraps HD images so clients that do not recognize the association skip the child.
        message.message = { associatedChildMessage: { message: payload }, messageContextInfo: childContext };
    }
    else {
        child.messageContextInfo = childContext;
    }
};
/** Key of a message in the ack tables. Channels and caller-supplied ids can reuse an id across destinations. */
export const newsletterAckKey = (jid, id) => JSON.stringify([jid, id]);
export const messageAckKey = (jid, id) => newsletterAckKey(isJidNewsletter(jid) ? jid : jidNormalizedUser(jid), id);
/** a `scheduledTimestamp` option in unix seconds, or 0 when it is not a valid time */
const toScheduledSeconds = (value) => {
    const seconds = value instanceof Date ? Math.floor(value.getTime() / 1000) : Math.floor(Number(value));
    return Number.isSafeInteger(seconds) && seconds > 0 ? seconds : 0;
};
export const makeMessagesSocket = (config, pendingMessageAcks = new Map(), newsletterServerIds, sentMessageRecipients) => {
    const recordRecipients = sentMessageRecipients && createRecipientRecorder(sentMessageRecipients);
    const { logger, linkPreviewImageThumbnailWidth, generateHighQualityLinkPreview, options: httpRequestOptions, patchMessageBeforeSending, cachedGroupMetadata, enableRecentMessageCache, maxMsgRetryCount } = config;
    const sock = makeNewsletterSocket(config);
    const { ev, authState, messageMutex, signalRepository, upsertMessage, query, fetchPrivacySettings, sendNode, groupMetadata, groupToggleEphemeral, registerSocketEndHandler, registerConnectionEndHandler } = sock;
    const getLIDForPN = signalRepository.lidMapping.getLIDForPN.bind(signalRepository.lidMapping);
    /**
     * Set of tctoken storage JIDs with a fire-and-forget `issuePrivacyTokens` IQ in flight.
     * Prevents duplicate IQs from rapid back-to-back sends before `senderTimestamp` persists.
     * Entries are always removed in `.finally()`, so the set is bounded by concurrency.
     */
    const inFlightTcTokenIssuance = new Set();
    const userDevicesCache = config.userDevicesCache ||
        createCache({
            ttl: DEFAULT_CACHE_TTLS.USER_DEVICES // 5 minutes
        });
    // Remembers recently relayed messages so a retryable server nack can resend them without getMessage()
    const outboundResendCache = config.outboundResendCache ||
        createCache({
            ttl: DEFAULT_CACHE_TTLS.OUTBOUND_RESEND // 1 minute
        });
    /**
     * Ids of structured interactive sends (interactive, replyButtons, list). They carry the plain `<biz>` node
     * WA Web uses (Baileys 7.2.4), on the first send and on every resend, instead of the hosted legacy node.
     */
    const plainBizMessageIds = createCache({
        ttl: DEFAULT_CACHE_TTLS.MSG_RETRY
    });
    /** scheduled messages waiting to be revealed or posted, and reveal keys that came before their message */
    const scheduledMessageCache = config.scheduledMessageCache ||
        createCache({
            ttl: SCHEDULED_MESSAGE_RETENTION_SECONDS // 30 days, the reveal key retention in WA Web
        });
    const rememberOutboundMessage = (messageId, jid, message) => {
        if (!messageId || !message) {
            return;
        }
        try {
            outboundResendCache.set(messageId, { jid, message });
        }
        catch {
            // caching is best-effort, never break a send because of it
        }
    };
    /** Serializes writes to userDevicesCache across USync refresh and device-notification handling. */
    const devicesMutex = makeMutex();
    // Initialize message retry manager if enabled
    const messageRetryManager = enableRecentMessageCache ? new MessageRetryManager(logger, maxMsgRetryCount) : null;
    // Prevent race conditions in Signal session encryption by user
    const encryptionMutex = makeKeyedMutex();
    // Prevent race conditions in media connection refresh
    const mediaConnMutex = makeKeyedMutex();
    let mediaConn;
    /** Per-socket media host; updated whenever media_conn is fetched. Defaults to the public WhatsApp host. */
    let mediaHost = DEF_MEDIA_HOST;
    const refreshMediaConn = async (forceGet = false) => {
        return mediaConnMutex.mutex('media-conn', async () => {
            const media = await mediaConn;
            if (!media || forceGet || new Date().getTime() - media.fetchDate.getTime() > media.ttl * 1000) {
                mediaConn = (async () => {
                    const result = await query({
                        tag: 'iq',
                        attrs: {
                            type: 'set',
                            xmlns: 'w:m',
                            to: S_WHATSAPP_NET
                        },
                        content: [{ tag: 'media_conn', attrs: {} }]
                    });
                    const mediaConnNode = getBinaryNodeChild(result, 'media_conn');
                    // TODO: explore full length of data that whatsapp provides
                    const node = {
                        hosts: getBinaryNodeChildren(mediaConnNode, 'host').map(({ attrs }) => ({
                            hostname: attrs.hostname,
                            maxContentLengthBytes: +attrs.maxContentLengthBytes
                        })),
                        auth: mediaConnNode.attrs.auth,
                        ttl: +mediaConnNode.attrs.ttl,
                        fetchDate: new Date()
                    };
                    logger.debug('fetched media conn');
                    if (node.hosts[0]) {
                        mediaHost = node.hosts[0].hostname;
                    }
                    return node;
                })();
            }
            return mediaConn;
        });
    };
    /**
     * generic send receipt function
     * used for receipts of phone call, read, delivery etc.
     * */
    const sendReceipt = async (jid, participant, messageIds, type) => {
        if (!messageIds || messageIds.length === 0) {
            throw new HttpError('missing ids in receipt');
        }
        const node = {
            tag: 'receipt',
            attrs: {
                id: messageIds[0]
            }
        };
        const isReadReceipt = type === 'read' || type === 'read-self';
        if (isReadReceipt) {
            node.attrs.t = unixTimestampSeconds().toString();
        }
        if (type === 'sender' && (isPnUser(jid) || isLidUser(jid) || isHostedPnUser(jid) || isHostedLidUser(jid))) {
            node.attrs.recipient = jidNormalizedUser(jid);
            node.attrs.to = participant;
        }
        else {
            node.attrs.to = jid;
            if (participant) {
                node.attrs.participant = participant;
            }
        }
        if (type) {
            node.attrs.type = type;
        }
        const remainingMessageIds = messageIds.slice(1);
        if (remainingMessageIds.length) {
            node.content = [
                {
                    tag: 'list',
                    attrs: {},
                    content: remainingMessageIds.map(id => ({
                        tag: 'item',
                        attrs: { id }
                    }))
                }
            ];
        }
        logger.debug({ attrs: node.attrs, messageIds }, 'sending receipt for messages');
        await sendNode(node);
    };
    /** Correctly bulk send receipts to multiple chats, participants */
    const sendReceipts = async (keys, type) => {
        const recps = aggregateMessageKeysNotFromMe(keys);
        for (const { jid, participant, messageIds } of recps) {
            await sendReceipt(jid, participant, messageIds, type);
        }
    };
    /** Bulk read messages. Keys can be from different chats & participants */
    const readMessages = async (keys) => {
        const privacySettings = await fetchPrivacySettings();
        // based on privacy settings, we have to change the read type
        const readType = privacySettings.readreceipts === 'all' ? 'read' : 'read-self';
        await sendReceipts(keys, readType);
    };
    /** Fetch all the devices we've to send a message to */
    const getUSyncDevices = async (jids, useCache, ignoreZeroDevices) => {
        const deviceResults = [];
        if (!useCache) {
            logger.debug('not using cache for devices');
        }
        const toFetch = [];
        const requests = jids
            .map(jid => {
            const decoded = jidDecode(jid);
            const user = decoded?.user;
            const device = decoded?.device;
            const isExplicitDevice = typeof device === 'number' && device >= 0;
            if (isExplicitDevice && user) {
                deviceResults.push({
                    user,
                    device,
                    jid
                });
                return null;
            }
            jid = jidNormalizedUser(jid);
            return decoded ? { jid, key: deviceCacheKey(decoded) } : null;
        })
            .filter(jid => jid !== null);
        let mgetDevices;
        if (useCache && userDevicesCache.mget) {
            const usersToFetch = requests.map(j => j.key);
            mgetDevices = await userDevicesCache.mget(usersToFetch);
        }
        for (const { jid, key } of requests) {
            if (useCache) {
                const devices = mgetDevices?.[key] || (userDevicesCache.mget ? undefined : await userDevicesCache.get(key));
                if (devices && matchesDeviceRoster(key, devices)) {
                    const devicesWithJid = devices.map(d => ({
                        ...d,
                        jid: jidEncode(d.user, d.server, d.device)
                    }));
                    deviceResults.push(...devicesWithJid);
                    logger.trace({ key }, 'using cache for devices');
                }
                else {
                    toFetch.push(jid);
                }
            }
            else {
                toFetch.push(jid);
            }
        }
        if (!toFetch.length) {
            return deviceResults;
        }
        const query = new USyncQuery().withContext('message').withDeviceProtocol().withLIDProtocol();
        for (const jid of toFetch) {
            query.withUser(new USyncUser().withId(jid)); // todo: investigate - the idea here is that <user> should have an inline lid field with the lid being the pn equivalent
        }
        const result = await sock.executeUSyncQuery(query);
        if (result) {
            // TODO: LID MAP this stuff (lid protocol will now return lid with devices)
            const lidResults = result.list.filter(a => !!a.lid);
            if (lidResults.length > 0) {
                const isLid = (jid) => Boolean(isLidUser(jid) || isHostedLidUser(jid));
                const isPn = (jid) => Boolean(isPnUser(jid) || isHostedPnUser(jid));
                // Only pairs with both a LID side and a PN side can establish or update a LID-PN mapping.
                // Device queries addressed by LID echo the same LID back in <lid val="..."> without a PN;
                // treat those as already-addressed LIDs instead of newly mapped ones.
                const lidPnPairs = [];
                const newLids = [];
                const knownLids = [];
                for (const item of lidResults) {
                    const lid = item.lid;
                    const id = item.id;
                    if (isLid(lid) && isPn(id)) {
                        lidPnPairs.push({ lid, pn: id });
                    }
                    else if (isPn(lid) && isLid(id)) {
                        lidPnPairs.push({ lid: id, pn: lid });
                    }
                    else {
                        knownLids.push(lid);
                    }
                }
                if (lidPnPairs.length > 0) {
                    logger.trace('Storing LID maps from device call');
                    // Read what is already mapped before storing, so a mapping this reply adds or changes
                    // can be told apart from one we already had. Local lookup only: no USync round trip.
                    const knownLidUserByPnUser = new Map();
                    const existing = await signalRepository.lidMapping.getLIDsForPNs(lidPnPairs.map(p => p.pn), { useUSync: false });
                    for (const { pn, lid } of existing || []) {
                        const pnUser = jidDecode(pn)?.user;
                        const lidUser = jidDecode(lid)?.user;
                        if (pnUser && lidUser)
                            knownLidUserByPnUser.set(pnUser, lidUser);
                    }
                    await signalRepository.lidMapping.storeLIDPNMappings(lidPnPairs);
                    for (const { lid, pn } of lidPnPairs) {
                        const pnUser = jidDecode(pn)?.user;
                        const lidUser = jidDecode(lid)?.user;
                        if (pnUser && lidUser && knownLidUserByPnUser.get(pnUser) === lidUser) {
                            knownLids.push(lid);
                        }
                        else {
                            newLids.push(lid);
                        }
                    }
                }
                // Force-refresh sessions only for newly mapped LIDs to align identity addressing.
                // This runs on every device-cache miss: forcing known LIDs replaced the open session
                // with each contact's primary device on almost every send.
                if (newLids.length) {
                    try {
                        await assertSessions(newLids, true);
                    }
                    catch (err) {
                        logger.warn({ err, count: newLids.length }, 'failed to assert sessions for newly mapped LIDs');
                    }
                }
                if (knownLids.length) {
                    try {
                        await assertSessions(knownLids);
                    }
                    catch (err) {
                        logger.warn({ err, count: knownLids.length }, 'failed to assert sessions for known LIDs');
                    }
                }
            }
            const extracted = extractDeviceJids(result?.list, authState.creds.me.id, authState.creds.me.lid, ignoreZeroDevices);
            const deviceMap = {};
            for (const item of extracted) {
                const key = deviceCacheKey(item);
                (deviceMap[key] ?? (deviceMap[key] = [])).push(item);
                deviceResults.push({ ...item, jid: jidEncode(item.user, item.server, item.device) });
            }
            await devicesMutex.mutex(async () => {
                if (userDevicesCache.mset) {
                    // if the cache supports mset, we can set all devices in one go
                    await userDevicesCache.mset(Object.entries(deviceMap).map(([key, value]) => ({ key, value })));
                }
                else {
                    for (const key in deviceMap) {
                        if (deviceMap[key])
                            await userDevicesCache.set(key, deviceMap[key]);
                    }
                }
            });
            const userDeviceUpdates = {};
            // Migration looks up device-list by phone number only. A LID
            // roster cannot authoritatively replace that inventory.
            for (const [key, devices] of Object.entries(deviceMap)) {
                const first = devices[0];
                if (first && isPnUser(key))
                    userDeviceUpdates[first.user] = devices.map(d => String(d.device ?? 0));
            }
            if (Object.keys(userDeviceUpdates).length > 0) {
                try {
                    await authState.keys.set({ 'device-list': userDeviceUpdates });
                    logger.debug({ userCount: Object.keys(userDeviceUpdates).length }, 'stored user device lists for bulk migration');
                }
                catch (error) {
                    logger.warn({ error }, 'failed to store user device lists');
                }
            }
        }
        return deviceResults;
    };
    /**
     * Update Member Label
     */
    const updateMemberLabel = (jid, memberLabel) => {
        return relayMessage(jid, {
            protocolMessage: {
                type: proto.Message.ProtocolMessage.Type.GROUP_MEMBER_LABEL_CHANGE,
                memberLabel: {
                    label: memberLabel?.slice(0, 30),
                    labelTimestamp: unixTimestampSeconds()
                }
            }
        }, {
            additionalNodes: [
                {
                    tag: 'meta',
                    attrs: {
                        tag_reason: 'user_update',
                        appdata: 'member_tag'
                    },
                    content: undefined
                }
            ]
        });
    };
    const assertSessions = async (jids, force) => {
        let didFetchNewSession = false;
        const uniqueJids = [...new Set(jids)];
        const jidsRequiringFetch = [];
        logger.debug({ jids }, 'assertSessions call with jids');
        for (const jid of uniqueJids) {
            if (!force) {
                const sessionValidation = await signalRepository.validateSession(jid);
                if (sessionValidation.exists) {
                    continue;
                }
            }
            jidsRequiringFetch.push(jid);
        }
        if (jidsRequiringFetch.length) {
            // LID if mapped, otherwise original
            const wireJids = [
                ...jidsRequiringFetch.filter(jid => !!isLidUser(jid) || !!isHostedLidUser(jid)),
                ...((await signalRepository.lidMapping.getLIDsForPNs(jidsRequiringFetch.filter(jid => !!isPnUser(jid) || !!isHostedPnUser(jid)))) || []).map(a => a.lid)
            ];
            logger.debug({ jidsRequiringFetch, wireJids }, 'fetching sessions');
            const result = await query({
                tag: 'iq',
                attrs: {
                    xmlns: 'encrypt',
                    type: 'get',
                    to: S_WHATSAPP_NET
                },
                content: [
                    {
                        tag: 'key',
                        attrs: {},
                        content: wireJids.map(jid => {
                            const attrs = { jid };
                            if (force)
                                attrs.reason = 'identity';
                            return { tag: 'user', attrs };
                        })
                    }
                ]
            });
            await parseAndInjectE2ESessions(result, signalRepository);
            didFetchNewSession = true;
        }
        return didFetchNewSession;
    };
    /**
     * Fetches the missing sessions before a fan-out without failing the send when WhatsApp refuses the keys of
     * some devices (a removed companion still in the device cache gets an <error> in its <user>). Like
     * WAWebSendMsgCreateFanoutStanza, which logs a failed ensureE2ESessions and goes on, devices left without a
     * session fail to encrypt and are dropped from the fan-out. Returns the fetch error, so a send that then
     * reaches no device fails with it.
     */
    const assertSessionsForSend = async (jids) => {
        try {
            await assertSessions(jids);
            return undefined;
        }
        catch (err) {
            logger.warn({ err, count: jids.length }, 'could not fetch every session, sending to the devices that have one');
            return err;
        }
    };
    const sendPeerDataOperationMessage = async (pdoMessage) => {
        //TODO: for later, abstract the logic to send a Peer Message instead of just PDO - useful for App State Key Resync with phone
        if (!authState.creds.me?.id) {
            throw new HttpError('Not authenticated');
        }
        const protocolMessage = {
            protocolMessage: {
                peerDataOperationRequestMessage: pdoMessage,
                type: proto.Message.ProtocolMessage.Type.PEER_DATA_OPERATION_REQUEST_MESSAGE
            }
        };
        const meJid = jidNormalizedUser(authState.creds.me.id);
        const isHistorySync = pdoMessage.peerDataOperationRequestType === proto.Message.PeerDataOperationRequestType.HISTORY_SYNC_ON_DEMAND;
        const msgId = await relayMessage(meJid, protocolMessage, {
            additionalAttributes: {
                category: 'peer',
                push_priority: 'high_force',
                // WhatsApp Web attaches privacy_sensitive="1" only to on-demand history sync PDO stanzas
                ...(isHistorySync ? { privacy_sensitive: '1' } : {})
            },
            additionalNodes: [
                {
                    tag: 'meta',
                    attrs: { appdata: 'default' }
                }
            ]
        });
        return msgId;
    };
    const createParticipantNodes = async (recipientJids, message, extraAttrs, dsmMessage, 
    /** Baileys 7.2.2: return no nodes instead of throwing when none of the recipients can be encrypted for */
    optional = false, 
    /** Baileys 7.3.0: adapt interactive copy buttons to each device, unless the caller returned per-recipient patches */
    patchInteractive = false) => {
        if (!recipientJids.length) {
            return { nodes: [], shouldIncludeDeviceIdentity: false };
        }
        const patched = await patchMessageBeforeSending(message, recipientJids);
        const perRecipient = Array.isArray(patched);
        const patchedMessages = perRecipient
            ? patched
            : recipientJids.map(jid => ({ recipientJid: jid, message: patched }));
        let shouldIncludeDeviceIdentity = false;
        const meId = authState.creds.me.id;
        const meLid = authState.creds.me?.lid;
        const meLidUser = meLid ? jidDecode(meLid)?.user : null;
        // Baileys 7.3.0 #2957: encryption is CPU-bound, and a large group has thousands of devices
        const encryptedNodes = await mapYielding(patchedMessages, async ({ recipientJid: jid, message: patchedMessage }) => {
            try {
                if (!jid)
                    return null;
                let msgToEncrypt = patchedMessage;
                if (dsmMessage) {
                    const { user: targetUser } = jidDecode(jid);
                    const { user: ownPnUser } = jidDecode(meId);
                    const ownLidUser = meLidUser;
                    const isOwnUser = targetUser === ownPnUser || (ownLidUser && targetUser === ownLidUser);
                    const isExactSenderDevice = jid === meId || (meLid && jid === meLid);
                    if (isOwnUser && !isExactSenderDevice) {
                        msgToEncrypt = dsmMessage;
                        logger.debug({ jid, targetUser }, 'Using DSM for own device');
                    }
                }
                if (patchInteractive && !perRecipient) {
                    msgToEncrypt = patchInteractiveMessageForDevice(msgToEncrypt, jid);
                }
                const bytes = encodeWAMessage(msgToEncrypt);
                const mutexKey = jid;
                const node = await encryptionMutex.mutex(mutexKey, async () => {
                    const { type, ciphertext } = await signalRepository.encryptMessage({ jid, data: bytes });
                    if (type === 'pkmsg') {
                        shouldIncludeDeviceIdentity = true;
                    }
                    return {
                        tag: 'to',
                        attrs: { jid },
                        content: [
                            {
                                tag: 'enc',
                                attrs: { v: '2', type, ...(extraAttrs || {}) },
                                content: ciphertext
                            }
                        ]
                    };
                });
                return node;
            }
            catch (err) {
                logger.error({ jid, err }, 'Failed to encrypt for recipient');
                return null;
            }
        });
        const nodes = encryptedNodes.filter(node => node !== null);
        if (recipientJids.length > 0 && nodes.length === 0 && !optional) {
            throw new HttpError('All encryptions failed', { statusCode: 500 });
        }
        return { nodes, shouldIncludeDeviceIdentity };
    };
    /**
     * Sends a post, edit or delete to a channel, the way WhatsApp Web does.
     * `newsletterMutation` is 'edit' or 'revoke': the stanza reuses the post id, carries `edit` 3 or 8,
     * and the call returns after the server acknowledged it.
     */
    const relayNewsletterMessage = async (jid, message, { msgId, additionalAttributes, additionalNodes, newsletterSubscriberOnly, newsletterMutation, newsletterMessage, newsletterReactionServerId, newsletterReactionTargetId }) => {
        const originalPayload = getNewsletterMediaPayload(normalizeMessageContent(message) ?? message);
        const patched = newsletterMutation === 'revoke'
            ? {}
            : (patchMessageBeforeSending ? await patchMessageBeforeSending(message, []) : message);
        const normalizedMessage = normalizeMessageContent(patched) ?? patched;
        // Baileys 7.2.3 #3141: channel reactions are <reaction code="..."/> addressed by the post's server_id (edit="7" when revoking)
        if (!newsletterMutation && normalizedMessage.reactionMessage) {
            const reactionKey = normalizedMessage.reactionMessage.key;
            if (typeof reactionKey?.remoteJid === 'string' &&
                jidNormalizedUser(reactionKey.remoteJid) !== jidNormalizedUser(jid)) {
                throw new HttpError('Channel reaction key must match the destination channel', { statusCode: 400 });
            }
            // patchMessageBeforeSending may change the target, so the saved server ID only applies to the original one
            const savedServerId = newsletterReactionServerId && reactionKey?.id === newsletterReactionTargetId
                ? newsletterReactionServerId
                : undefined;
            const serverId = reactionKey?.server_id ||
                savedServerId ||
                (reactionKey?.id ? newsletterServerIds?.get(newsletterAckKey(jid, reactionKey.id)) : undefined);
            if (!serverId) {
                throw new HttpError('Channel reactions require the original server ID (server_id). Wait for the ACK or use the key from messages.update.', { statusCode: 400 });
            }
            const reaction = normalizedMessage.reactionMessage.text;
            const reactionStanza = {
                tag: 'message',
                attrs: {
                    to: jid,
                    id: msgId,
                    type: 'reaction',
                    server_id: serverId,
                    ...(reaction ? {} : { edit: '7' }),
                    ...(additionalAttributes || {})
                },
                content: [
                    {
                        tag: 'reaction',
                        attrs: reaction ? { code: reaction } : {}
                    }
                ]
            };
            logger.debug({ msgId, serverId }, `sending newsletter reaction to ${jid}`);
            await sendWithAckTracking(reactionStanza, true, false);
            // the server accepted it. The reaction keeps its own key: server_id belongs to the post.
            if (newsletterMessage) {
                newsletterMessage.status = WAMessageStatus.SERVER_ACK;
            }
            return;
        }
        let mediaType = normalizedMessage.extendedTextMessage?.matchedText?.trim()
            ? 'url'
            : normalizedMessage.ptvMessage
                ? 'ptv'
                : getMediaType(normalizedMessage);
        if (mediaType === '1p_sticker' || mediaType === 'avatar_sticker' || mediaType === 'genai_sticker') {
            mediaType = 'sticker';
        }
        const isMedia = NEWSLETTER_MEDIA_TYPES.has(mediaType);
        // A hook can clone a media payload or replace its upload in place,
        // so the handle is used only while the sent payload still points at its upload.
        const payload = getNewsletterMediaPayload(normalizedMessage);
        const entry = (payload && newsletterMediaHandles.get(payload)) ||
            (originalPayload && newsletterMediaHandles.get(originalPayload));
        const handle = entry && payload && isSameNewsletterUpload(entry, payload) ? entry.handle : undefined;
        const pollCreation = normalizedMessage.pollCreationMessage ??
            normalizedMessage.pollCreationMessageV2 ??
            normalizedMessage.pollCreationMessageV3 ??
            normalizedMessage.pollCreationMessageV5 ??
            normalizedMessage.pollCreationMessageV6;
        const isPollResult = !!(normalizedMessage.pollResultSnapshotMessage || normalizedMessage.pollResultSnapshotMessageV3);
        const type = isMedia
            ? 'media'
            : newsletterMutation
                ? 'text'
                : pollCreation || isPollResult
                    ? 'poll'
                    : getMessageType(normalizedMessage);
        // WA Web merges every meta attribute into one <meta> child. Callers' own <meta> nodes
        // (for example quiz polls) are folded in first, so the channel gets a single <meta>.
        const meta = {};
        const extraNodes = [];
        for (const node of additionalNodes || []) {
            if (node?.tag === 'meta' && !node.content) {
                for (const [name, value] of Object.entries(node.attrs || {})) {
                    if (value !== undefined)
                        meta[name] = value;
                }
            }
            else {
                extraNodes.push(node);
            }
        }
        if (!newsletterMutation && pollCreation) {
            meta.polltype ?? (meta.polltype = 'creation');
            meta.contenttype = pollCreation.pollContentType === proto.Message.PollContentType.IMAGE ? 'image' : 'text';
        }
        else if (!newsletterMutation && isPollResult) {
            meta.polltype = 'result_snapshot';
        }
        const associationType = patched.messageContextInfo?.messageAssociation?.associationType;
        const wireAssociation = typeof associationType === 'number' ? newsletterAssociationTypes[associationType] : undefined;
        if (!newsletterMutation && isMedia && wireAssociation) {
            meta.message_association_type = wireAssociation;
        }
        if (newsletterSubscriberOnly === true && (type === 'text' || isMedia || pollCreation || isPollResult)) {
            meta.is_wamo_sub = 'true';
        }
        const binaryNodeContent = [];
        if (Object.keys(meta).length) {
            binaryNodeContent.push({ tag: 'meta', attrs: meta });
        }
        binaryNodeContent.push(...extraNodes);
        binaryNodeContent.push({
            tag: 'plaintext',
            attrs: isMedia ? { mediatype: mediaType } : {},
            ...(newsletterMutation === 'revoke' ? {} : { content: encodeNewsletterMessage(patched) })
        });
        const stanza = {
            tag: 'message',
            attrs: {
                to: jid,
                id: msgId,
                type,
                ...(!newsletterMutation && isMedia && handle ? { media_id: handle } : {}),
                ...(newsletterMutation ? { edit: newsletterMutation === 'edit' ? '3' : '8' } : {}),
                ...(additionalAttributes || {})
            },
            content: binaryNodeContent
        };
        logger.debug({ msgId }, `sending newsletter message to ${jid}`);
        const serverId = await sendWithAckTracking(stanza, !!newsletterMutation, !newsletterMutation);
        if (serverId && newsletterMessage) {
            newsletterMessage.key.server_id = serverId;
            newsletterMessage.status = WAMessageStatus.SERVER_ACK;
        }
    };
    const relayMessage = async (jid, message, { messageId: msgId, participant, additionalAttributes, additionalNodes, useUserDevicesCache, useCachedGroupMetadata, addBizAttributes, statusJidList, newsletterSubscriberOnly, newsletterMutation, newsletterMessage, newsletterReactionServerId, newsletterReactionTargetId, mediaType: forcedMediaType, messageType: forcedMessageType, awaitServerAck, groupDirectReceivers } = {}) => {
        const meId = assertMeId(authState.creds);
        const meLid = authState.creds.me?.lid;
        const isRetryResend = Boolean(participant?.jid);
        let shouldIncludeDeviceIdentity = isRetryResend;
        const statusJid = 'status@broadcast';
        const { user, server } = jidDecode(jid);
        const isGroup = server === 'g.us';
        const isStatus = jid === statusJid;
        const isLid = server === 'lid';
        const isNewsletter = server === 'newsletter';
        const isGroupOrStatus = isGroup || isStatus;
        const finalJid = jid;
        msgId = msgId || generateMessageIDV2(meId);
        // history bundles only ever go to the receivers they name, never to the whole group
        const historyBundle = normalizeMessageContent(message)?.messageHistoryBundle;
        if (historyBundle && !participant && !groupDirectReceivers) {
            groupDirectReceivers = historyBundle.messageHistoryMetadata?.historyReceivers || [];
        }
        if (!isRetryResend && !newsletterMutation) {
            rememberOutboundMessage(msgId, jid, message);
        }
        if (isNewsletter) {
            // channels are not encrypted: no key transaction, and a mutation waits for its ack here
            await relayNewsletterMessage(jid, message, { msgId, additionalAttributes, additionalNodes, newsletterSubscriberOnly, newsletterMutation, newsletterMessage, newsletterReactionServerId, newsletterReactionTargetId });
            return msgId;
        }
        // Baileys 7.2.3 #3150: a reaction to a contact's status goes to the poster and to our own devices, not to a status audience
        const normalizedMsg = normalizeMessageContent(message);
        const statusReactionKey = isStatus
            ? (normalizedMsg?.reactionMessage?.key ?? normalizedMsg?.encReactionMessage?.targetMessageKey ?? undefined)
            : undefined;
        const isStatusReaction = isStatus && Boolean(normalizedMsg?.reactionMessage || normalizedMsg?.encReactionMessage);
        useUserDevicesCache = useUserDevicesCache !== false;
        useCachedGroupMetadata = useCachedGroupMetadata !== false && !isStatus;
        const participants = [];
        const destinationJid = !isStatus ? finalJid : statusJid;
        const binaryNodeContent = [];
        const devices = [];
        let reportingMessage;
        const meMsg = {
            deviceSentMessage: {
                destinationJid,
                message
            },
            messageContextInfo: message.messageContextInfo
        };
        const extraAttrs = {};
        /** who was meant to get this group / status message */
        let retryRecipients;
        /** a direct send inside a group: nobody outside retryRecipients may get it, also not on a retry */
        let strictRetryRecipients = false;
        if (participant) {
            // Prevent double encryption by excluding retry resends from regular fan-out (479).
            if (participant && !isGroup && !isStatus) {
                additionalAttributes = { ...additionalAttributes, device_fanout: 'false' };
            }
        }
        await authState.keys.transaction(async () => {
            // Lia@Changes 02-02-26 --- Normalize message first to extract the original message and valid media type
            const innerMessage = normalizeMessageContent(message);
            const mediaType = forcedMediaType ?? getMediaType(innerMessage);
            if (mediaType) {
                extraAttrs['mediatype'] = mediaType;
            }
            // WA Web marks the HD copy of an image so the server links it to the standard-quality parent
            if (message.messageContextInfo?.messageAssociation?.associationType === AssociationType.HD_IMAGE_DUAL_UPLOAD) {
                binaryNodeContent.push({ tag: 'meta', attrs: { message_association_type: 'hd_image_dual_upload' } });
            }
            // Lia@Changes 02-02-26 --- Add keepInChat, editedMessage, mediaNotifyMessage and pollUpdateMessage
            const isNeedMetaAttrs = innerMessage?.pinInChatMessage || innerMessage?.keepInChatMessage || innerMessage?.reactionMessage;
            // Lia@Changes 12-05-26 --- Add groupStatusMessage attributes
            const isGroupStatus = message?.groupStatusMessage || message?.groupStatusMessageV2;
            const isPollUpdate = innerMessage?.pollUpdateMessage;
            const isViewOnce = isViewOnceMessage(message);
            if (isNeedMetaAttrs || isGroupStatus || isPollUpdate || isViewOnce) {
                const metaAttrs = {};
                if (isNeedMetaAttrs) {
                    metaAttrs.content_type = 'add_on';
                }
                if (isPollUpdate && !isGroupStatus) {
                    metaAttrs.polltype = 'vote';
                }
                if (isGroupStatus) {
                    metaAttrs.is_group_status = 'true';
                }
                if (isViewOnce) {
                    metaAttrs.view_once = 'true';
                }
                binaryNodeContent.push({
                    tag: 'meta',
                    attrs: metaAttrs,
                    content: undefined
                });
            }
            if (isNeedMetaAttrs || innerMessage?.protocolMessage?.memberLabel || innerMessage?.protocolMessage?.editedMessage || innerMessage?.protocolMessage?.mediaNotifyMessage || innerMessage?.messageHistoryNotice) {
                extraAttrs['decrypt-fail'] = 'hide'; // todo: expand for reactions and other types
            }
            // Lia@Changes 02-02-26 --- Add native_flow_name to extraAttrs when sending interactiveResponseMessage
            if (innerMessage?.interactiveResponseMessage?.nativeFlowResponseMessage) {
                extraAttrs['native_flow_name'] = innerMessage.interactiveResponseMessage.nativeFlowResponseMessage.name;
            }
            if (groupDirectReceivers && !isRetryResend) {
                if (!isGroup) {
                    throw new HttpError('a group direct send needs a group jid', { statusCode: 400 });
                }
                // the live roster, never a cache: only current participants may get the history
                const groupData = await groupMetadata(jid);
                const groupParticipants = groupData?.participants || [];
                const departed = groupDirectReceivers.filter(receiver => !resolveGroupDirectRecipients([receiver], groupParticipants).length);
                if (departed.length) {
                    throw new HttpError('some receivers are no longer participants of the group', { statusCode: 409, data: { receivers: departed } });
                }
                const recipients = resolveGroupDirectRecipients(groupDirectReceivers, groupParticipants);
                if (!recipients.length) {
                    throw new HttpError('no receivers given for a group direct send', { statusCode: 400 });
                }
                const addressingMode = groupData?.addressingMode || 'lid';
                additionalAttributes = {
                    ...additionalAttributes,
                    addressing_mode: addressingMode,
                    ...(groupData?.ephemeralDuration > 0 ? { expiration: groupData.ephemeralDuration.toString() } : {})
                };
                const meForGroup = jidNormalizedUser(addressingMode === 'lid' && meLid ? meLid : meId);
                const groupDevices = await getUSyncDevices([...recipients, meForGroup], !!useUserDevicesCache, false);
                const { user: mePnUser } = jidDecode(meId);
                const meLidUser = meLid ? jidDecode(meLid).user : undefined;
                const meRecipients = [];
                const otherRecipients = [];
                for (const device of groupDevices) {
                    if (device.jid === meId || device.jid === meLid || isJidBot(device.jid)) {
                        continue;
                    }
                    if (device.user === mePnUser || device.user === meLidUser) {
                        meRecipients.push(device.jid);
                    }
                    else {
                        otherRecipients.push(device.jid);
                    }
                }
                const sessionError = await assertSessionsForSend([...meRecipients, ...otherRecipients]);
                const [meResult, otherResult] = await Promise.all([
                    createParticipantNodes(meRecipients, meMsg, extraAttrs, undefined, !!otherRecipients.length),
                    createParticipantNodes(otherRecipients, message, extraAttrs)
                ]).catch((err) => {
                    throw sessionError ?? err;
                });
                // every receiver needs at least one device node, or the bundle would name someone it never reached
                const delivered = new Set(otherResult.nodes.map(node => jidDecode(node.attrs.jid)?.user));
                const undelivered = recipients.filter(recipient => {
                    const recipientUser = jidDecode(recipient)?.user;
                    return recipientUser !== mePnUser && recipientUser !== meLidUser && !delivered.has(recipientUser);
                });
                if (undelivered.length) {
                    throw new HttpError('could not encrypt the message for every receiver', { statusCode: 500, data: { receivers: undelivered } });
                }
                participants.push(...meResult.nodes, ...otherResult.nodes);
                const chosen = new Set(recipients);
                retryRecipients = groupParticipants
                    .filter(p => chosen.has(jidNormalizedUser(p.id)))
                    .flatMap(p => [p.id, p.lid, p.phoneNumber]);
                strictRetryRecipients = true;
                shouldIncludeDeviceIdentity = shouldIncludeDeviceIdentity || meResult.shouldIncludeDeviceIdentity || otherResult.shouldIncludeDeviceIdentity;
                // a bundle carries per-message reporting tokens in additionalNodes instead
                reportingMessage = undefined;
                binaryNodeContent.push({ tag: 'enc', attrs: { v: '2', type: 'skmsg', ...extraAttrs } });
            }
            else if (isGroupOrStatus && !isRetryResend && !isStatusReaction) {
                const [groupData, senderKeyMap] = await Promise.all([
                    (async () => {
                        let groupData = useCachedGroupMetadata && cachedGroupMetadata ? await cachedGroupMetadata(jid) : undefined; // todo: should we rely on the cache specially if the cache is outdated and the metadata has new fields?
                        if (groupData && Array.isArray(groupData?.participants)) {
                            logger.trace({ jid, participants: groupData.participants.length }, 'using cached group metadata');
                        }
                        else if (!isStatus) {
                            groupData = await groupMetadata(jid); // TODO: start storing group participant list + addr mode in Signal & stop relying on this
                        }
                        return groupData;
                    })(),
                    (async () => {
                        if (!participant && !isStatus) {
                            // what if sender memory is less accurate than the cached metadata
                            // on participant change in group, we should do sender memory manipulation
                            const result = await authState.keys.get('sender-key-memory', [jid]); // TODO: check out what if the sender key memory doesn't include the LID stuff now?
                            return result[jid] || {};
                        }
                        return {};
                    })()
                ]);
                const participantsList = groupData ? groupData.participants.map(p => p.id) : [];
                if (isGroup && groupData?.participants?.length) {
                    retryRecipients = groupData.participants.flatMap(p => [p.id, p.lid, p.phoneNumber]);
                }
                else if (isStatus) {
                    retryRecipients = [...(statusJidList || [])];
                }
                if (groupData?.ephemeralDuration && groupData.ephemeralDuration > 0) {
                    additionalAttributes = {
                        ...additionalAttributes,
                        expiration: groupData.ephemeralDuration.toString()
                    };
                }
                if (isStatus && statusJidList) {
                    participantsList.push(...statusJidList);
                }
                const additionalDevices = await getUSyncDevices(participantsList, !!useUserDevicesCache, false);
                // Cached device lists can include this socket even when a fresh lookup excludes it.
                const senderDevice = jidDecode(meId).device ?? 0;
                const isOwnJid = (jid) => areJidsSameUser(jid, meId) || (!!meLid && areJidsSameUser(jid, meLid));
                for (const device of additionalDevices) {
                    if ((device.device ?? 0) !== senderDevice || !isOwnJid(device.jid)) {
                        devices.push(device);
                        retryRecipients?.push(device.jid);
                    }
                }
                if (isGroup) {
                    additionalAttributes = {
                        ...additionalAttributes,
                        addressing_mode: groupData?.addressingMode || 'lid'
                    };
                }
                const patched = await patchMessageBeforeSending(message);
                if (Array.isArray(patched)) {
                    throw new HttpError('Per-jid patching is not supported in groups');
                }
                const bytes = encodeWAMessage(patched);
                reportingMessage = patched;
                const groupAddressingMode = additionalAttributes?.['addressing_mode'] || groupData?.addressingMode || 'lid';
                const groupSenderIdentity = groupAddressingMode === 'lid' && meLid ? meLid : meId;
                const { ciphertext, senderKeyDistributionMessage } = await signalRepository.encryptGroupMessage({
                    group: destinationJid,
                    data: bytes,
                    meId: groupSenderIdentity
                });
                const senderKeyRecipients = [];
                const anyDeviceHasKey = devices.some(device => !!senderKeyMap[device.jid]);
                for (const device of devices) {
                    const deviceJid = device.jid;
                    const hasKey = !!senderKeyMap[deviceJid];
                    if ((!hasKey || !!participant) &&
                        !isHostedLidUser(deviceJid) &&
                        !isHostedPnUser(deviceJid) &&
                        device.device !== 99) {
                        //todo: revamp all this logic
                        // the goal is to follow with what I said above for each group, and instead of a true false map of ids, we can set an array full of those the app has already sent pkmsgs
                        senderKeyRecipients.push(deviceJid);
                    }
                }
                if (senderKeyRecipients.length) {
                    logger.debug({ senderKeyJids: senderKeyRecipients }, 'sending new sender key');
                    const senderKeyMsg = {
                        senderKeyDistributionMessage: {
                            axolotlSenderKeyDistributionMessage: senderKeyDistributionMessage,
                            groupId: destinationJid
                        }
                    };
                    const sessionError = await assertSessionsForSend(senderKeyRecipients);
                    // devices that got no sender key stay out of sender-key-memory, so a later send keys them
                    const result = await createParticipantNodes(senderKeyRecipients, senderKeyMsg, extraAttrs).catch((err) => {
                        // with no device able to decrypt the skmsg, the send has failed
                        if (!anyDeviceHasKey) {
                            throw sessionError ?? err;
                        }
                        logger.warn({ err, count: senderKeyRecipients.length }, 'could not send the sender key to any new device');
                        return { nodes: [], shouldIncludeDeviceIdentity: false };
                    });
                    shouldIncludeDeviceIdentity = shouldIncludeDeviceIdentity || result.shouldIncludeDeviceIdentity;
                    participants.push(...result.nodes);
                    // A prepared SKDM is tracked per device, failed encryptions must be retried on the next send.
                    for (const { attrs } of result.nodes) {
                        if (attrs.jid) {
                            senderKeyMap[attrs.jid] = true;
                        }
                    }
                }
                binaryNodeContent.push({
                    tag: 'enc',
                    attrs: { v: '2', type: 'skmsg', ...extraAttrs },
                    content: ciphertext
                });
                await authState.keys.set({ 'sender-key-memory': { [jid]: senderKeyMap } });
            }
            else if (isStatusReaction && !isRetryResend) {
                // WAWebSendStatusReactionAction: pairwise fan-out to the status poster and our own other devices, with an empty skmsg <enc>
                const meForStatus = jidNormalizedUser(meLid || meId);
                const isOwnJid = jid => areJidsSameUser(jid, meId) || (!!meLid && areJidsSameUser(jid, meLid));
                const rawTargets = [];
                if (statusReactionKey?.participant) {
                    rawTargets.push(statusReactionKey.participant);
                }
                else if (statusReactionKey?.fromMe) {
                    rawTargets.push(meForStatus);
                }
                else if (statusJidList?.length) {
                    rawTargets.push(...statusJidList);
                }
                if (!rawTargets.length) {
                    throw new HttpError('Status reaction requires the status participant in key.participant', { statusCode: 400 });
                }
                const resolvedTargets = await Promise.all(rawTargets.map(async (target) => {
                    const normalized = jidNormalizedUser(target);
                    if (isOwnJid(normalized)) {
                        return meForStatus;
                    }
                    if (isPnUser(normalized)) {
                        const lid = await getLIDForPN(normalized).catch(() => null);
                        if (lid) {
                            return jidNormalizedUser(lid);
                        }
                    }
                    return normalized;
                }));
                const targetUsers = [...new Set([...resolvedTargets, meForStatus])];
                retryRecipients = [...rawTargets, ...targetUsers];
                const statusDevices = await getUSyncDevices(targetUsers, !!useUserDevicesCache, false);
                const statusMeRecipients = [];
                const statusOtherRecipients = [];
                const seenStatusDevices = new Set();
                for (const device of statusDevices) {
                    const deviceJid = device.jid;
                    if (seenStatusDevices.has(deviceJid) ||
                        deviceJid === meId ||
                        (meLid && deviceJid === meLid) ||
                        isJidBot(deviceJid) ||
                        isHostedLidUser(deviceJid) ||
                        isHostedPnUser(deviceJid) ||
                        device.device === 99) {
                        continue;
                    }
                    seenStatusDevices.add(deviceJid);
                    if (isOwnJid(deviceJid)) {
                        statusMeRecipients.push(deviceJid);
                    }
                    else {
                        statusOtherRecipients.push(deviceJid);
                    }
                }
                const statusSessionError = await assertSessionsForSend([...statusMeRecipients, ...statusOtherRecipients]);
                const [statusMeResult, statusOtherResult] = await Promise.all([
                    createParticipantNodes(statusMeRecipients, meMsg, extraAttrs, undefined, !!statusOtherRecipients.length),
                    createParticipantNodes(statusOtherRecipients, message, extraAttrs)
                ]).catch((err) => {
                    throw statusSessionError ?? err;
                });
                participants.push(...statusMeResult.nodes, ...statusOtherResult.nodes);
                shouldIncludeDeviceIdentity =
                    shouldIncludeDeviceIdentity || statusMeResult.shouldIncludeDeviceIdentity || statusOtherResult.shouldIncludeDeviceIdentity;
                reportingMessage = undefined;
                binaryNodeContent.push({ tag: 'enc', attrs: { v: '2', type: 'skmsg' } });
            }
            else {
                // ADDRESSING CONSISTENCY: Match own identity to conversation context
                // TODO: investigate if this is true
                let ownId = meId;
                if (isLid && meLid) {
                    ownId = meLid;
                    logger.debug({ to: jid, ownId }, 'Using LID identity for @lid conversation');
                }
                else {
                    logger.debug({ to: jid, ownId }, 'Using PN identity for @s.whatsapp.net conversation');
                }
                const { user: ownUser } = jidDecode(ownId);
                if (!participant) {
                    const patchedForReporting = await patchMessageBeforeSending(message, [jid]);
                    reportingMessage = Array.isArray(patchedForReporting)
                        ? patchedForReporting.find(item => item.recipientJid === jid) || patchedForReporting[0]
                        : patchInteractiveMessageForDevice(patchedForReporting, jid);
                }
                if (!isRetryResend) {
                    const targetUserServer = isLid ? 'lid' : 's.whatsapp.net';
                    devices.push({
                        user,
                        device: 0,
                        jid: jidEncode(user, targetUserServer, 0) // rajeh, todo: this entire logic is convoluted and weird.
                    });
                    if (user !== ownUser) {
                        const ownUserServer = isLid ? 'lid' : 's.whatsapp.net';
                        const ownUserForAddressing = isLid && meLid ? jidDecode(meLid).user : jidDecode(meId).user;
                        devices.push({
                            user: ownUserForAddressing,
                            device: 0,
                            jid: jidEncode(ownUserForAddressing, ownUserServer, 0)
                        });
                    }
                    if (additionalAttributes?.['category'] !== 'peer') {
                        // Clear placeholders and enumerate actual devices
                        devices.length = 0;
                        // Use conversation-appropriate sender identity
                        const senderIdentity = isLid && meLid
                            ? jidEncode(jidDecode(meLid)?.user, 'lid', undefined)
                            : jidEncode(jidDecode(meId)?.user, 's.whatsapp.net', undefined);
                        // Enumerate devices for sender and target with consistent addressing
                        const sessionDevices = await getUSyncDevices([senderIdentity, jid], true, false);
                        devices.push(...sessionDevices);
                        logger.debug({
                            deviceCount: devices.length,
                            devices: devices.map(d => `${d.user}:${d.device}@${jidDecode(d.jid)?.server}`)
                        }, 'Device enumeration complete with unified addressing');
                    }
                }
                const allRecipients = [];
                const meRecipients = [];
                const otherRecipients = [];
                const { user: mePnUser } = jidDecode(meId);
                const { user: meLidUser } = meLid ? jidDecode(meLid) : { user: null };
                for (const { user, jid } of devices) {
                    const isExactSenderDevice = jid === meId || (meLid && jid === meLid);
                    if (isExactSenderDevice) {
                        logger.debug({ jid, meId, meLid }, 'Skipping exact sender device (whatsmeow pattern)');
                        continue;
                    }
                    // Check if this is our device (could match either PN or LID user)
                    const isMe = user === mePnUser || user === meLidUser;
                    if (isMe) {
                        meRecipients.push(jid);
                    }
                    else {
                        otherRecipients.push(jid);
                    }
                    allRecipients.push(jid);
                }
                const sessionError = await assertSessionsForSend(allRecipients);
                const isPeerCategory = additionalAttributes?.['category'] === 'peer';
                const [{ nodes: meNodes, shouldIncludeDeviceIdentity: s1 }, { nodes: otherNodes, shouldIncludeDeviceIdentity: s2 }] = await Promise.all([
                    // For own devices: peer control messages go directly to the primary phone without DSM wrapping;
                    // ordinary 1:1 chat copies use DSM when available, and only get a copy unless they are the destination (Baileys 7.2.2 #3101)
                    createParticipantNodes(meRecipients, isPeerCategory ? message : meMsg || message, extraAttrs, undefined, !!otherRecipients.length, !isPeerCategory),
                    createParticipantNodes(otherRecipients, message, extraAttrs, meMsg, false, !isPeerCategory)
                ]).catch((err) => {
                    throw sessionError ?? err;
                });
                participants.push(...meNodes);
                participants.push(...otherNodes);
                if (meRecipients.length > 0 || otherRecipients.length > 0) {
                    extraAttrs['phash'] = generateParticipantHashV2([...meRecipients, ...otherRecipients]);
                }
                shouldIncludeDeviceIdentity = shouldIncludeDeviceIdentity || s1 || s2;
            }
            if (isRetryResend) {
                const isParticipantLid = isLidUser(participant.jid);
                const isMe = areJidsSameUser(participant.jid, isParticipantLid ? meLid : meId);
                // Baileys 7.3.0: the resend goes through the same hook as the first send, which hands it our own pairwise copies wrapped
                const wasPairwise = !isGroupOrStatus || isStatusReaction || !!innerMessage?.messageHistoryBundle;
                const wrapBeforePatch = isMe && wasPairwise;
                const patchResult = await (wasPairwise
                    ? patchMessageBeforeSending(wrapBeforePatch ? meMsg : message, [participant.jid])
                    : patchMessageBeforeSending(message));
                const patchedMessage = Array.isArray(patchResult)
                    ? (() => {
                        const item = patchResult.find(entry => entry.recipientJid === participant.jid);
                        if (!item) {
                            throw new HttpError('patchMessageBeforeSending returned no message for the device that asked for a resend', {
                                statusCode: 400,
                                data: { jid: participant.jid }
                            });
                        }
                        const { recipientJid, ...rest } = item;
                        return item.message && typeof item.message === 'object' ? item.message : rest;
                    })()
                    : patchResult;
                let messageToSend = patchedMessage;
                // pairwise sends never carried the sender key, so their resends don't either
                if (!wasPairwise) {
                    let groupSenderIdentity;
                    if (meLid && (await signalRepository.hasSenderKey({ group: destinationJid, meId: meLid }))) {
                        groupSenderIdentity = meLid;
                    }
                    else if (await signalRepository.hasSenderKey({ group: destinationJid, meId })) {
                        groupSenderIdentity = meId;
                    }
                    if (groupSenderIdentity) {
                        try {
                            const skdm = await signalRepository.getSenderKeyDistributionMessage({
                                group: destinationJid,
                                meId: groupSenderIdentity
                            });
                            messageToSend = {
                                ...patchedMessage,
                                senderKeyDistributionMessage: {
                                    groupId: destinationJid,
                                    axolotlSenderKeyDistributionMessage: skdm
                                }
                            };
                        }
                        catch (err) {
                            logger.warn({ err, jid: destinationJid }, 'failed to build SKDM for retry, sending without it');
                        }
                    }
                }
                const retryMessage = isMe && !wrapBeforePatch
                    ? {
                        deviceSentMessage: {
                            destinationJid,
                            message: messageToSend
                        }
                    }
                    : messageToSend;
                // a 1:1 first send adapts copy buttons to each device, so its resend does too
                const encodedMessageToSend = encodeWAMessage(isGroupOrStatus || Array.isArray(patchResult) ? retryMessage : patchInteractiveMessageForDevice(retryMessage, participant.jid));
                await assertSessions([participant.jid]);
                const { type, ciphertext: encryptedContent } = await signalRepository.encryptMessage({
                    data: encodedMessageToSend,
                    jid: participant.jid
                });
                binaryNodeContent.push({
                    tag: 'enc',
                    attrs: {
                        v: '2',
                        type,
                        count: (participant.count || 0).toString()
                    },
                    content: encryptedContent
                });
            }
            if (participants.length) {
                if (additionalAttributes?.['category'] === 'peer') {
                    const peerNode = participants[0]?.content?.[0];
                    if (peerNode) {
                        binaryNodeContent.push(peerNode); // push only enc
                    }
                }
                else {
                    binaryNodeContent.push({
                        tag: 'participants',
                        attrs: {},
                        content: participants
                    });
                }
            }
            const stanza = {
                tag: 'message',
                attrs: {
                    id: msgId,
                    to: destinationJid,
                    type: forcedMessageType ?? getMessageType(innerMessage),
                    ...(additionalAttributes || {})
                },
                content: binaryNodeContent
            };
            // if the participant to send to is explicitly specified (generally retry recp)
            // ensure the message is only sent to that person
            // if a retry receipt is sent to everyone -- it'll fail decryption for everyone else who received the msg
            if (participant) {
                if (isGroupOrStatus) {
                    stanza.attrs.to = destinationJid;
                    stanza.attrs.participant = participant.jid;
                }
                else if (areJidsSameUser(participant.jid, meId)) {
                    stanza.attrs.to = participant.jid;
                    stanza.attrs.recipient = destinationJid;
                }
                else {
                    stanza.attrs.to = participant.jid;
                }
            }
            else {
                stanza.attrs.to = destinationJid;
            }
            if (shouldIncludeDeviceIdentity) {
                ;
                stanza.content.push({
                    tag: 'device-identity',
                    attrs: {},
                    content: encodeSignedDeviceIdentity(authState.creds.account, true)
                });
                logger.debug({ jid }, 'adding device identity');
            }
            if (!isNewsletter &&
                !isRetryResend &&
                reportingMessage?.messageContextInfo?.messageSecret &&
                shouldIncludeReportingToken(reportingMessage)) {
                try {
                    const encoded = encodeWAMessage(reportingMessage);
                    const reportingKey = {
                        id: msgId,
                        fromMe: true,
                        remoteJid: destinationJid,
                        participant: participant?.jid
                    };
                    const reportingNode = await getMessageReportingToken(encoded, reportingMessage, reportingKey);
                    if (reportingNode) {
                        ;
                        stanza.content.push(reportingNode);
                        logger.trace({ jid }, 'added reporting token to message');
                    }
                }
                catch (error) {
                    logger.warn({ jid, trace: error?.stack }, 'failed to attach reporting token');
                }
            }
            // WA Web never attaches tctoken to peer (AppStateSync) messages — server rejects with 479
            const isPeerMessage = additionalAttributes?.['category'] === 'peer';
            const is1on1Send = !isGroup && !isRetryResend && !isStatus && !isNewsletter && !isPeerMessage;
            // Resolve destination to LID for tctoken storage — matches Signal session key pattern
            const tcTokenJid = is1on1Send ? await resolveTcTokenJid(destinationJid, getLIDForPN) : destinationJid;
            const contactTcTokenData = is1on1Send ? await authState.keys.get('tctoken', [tcTokenJid]) : {};
            const existingTokenEntry = contactTcTokenData[tcTokenJid];
            let tcTokenBuffer = existingTokenEntry?.token;
            // Treat expired tokens the same as missing — clear from cache
            if (tcTokenBuffer?.length && isTcTokenExpired(existingTokenEntry?.timestamp)) {
                logger.debug({ jid: destinationJid, timestamp: existingTokenEntry?.timestamp }, 'tctoken expired, clearing');
                tcTokenBuffer = undefined;
                // Preserve senderTimestamp so the fire-and-forget issuance dedupe survives cleanup.
                const cleared = existingTokenEntry?.senderTimestamp !== undefined
                    ? { token: Buffer.alloc(0), senderTimestamp: existingTokenEntry.senderTimestamp }
                    : null;
                try {
                    await authState.keys.set({ tctoken: { [tcTokenJid]: cleared } });
                }
                catch (err) {
                    logger.debug({ jid: destinationJid, err: err?.message }, 'failed to persist tctoken expiry cleanup');
                }
            }
            if (tcTokenBuffer?.length && sock.serverProps.privacyTokenOn1to1) {
                ;
                stanza.content.push({
                    tag: 'tctoken',
                    attrs: {},
                    content: tcTokenBuffer
                });
            }
            let alreadyHasBizNode = false;
            // structured interactive sends get the plain WA Web node, also when they are resent after a retry
            let nodesToAdd = additionalNodes;
            // forms always need the node named after them, also through relayMessage or a retry from getMessage
            const needsPlainBizNode = isFormMessage(message) || (!!msgId && !!(await plainBizMessageIds.get(msgId)));
            if (!addBizAttributes && needsPlainBizNode && !additionalNodes?.some(node => node.tag === 'biz')) {
                const plainBizNode = getBizNodeForMessage(message);
                if (plainBizNode) {
                    nodesToAdd = [...(additionalNodes || []), plainBizNode];
                }
            }
            if (nodesToAdd && nodesToAdd.length > 0) {
                stanza.content.push(...nodesToAdd);
                alreadyHasBizNode = !addBizAttributes &&
                    nodesToAdd.some(node => node.tag === 'biz');
            }
            // derived from the message, so a retry resending the stored vote or event answer keeps its markers
            const addonMetaAttrs = getPollAddOptionMetaAttrs(message) ?? getAddonMetaAttrs(message);
            if (addonMetaAttrs) {
                const meta = stanza.content.find(node => node.tag === 'meta');
                if (meta) {
                    Object.assign(meta.attrs, addonMetaAttrs);
                }
                else {
                    stanza.content.push({ tag: 'meta', attrs: addonMetaAttrs });
                }
            }
            // Lia@Changes 30-01-26 --- Add Biz Binary Node to support button messages
            if ((!alreadyHasBizNode && shouldIncludeBizBinaryNode(innerMessage)) || addBizAttributes) {
                const bizNode = getBizBinaryNode(innerMessage);
                stanza.content.push(bizNode);
            }
            logger.debug({ msgId }, `sending message to ${participants.length} devices`);
            await sendWithAckTracking(stanza, !!awaitServerAck, true);
            // Fire-and-forget: issue our token to the contact AFTER message send.
            // WA Web skips protocol messages and PSA/bot contacts (TcTokenChatAction: isRegularUser)
            const isProtocolMsg = !!innerMessage?.protocolMessage;
            const isBotOrPSA = destinationJid === PSA_WID || isJidBot(destinationJid) || isJidMetaAI(destinationJid);
            if (is1on1Send &&
                !isProtocolMsg &&
                !isBotOrPSA &&
                shouldSendNewTcToken(existingTokenEntry?.senderTimestamp) &&
                !inFlightTcTokenIssuance.has(tcTokenJid)) {
                inFlightTcTokenIssuance.add(tcTokenJid);
                const issueTimestamp = unixTimestampSeconds();
                const getPNForLID = signalRepository.lidMapping.getPNForLID.bind(signalRepository.lidMapping);
                resolveIssuanceJid(destinationJid, sock.serverProps.lidTrustedTokenIssueToLid, getLIDForPN, getPNForLID)
                    .then(issueJid => issuePrivacyTokens([issueJid], issueTimestamp))
                    .then(async (result) => {
                    await storeTcTokensFromIqResult({
                        result,
                        fallbackJid: tcTokenJid,
                        keys: authState.keys,
                        getLIDForPN
                    });
                    const currentData = await authState.keys.get('tctoken', [tcTokenJid]);
                    const currentEntry = currentData[tcTokenJid];
                    const indexWrite = await buildMergedTcTokenIndexWrite(authState.keys, [tcTokenJid]);
                    await authState.keys.set({
                        tctoken: {
                            [tcTokenJid]: {
                                token: Buffer.alloc(0),
                                ...currentEntry,
                                senderTimestamp: issueTimestamp
                            },
                            ...indexWrite
                        }
                    });
                })
                    .catch(err => {
                    logger.debug({ jid: destinationJid, err: err?.message }, 'fire-and-forget tctoken issuance failed');
                })
                    .finally(() => {
                    inFlightTcTokenIssuance.delete(tcTokenJid);
                });
            }
            // Add message to retry cache if enabled
            if (messageRetryManager && !participant) {
                messageRetryManager.addRecentMessage(destinationJid, msgId, message);
            }
            if (!participant && retryRecipients) {
                recordRecipients?.(destinationJid, msgId, retryRecipients, { strict: strictRetryRecipients });
            }
        }, meId);
        return msgId;
    };
    const getMessageType = (message) => {
        if (!message)
            return 'text';
        if (message.reactionMessage || message.encReactionMessage) {
            return 'reaction';
        }
        if (message.pollCreationMessage ||
            message.pollCreationMessageV2 ||
            message.pollCreationMessageV3 ||
            message.pollCreationMessageV5 ||
            message.pollCreationMessageV6 ||
            message.pollUpdateMessage ||
            // secretEncType 5 is poll add-option
            Number(message.secretEncryptedMessage?.secretEncType) === SECRET_ENC_TYPE.POLL_ADD_OPTION) {
            return 'poll';
        }
        if (message.eventMessage || message.encEventResponseMessage) {
            return 'event';
        }
        if (getMediaType(message) !== '') {
            return 'media';
        }
        return 'text';
    };
    const getMediaType = (message) => {
        if (message.messageHistoryBundle) {
            return 'group_history';
        }
        if (message.imageMessage) {
            return 'image';
        }
        else if (message.videoMessage) {
            return message.videoMessage.gifPlayback ? 'gif' : 'video';
        }
        else if (message.audioStickerMessage || message.lottieStickerMessage) {
            return 'sticker';
        }
        else if (message.stickerMessage) {
            const sticker = message.stickerMessage;
            if (sticker.isLottie)
                return '1p_sticker';
            if (sticker.isAvatar)
                return 'avatar_sticker';
            if (sticker.isAiSticker)
                return 'genai_sticker';
            return 'sticker';
        }
        else if (message.audioMessage) {
            return message.audioMessage.ptt ? 'ptt' : 'audio';
        }
        else if (message.ptvMessage) {
            return 'ptv';
        }
        else if (message.albumMessage) {
            return 'collection';
        }
        else if (message.contactMessage) {
            return 'vcard';
        }
        else if (message.documentMessage) {
            return 'document';
        }
        else if (message.contactsArrayMessage) {
            return 'contact_array';
        }
        else if (message.liveLocationMessage) {
            return 'livelocation';
        }
        else if (message.stickerPackMessage) {
            return 'sticker_pack';
        }
        else if (message.listMessage) {
            return 'list';
        }
        else if (message.listResponseMessage) {
            return 'list_response';
        }
        else if (message.buttonsResponseMessage) {
            return 'buttons_response';
        }
        else if (message.orderMessage) {
            return 'order';
        }
        else if (message.productMessage) {
            return 'product';
        }
        else if (message.interactiveResponseMessage) {
            return 'native_flow_response';
        }
        else if (message.extendedTextMessage?.matchedText || message.groupInviteMessage) {
            return 'url';
        }
        // Lia@Note 02-02-26 --- Add more message type here
        else if ((message.extendedTextMessage?.text || message.conversation || '').includes('://wa.me/c/')) {
            return 'cataloglink';
        }
        else if ((message.extendedTextMessage?.text || message.conversation || '').includes('://wa.me/p/')) {
            return 'productlink';
        }
        return '';
    };
    const issuePrivacyTokens = async (jids, timestamp) => {
        const t = (timestamp ?? unixTimestampSeconds()).toString();
        const result = await query({
            tag: 'iq',
            attrs: {
                to: S_WHATSAPP_NET,
                type: 'set',
                xmlns: 'privacy'
            },
            content: [
                {
                    tag: 'tokens',
                    attrs: {},
                    content: jids.map(jid => ({
                        tag: 'token',
                        attrs: {
                            jid: jidNormalizedUser(jid),
                            t,
                            type: 'trusted_contact'
                        }
                    }))
                }
            ]
        });
        return result;
    };
    const ackTimeout = config.defaultQueryTimeoutMs;
    const ackRetention = 2 * (ackTimeout || 60000);
    /** Waits for the server ack of a tracked stanza. Resolves with the ack node, or an HttpError (timeout, closed). */
    const waitForAck = async (entry) => {
        if (!ackTimeout) {
            entry.cancelExpiry?.();
        }
        entry.waiters = (entry.waiters ?? 0) + 1;
        let ack;
        try {
            ack = await promiseTimeout(ackTimeout, resolve => {
                void entry.result.then(resolve);
            });
        }
        finally {
            entry.waiters--;
            if (!entry.waiters && entry.expired) {
                entry.finish();
            }
        }
        if (ack instanceof Error) {
            throw ack;
        }
        assertNodeErrorFree(ack);
        if (ack.attrs.error) {
            throw new HttpError('Server rejected the message', { statusCode: Number(ack.attrs.error) || 502 });
        }
    };
    /**
     * Sends a stanza and records its ack so that:
     *  - a channel post/edit/delete resolves with the server id the later edit or delete needs,
     *  - a message sent with an association (HD copy, poll option image) can wait for its parent's ack.
     * `mutation` is a channel edit or delete: it reuses the post id and waits for its own ack before returning.
     */
    const sendWithAckTracking = async (stanza, mutation, trackParentAck) => {
        const jid = stanza.attrs.to;
        const key = messageAckKey(jid, stanza.attrs.id);
        const isNewsletter = isJidNewsletter(jid);
        const pending = pendingMessageAcks.get(key);
        if (mutation && pending && !pending.mutation) {
            await waitForAck(pending);
        }
        if (pendingMessageAcks.has(key)) {
            if (!isNewsletter) {
                // a send that must be acknowledged cannot share another send's acknowledgement
                if (mutation) {
                    throw new HttpError('A message with this ID is already awaiting acknowledgement', { statusCode: 409 });
                }
                await sendNode(stanza);
                return;
            }
            throw new HttpError('A channel operation is already awaiting acknowledgement for this message', { statusCode: 409 });
        }
        if (isNewsletter && !mutation) {
            newsletterServerIds?.delete(key);
        }
        let response;
        let settled = false;
        let finish;
        const result = new Promise(resolve => {
            finish = ack => {
                if (settled)
                    return;
                settled = true;
                response = ack;
                clearTimeout(expiry);
                if (pendingMessageAcks.get(key) === entry) {
                    pendingMessageAcks.delete(key);
                }
                resolve(ack ??
                    new HttpError(isNewsletter
                        ? 'Timed out waiting for a channel acknowledgement'
                        : 'Timed out waiting for a message acknowledgement', {
                        statusCode: DisconnectReason.timedOut
                    }));
            };
        });
        // A child may still be waiting when query timeouts are disabled; it keeps the entry until its own deadline.
        const expire = () => {
            if (entry.waiters) {
                entry.expired = true;
            }
            else {
                finish();
            }
        };
        const expiry = trackParentAck && !ackTimeout ? undefined : setTimeout(expire, ackRetention);
        expiry?.unref();
        const entry = { mutation, result, finish, cancelExpiry: () => clearTimeout(expiry) };
        pendingMessageAcks.set(key, entry);
        try {
            const sending = sendNode(stanza);
            await (mutation ? Promise.all([sending, waitForAck(entry)]) : sending);
        }
        catch (err) {
            const retainMutation = mutation && err instanceof HttpError && err.output?.statusCode === DisconnectReason.timedOut;
            if (!retainMutation && pendingMessageAcks.get(key) === entry) {
                finish();
            }
            throw err;
        }
        // Use only the ack captured by this send, even if the same id has since been reused.
        if (response && !(response instanceof Error) && !response.attrs.error && !getBinaryNodeChild(response, 'error')) {
            return response.attrs.server_id;
        }
    };
    const clearMessageAcks = () => {
        const error = new HttpError('Connection Closed', { statusCode: DisconnectReason.connectionClosed });
        for (const pending of pendingMessageAcks.values()) {
            pending.finish(error);
        }
    };
    /** Keeps a scheduled message you sent, so the post notification can show it and it can be unscheduled */
    const rememberScheduledMessage = async (key, scheduled, scheduledTimestamp) => {
        const pending = {
            key: { remoteJid: key.remoteJid, fromMe: true, id: key.id, participant: key.participant },
            encIv: Buffer.from(scheduled.encIv).toString('base64'),
            encPayload: Buffer.from(scheduled.encPayload).toString('base64'),
            outerMessageSecret: Buffer.from(scheduled.messageSecret).toString('base64'),
            revealKey: Buffer.from(scheduled.revealKey).toString('base64'),
            scheduledTimestamp
        };
        try {
            await scheduledMessageCache.set(pendingScheduledMessageCacheKey(scheduled.revealKeyId), pending);
            await scheduledMessageCache.set(sentScheduledMessageCacheKey(key.remoteJid, key.id), scheduled.revealKeyId);
        }
        catch (error) {
            logger.warn({ error, key }, 'scheduled message could not be stored');
        }
    };
    const forgetScheduledMessage = async (key, revealKeyId) => {
        await scheduledMessageCache.del(pendingScheduledMessageCacheKey(revealKeyId));
        await scheduledMessageCache.del(sentScheduledMessageCacheKey(key.remoteJid, key.id));
    };
    /**
     * Cancels a message you scheduled with this socket, before it is posted.
     * Like WAWebScheduledMsgUnscheduleDirectSend: a MESSAGE_UNSCHEDULE protocol message with edit="7"
     * and `<meta type="scheduled_message"><key rkid/></meta>`
     */
    const unscheduleMessage = async (jid, key) => {
        if (!key.id) {
            throw new HttpError('The scheduled message key needs an id', { statusCode: 400 });
        }
        const revealKeyId = await scheduledMessageCache.get(sentScheduledMessageCacheKey(jid, key.id));
        if (!revealKeyId) {
            throw new HttpError('No scheduled message from this socket has this key', { statusCode: 404 });
        }
        // once posted, the record is gone and the message can only be deleted
        if (!(await scheduledMessageCache.get(pendingScheduledMessageCacheKey(revealKeyId)))) {
            await scheduledMessageCache.del(sentScheduledMessageCacheKey(jid, key.id));
            throw new HttpError('This scheduled message was already posted or unscheduled', { statusCode: 404 });
        }
        const target = {
            remoteJid: jid,
            fromMe: true,
            id: key.id,
            ...(key.participant ? { participant: key.participant } : {})
        };
        await relayMessage(jid, { protocolMessage: { key: target, type: proto.Message.ProtocolMessage.Type.MESSAGE_UNSCHEDULE } }, {
            messageId: generateMessageIDV2(authState.creds.me?.id),
            additionalAttributes: { edit: '7' },
            additionalNodes: [buildScheduledMessageMetaNode(revealKeyId)]
        });
        await forgetScheduledMessage(target, revealKeyId);
        ev.emit('messages.update', [
            { key: target, update: { message: null, messageStubType: proto.WebMessageInfo.StubType.REVOKE } }
        ]);
    };
    const waUploadToServer = getWAUploadToServer(config, refreshMediaConn);
    const sendGroupHistory = makeGroupHistorySender({
        getMe: () => authState.creds.me,
        cachedGroupMetadata,
        groupMetadata,
        relayMessage: (...args) => relayMessage(...args),
        upload: waUploadToServer,
        emitOwnMessage: message => {
            if (config.emitOwnEvents) {
                process.nextTick(async () => {
                    await messageMutex.mutex(() => upsertMessage(message, 'append'));
                });
            }
        },
        logger
    });
    const waitForMsgMediaUpdate = bindWaitForEvent(ev, 'messages.media-update');
    // the media_conn host and pending acks belong to one connection
    registerConnectionEndHandler(() => {
        clearMessageAcks();
        mediaConn = undefined;
    });
    registerSocketEndHandler(() => {
        clearMessageAcks();
        if (!config.userDevicesCache && userDevicesCache.close) {
            userDevicesCache.close();
        }
        mediaConn = undefined;
        if (messageRetryManager) {
            messageRetryManager.flushAll();
        }
    });
    /**
     * Baileys 7.3.0 #3237: the next group send gives this device the sender key again; the others keep theirs
     * (WAWebUpdateLocalSignalSession: markForgetSenderKey with the requester only).
     * If the device isn't listed and has no known LID/PN mapping, the whole group is reset instead.
     */
    const forgetGroupSenderKey = async (groupJid, deviceJid) => {
        const { lidMapping } = signalRepository;
        // the memory is keyed in the group's addressing, the retry may come in the other one
        const isLidJid = (jid) => !!isLidUser(jid) || !!isHostedLidUser(jid);
        const alternate = await (isLidJid(deviceJid) ? lidMapping.getPNForLID(deviceJid) : lidMapping.getLIDForPN(deviceJid, { useUSync: false })).catch((err) => {
            logger.warn({ err, deviceJid }, 'failed to map the device that needs the sender key');
            return null;
        });
        const isDevice = (jid) => [deviceJid, alternate].some(device => !!device &&
            // a LID can share its digits with someone else's phone number
            isLidJid(jid) === isLidJid(device) &&
            areJidsSameUser(jid, device) &&
            (jidDecode(jid)?.device ?? 0) === (jidDecode(device)?.device ?? 0));
        await authState.keys.transaction(async () => {
            const { [groupJid]: memory } = await authState.keys.get('sender-key-memory', [groupJid]);
            if (!memory)
                return;
            const kept = Object.fromEntries(Object.entries(memory).filter(([jid]) => !isDevice(jid)));
            const found = Object.keys(kept).length < Object.keys(memory).length;
            // without a mapping the device may be listed under an address we can't match, so everyone gets the key again
            if (found || !alternate) {
                await authState.keys.set({ 'sender-key-memory': { [groupJid]: found ? kept : null } });
            }
        }, `sender-key-memory:${groupJid}`);
    };
    /** The LID of a phone number JID, or the other way around, when the mapping is known */
    const getAlternateUserJid = async (jid) => {
        const { lidMapping } = signalRepository;
        try {
            return ((isLidUser(jid) || isHostedLidUser(jid)
                ? await lidMapping.getPNForLID(jid)
                : await lidMapping.getLIDForPN(jid)) ?? undefined);
        }
        catch (err) {
            logger.debug({ err, jid }, 'LID/PN lookup for an addon failed');
            return undefined;
        }
    };
    /** The secret of the message an addon answers, and the two JIDs its encryption is bound to */
    const resolveAddonParent = async (field, key, messageSecret) => {
        if (messageSecret && messageSecret.length !== 32) {
            throw new HttpError(`${field}.messageSecret must be 32 bytes`, { statusCode: 400 });
        }
        let secret = toMessageSecretBytes(messageSecret);
        // a 1:1 chat is stored under the LID or the phone number, and callers may hold either
        const lookups = [key];
        if (!secret && !isJidGroup(key.remoteJid)) {
            const alt = key.remoteJidAlt ?? (await getAlternateUserJid(key.remoteJid));
            if (alt)
                lookups.push({ ...key, remoteJid: alt, remoteJidAlt: undefined });
        }
        for (const lookup of secret || !config.getMessage ? [] : lookups) {
            const found = getMessageSecret(await config.getMessage(lookup).catch(() => undefined));
            if (found?.length === 32) {
                secret = found;
                break;
            }
        }
        if (!secret) {
            throw new HttpError(`Message secret not found; pass ${field}.messageSecret or make getMessage return the message`, { statusCode: 400 });
        }
        const me = authState.creds.me;
        if (!me?.id) {
            throw new HttpError('Not authenticated', { statusCode: 401 });
        }
        if (key.fromMe) {
            const self = me.lid || me.id;
            return { secret, jids: { originalSender: self, addonSender: self } };
        }
        const forms = (isJidGroup(key.remoteJid) ? [key.participant, key.participantAlt] : [key.remoteJid, key.remoteJidAlt]).filter((jid) => !!jid && !isJidGroup(jid));
        if (!forms.length) {
            throw new HttpError(`${field}.key requires the participant who sent the message`, { statusCode: 400 });
        }
        const isLid = (jid) => !!(isLidUser(jid) || isHostedLidUser(jid));
        const lid = forms.find(isLid) ?? (await getAlternateUserJid(forms[0]));
        const pn = forms.find(jid => !isLid(jid)) ?? (await getAlternateUserJid(forms[0]));
        // WAWebAddonEncryption uses LIDs when it knows them; both JIDs must be of one kind to decrypt on every client
        const jids = (me.lid && lid && { originalSender: lid, addonSender: me.lid }) ||
            (pn && { originalSender: pn, addonSender: me.id }) || { originalSender: forms[0], addonSender: me.lid || me.id };
        return { secret, jids };
    };
    /** Votes, event answers and keeps only work in the chat that holds the message */
    const assertAddonChat = async (field, jid, key) => {
        if (!key?.id || !key.remoteJid) {
            throw new HttpError(`${field} requires the key of the message`, { statusCode: 400 });
        }
        if (!(isPnUser(jid) || isLidUser(jid) || isJidGroup(jid))) {
            throw new HttpError(`${field} is only supported in individual chats and groups`, { statusCode: 400 });
        }
        const chat = jidNormalizedUser(jid);
        const parentChats = [key.remoteJid, key.remoteJidAlt].filter(Boolean).map(parent => jidNormalizedUser(parent));
        if (parentChats.includes(chat)) {
            return;
        }
        // a LID and a phone number can be the same chat; without a known mapping the caller's word stands
        const sameKind = parentChats.some(parent => jidDecode(parent)?.server === jidDecode(chat)?.server);
        const hasGroup = [chat, ...parentChats].some(isJidGroup);
        const alternate = sameKind || hasGroup ? undefined : await getAlternateUserJid(chat);
        if (sameKind || hasGroup || (alternate && !parentChats.includes(jidNormalizedUser(alternate)))) {
            throw new HttpError(`${field} must be sent to the chat the message is in`, { statusCode: 400 });
        }
    };
    const buildPollAddOptionContent = async (jid, { key, optionName, messageSecret }) => {
        if (!isJidGroup(jid)) {
            throw new HttpError('Poll add-option is only supported in groups', { statusCode: 400 });
        }
        if (key?.remoteJid && jidNormalizedUser(key.remoteJid) !== jidNormalizedUser(jid)) {
            throw new HttpError('Poll add-option key must belong to the destination group', { statusCode: 400 });
        }
        if (!key?.id || !optionName || optionName.length > 255) {
            throw new HttpError('Poll add-option requires the poll message key and an option name up to 255 characters', { statusCode: 400 });
        }
        const { secret, jids } = await resolveAddonParent('addPollOption', { ...key, remoteJid: jid }, messageSecret);
        return buildPollAddOptionMessage(key, optionName, secret, jids.originalSender, jids.addonSender);
    };
    /** Content only the socket can build, because it needs the secret of an earlier message */
    const buildAddonContent = async (jid, content) => {
        if ('addPollOption' in content && content.addPollOption) {
            return buildPollAddOptionContent(jid, content.addPollOption);
        }
        if ('pollVote' in content && content.pollVote) {
            const { pollVote } = content;
            await assertAddonChat('pollVote', jid, pollVote.key);
            const { secret, jids } = await resolveAddonParent('pollVote', pollVote.key, pollVote.messageSecret);
            return buildPollVoteMessage(pollVote, secret, jids);
        }
        if ('eventResponse' in content && content.eventResponse) {
            const { eventResponse } = content;
            await assertAddonChat('eventResponse', jid, eventResponse.key);
            const { secret, jids } = await resolveAddonParent('eventResponse', eventResponse.key, eventResponse.messageSecret);
            return buildEventResponseMessage(eventResponse, secret, jids);
        }
        return undefined;
    };
    const api = {
        ...sock,
        forgetGroupSenderKey,
        userDevicesCache,
        outboundResendCache,
        devicesMutex,
        issuePrivacyTokens,
        assertSessions,
        relayMessage,
        sendGroupHistory,
        sendReceipt,
        sendReceipts,
        readMessages,
        refreshMediaConn,
        // Function (not getter) so the spread in chats.ts preserves the live closure binding.
        getMediaHost: () => mediaHost,
        waUploadToServer,
        fetchPrivacySettings,
        sendPeerDataOperationMessage,
        createParticipantNodes,
        getUSyncDevices,
        messageRetryManager,
        updateMemberLabel,
        scheduledMessageCache,
        unscheduleMessage,
        updateMediaMessage: async (message) => {
            // a sticker pack's ZIP is re-uploaded like any other media; it only has a directPath
            const stickerPack = extractMessageContent(message.message)?.stickerPackMessage;
            const content = stickerPack ? undefined : assertMediaContent(message.message);
            const mediaKey = (stickerPack ?? content).mediaKey;
            const meId = authState.creds.me.id;
            const node = encryptMediaRetryRequest(message.key, mediaKey, meId);
            let error = undefined;
            await Promise.all([
                sendNode(node),
                waitForMsgMediaUpdate(async (update) => {
                    const result = update.find(c => c.key.id === message.key.id);
                    if (result) {
                        if (result.error) {
                            error = result.error;
                        }
                        else {
                            try {
                                const media = decryptMediaRetryData(result.media, mediaKey, result.key.id);
                                if (media.result !== proto.MediaRetryNotification.ResultType.SUCCESS) {
                                    const resultStr = proto.MediaRetryNotification.ResultType[media.result];
                                    throw new HttpError(`Media re-upload failed by device (${resultStr})`, {
                                        data: media,
                                        statusCode: getStatusCodeForMediaRetry(media.result) || 404
                                    });
                                }
                                if (!media.directPath) {
                                    throw new HttpError('Media re-upload returned no directPath', { data: media, statusCode: 502 });
                                }
                                if (stickerPack) {
                                    stickerPack.directPath = media.directPath;
                                }
                                else {
                                    content.directPath = media.directPath;
                                    content.url = getUrlFromDirectPath(media.directPath, mediaHost);
                                }
                                logger.debug({ directPath: media.directPath, key: result.key }, 'media update successful');
                            }
                            catch (err) {
                                error = err;
                            }
                        }
                        return true;
                    }
                })
            ]);
            if (error) {
                throw error;
            }
            ev.emit('messages.update', [{ key: message.key, update: { message: message.message } }]);
            return message;
        },
        /**
         * Sends a group message only to some members: every chosen device gets it pairwise inside the group,
         * the others get nothing they could decrypt. `include` sends to `target`, `exclude` to everyone else.
         */
        sendPrivateRelay: async (groupJid, content, { mode = 'include', target, ...options } = {}) => {
            if (!isJidGroup(groupJid)) {
                throw new HttpError('sendPrivateRelay needs a group jid', { statusCode: 400 });
            }
            if (mode !== 'include' && mode !== 'exclude') {
                throw new HttpError('sendPrivateRelay mode must be "include" or "exclude"', { statusCode: 400 });
            }
            const targets = [target].flat().filter(Boolean);
            if (!targets.length || !targets.every(jid => typeof jid === 'string')) {
                throw new HttpError('sendPrivateRelay needs at least one target jid', { statusCode: 400 });
            }
            if (!content || content.album || 'disappearingMessagesInChat' in content) {
                throw new HttpError('this content cannot be sent as a private relay', { statusCode: 400 });
            }
            const participants = (await groupMetadata(groupJid))?.participants || [];
            const matched = new Set();
            const unknown = [];
            for (const jid of targets) {
                const addresses = [jid, await getAlternateUserJid(jid)].filter(Boolean);
                const participant = participants.find(p => [p.id, p.lid, p.phoneNumber].some(id => !!id && addresses.some(address => isSameAccount(id, address))));
                if (participant) {
                    matched.add(participant);
                }
                else {
                    unknown.push(jid);
                }
            }
            // never guess: an unmatched target in exclude mode would receive what it must not see
            if (unknown.length) {
                throw new HttpError('some targets are not participants of the group', { statusCode: 409, data: { targets: unknown } });
            }
            const meIds = [authState.creds.me.id, authState.creds.me.lid].filter(Boolean);
            const isMe = p => [p.id, p.lid, p.phoneNumber].some(id => !!id && meIds.some(me => isSameAccount(id, me)));
            const receivers = participants
                .filter(p => (mode === 'include' ? matched.has(p) : !matched.has(p)) && !isMe(p))
                .map(p => p.id);
            if (!receivers.length) {
                throw new HttpError('nobody is left to receive this private relay', { statusCode: 400 });
            }
            return api.sendMessage(groupJid, content, { ...options, groupDirectReceivers: receivers });
        },
        /** Forgets who already has this group's sender key, so the next group message hands it out again */
        resetGroupSenderKey: async (groupJid) => {
            if (!isJidGroup(groupJid)) {
                throw new HttpError('resetGroupSenderKey needs a group jid', { statusCode: 400 });
            }
            await authState.keys.transaction(async () => {
                await authState.keys.set({ 'sender-key-memory': { [groupJid]: null } });
            }, `sender-key-memory:${groupJid}`);
        },
        /** A rich (AI style) message builder bound to this socket */
        aiRich: () => new AIRich(api),
        /** Sends an HTML app as a rich message, see sendHtmlApp */
        sendRichHtml: (jid, { html, ...options } = {}) => sendHtmlApp(api, jid, html, options),
        // Lia@Changes 30-01-26 --- Add support for modifying additionalNodes and additionalAttributes using "options" in sendMessage()
        sendMessage: async (jid, content, options = {}) => {
            var _a;
            const userJid = authState.creds.me.id;
            // Lia@Changes 13-03-26 --- Add status mentions!
            if (Array.isArray(jid)) {
                if (options.scheduledTimestamp !== undefined) {
                    throw new HttpError('A status mention cannot be scheduled', { statusCode: 400 });
                }
                const { delayMs = 1500 } = options;
                const allUsers = new Set();
                const fullMsg = await generateWAMessage('status@broadcast', content, {
                    logger,
                    userJid,
                    upload: waUploadToServer,
                    mediaCache: config.mediaCache,
                    options: config.options,
                    ...options,
                    messageId: generateMessageIDV2(userJid)
                });
                for (const id of jid) {
                    if (isJidGroup(id)) {
                        try {
                            const groupData = (cachedGroupMetadata ? await cachedGroupMetadata(id) : null) || await groupMetadata(id);
                            for (const participant of groupData.participants) {
                                if (allUsers.has(participant.id))
                                    continue;
                                allUsers.add(participant.id);
                            }
                        }
                        catch (error) {
                            logger.error(`Error getting metadata group from ${id}: ${error}`);
                        }
                    }
                    else if (!allUsers.has(id)) {
                        allUsers.add(id);
                    }
                }
                await relayMessage('status@broadcast', fullMsg.message, {
                    messageId: fullMsg.key.id,
                    statusJidList: Array.from(allUsers),
                    additionalNodes: [
                        {
                            tag: 'meta',
                            attrs: {},
                            content: [
                                {
                                    tag: 'mentioned_users',
                                    attrs: {},
                                    content: jid.map(id => ({
                                        tag: 'to',
                                        attrs: { jid: id },
                                        content: undefined
                                    }))
                                }
                            ]
                        }
                    ]
                });
                if (config.emitOwnEvents) {
                    process.nextTick(async () => {
                        await messageMutex.mutex(() => upsertMessage(fullMsg, 'append'));
                    });
                }
                for (const id of jid) {
                    const isGroup = isJidGroup(id);
                    const sendType = isGroup ? 'groupStatusMentionMessage' : 'statusMentionMessage';
                    const mentionMsg = generateWAMessageFromContent(id, {
                        messageContextInfo: {
                            messageSecret: randomBytes(32)
                        },
                        [sendType]: {
                            message: {
                                protocolMessage: {
                                    key: fullMsg.key,
                                    type: 25
                                }
                            }
                        }
                    }, {
                        userJid
                    });
                    await relayMessage(id, mentionMsg.message, {
                        additionalNodes: [
                            {
                                tag: 'meta',
                                attrs: isGroup ?
                                    { is_group_status_mention: 'true' } :
                                    { is_status_mention: 'true' },
                                content: undefined
                            }
                        ]
                    });
                    if (config.emitOwnEvents) {
                        process.nextTick(async () => {
                            await messageMutex.mutex(() => upsertMessage(mentionMsg, 'append'));
                        });
                    }
                    await delay(delayMs);
                }
                return fullMsg;
            }
            else if ('disappearingMessagesInChat' in content && isJidGroup(jid)) {
                if (options.scheduledTimestamp !== undefined) {
                    throw new HttpError('A group setting change cannot be scheduled', { statusCode: 400 });
                }
                const { disappearingMessagesInChat } = content;
                const value = typeof disappearingMessagesInChat === 'boolean'
                    ? disappearingMessagesInChat
                        ? WA_DEFAULT_EPHEMERAL
                        : 0
                    : disappearingMessagesInChat;
                await groupToggleEphemeral(jid, value);
            }
            else {
                const isDeleteContent = 'delete' in content && !!content.delete;
                const isEditContent = 'edit' in content && !!content.edit;
                // `association` links this message to a parent (an HD copy of a photo or video, a poll option image ...)
                const { association, ...messageContent } = content;
                const albumParentKey = 'albumParentKey' in content ? content.albumParentKey : undefined;
                if (association && albumParentKey) {
                    throw new HttpError('Use either association or albumParentKey', { statusCode: 400 });
                }
                const scheduledTimestamp = options.scheduledTimestamp === undefined ? undefined : toScheduledSeconds(options.scheduledTimestamp);
                if (options.scheduledTimestamp !== undefined) {
                    if (!scheduledTimestamp) {
                        throw new HttpError('scheduledTimestamp must be a Date or a time in unix seconds', { statusCode: 400 });
                    }
                    if (scheduledTimestamp <= unixTimestampSeconds()) {
                        throw new HttpError('A message can only be scheduled for a time in the future', { statusCode: 400 });
                    }
                    // WAWebIsScheduledMessagesAvailableForChat: not channels, bots, status or broadcasts
                    if (!(isPnUser(jid) || isLidUser(jid) || isJidGroup(jid)) || isJidBot(jid)) {
                        throw new HttpError('Messages can only be scheduled in individual chats and groups', { statusCode: 400 });
                    }
                    if (isDeleteContent ||
                        isEditContent ||
                        association ||
                        albumParentKey ||
                        options.broadcast ||
                        'album' in content) {
                        throw new HttpError('Edits, deletes, associations, albums and statuses cannot be scheduled', { statusCode: 400 });
                    }
                }
                const parent = association?.parent;
                const parentKey = parent ? ('key' in parent ? parent.key : parent) : undefined;
                let associationType;
                if (association) {
                    const { type } = association;
                    const isImage = 'image' in content;
                    const isVideo = 'video' in content;
                    const expectedContent = type === 'HD'
                        ? !isImage && !isVideo && 'image or video'
                        : type.endsWith('_VIDEO_DUAL_UPLOAD')
                            ? !isVideo && 'video'
                            : (type === 'MEDIA_POLL' || type.endsWith('_IMAGE_DUAL_UPLOAD')) && !isImage && 'image';
                    if (expectedContent) {
                        throw new HttpError(`Association type ${type} requires ${expectedContent} content`, { statusCode: 400 });
                    }
                    if (!parentKey) {
                        throw new HttpError('association.parent is required', { statusCode: 400 });
                    }
                    const name = type === 'HD' ? (isImage ? 'HD_IMAGE_DUAL_UPLOAD' : 'HD_VIDEO_DUAL_UPLOAD') : type;
                    if (!Object.prototype.hasOwnProperty.call(messageAssociationTypes, name)) {
                        throw new HttpError(`Unknown association type ${type}`, { statusCode: 400 });
                    }
                    associationType = messageAssociationTypes[name];
                    const isHdCopy = associationType === AssociationType.HD_IMAGE_DUAL_UPLOAD ||
                        associationType === AssociationType.HD_VIDEO_DUAL_UPLOAD ||
                        associationType === AssociationType.HEVC_VIDEO_DUAL_UPLOAD;
                    // WhatsApp only links HD copies of regular images and videos
                    if (isHdCopy &&
                        (isEditContent ||
                            ('viewOnce' in content && content.viewOnce) ||
                            options.broadcast ||
                            isJidBroadcast(jid) ||
                            ('video' in content && (content.ptv || content.gifPlayback)))) {
                        throw new HttpError(`Association type ${type} requires a regular ${isImage ? 'image' : 'video'}`, { statusCode: 400 });
                    }
                }
                // channel edits and deletes address the original post by its client message id
                const newsletterTarget = isJidNewsletter(jid)
                    ? isDeleteContent
                        ? content.delete
                        : isEditContent
                            ? content.edit
                            : undefined
                    : undefined;
                const targetJid = newsletterTarget?.remoteJid;
                if (typeof targetJid === 'string' && jidNormalizedUser(targetJid) !== jidNormalizedUser(jid)) {
                    throw new HttpError('Channel mutation key must match the destination channel', { statusCode: 400 });
                }
                const newsletterTargetId = newsletterTarget?.id;
                if (newsletterTarget && !newsletterTargetId) {
                    throw new HttpError('Channel edits and deletes require the original message ID', { statusCode: 400 });
                }
                // A child is sent only after the server acknowledged its parent (album children never waited)
                if (!albumParentKey &&
                    associationType !== AssociationType.MEDIA_ALBUM &&
                    parentKey?.id &&
                    parentKey.fromMe !== false) {
                    const pending = pendingMessageAcks.get(messageAckKey(parentKey.remoteJid ?? jid, parentKey.id));
                    if (pending && !pending.mutation) {
                        await waitForAck(pending);
                    }
                }
                const emitOwnMessage = (message) => {
                    if (config.emitOwnEvents) {
                        process.nextTick(async () => {
                            await messageMutex.mutex(() => upsertMessage(message, 'append'));
                        });
                    }
                };
                const generationOptions = {
                    logger,
                    userJid,
                    getUrlInfo: text => getUrlInfo(text, {
                        thumbnailWidth: linkPreviewImageThumbnailWidth,
                        fetchOpts: {
                            timeout: 3000,
                            ...(httpRequestOptions || {})
                        },
                        logger,
                        newsletter: isJidNewsletter(jid),
                        uploadImage: generateHighQualityLinkPreview ? waUploadToServer : undefined
                    }),
                    //TODO: CACHE
                    getProfilePicUrl: sock.profilePictureUrl,
                    getCallLink: sock.createCallLink,
                    upload: waUploadToServer,
                    mediaCache: config.mediaCache,
                    options: config.options,
                    ...options,
                    messageId: generateMessageIDV2(userJid)
                };
                const unkeepKey = 'unkeep' in messageContent ? messageContent.unkeep : undefined;
                const keepKey = 'keep' in messageContent && messageContent.keep ? messageContent.keep : unkeepKey;
                if (keepKey) {
                    await assertAddonChat(unkeepKey === keepKey ? 'unkeep' : 'keep', jid, keepKey);
                }
                // votes and event answers need the secret of the message they answer, which only the socket can look up
                const addonContent = await buildAddonContent(jid, messageContent);
                const fullMsg = addonContent
                    ? generateWAMessageFromContent(jid, addonContent, generationOptions)
                    : await generateWAMessage(jid, messageContent, generationOptions);
                if (associationType !== undefined && parentKey) {
                    associateMessage(fullMsg, associationType, parentKey, !!newsletterTargetId, jid);
                }
                if (newsletterTargetId) {
                    // The channel RPC addresses the original client id and carries the edited payload directly.
                    await relayMessage(jid, isDeleteContent ? {} : fullMsg.message.protocolMessage.editedMessage, {
                        messageId: newsletterTargetId,
                        newsletterSubscriberOnly: options.newsletterSubscriberOnly,
                        newsletterMutation: isDeleteContent ? 'revoke' : 'edit'
                    });
                    emitOwnMessage(fullMsg);
                    return fullMsg;
                }
                const isNewsletter = isJidNewsletter(jid);
                const newsletterReactKey = isNewsletter && 'react' in content ? content.react?.key : undefined;
                if (typeof newsletterReactKey?.remoteJid === 'string' &&
                    jidNormalizedUser(newsletterReactKey.remoteJid) !== jidNormalizedUser(jid)) {
                    throw new HttpError('Channel reaction key must match the destination channel', { statusCode: 400 });
                }
                const newsletterReactionServerId = newsletterReactKey
                    ? newsletterReactKey.server_id ||
                        (newsletterReactKey.id ? newsletterServerIds?.get(newsletterAckKey(jid, newsletterReactKey.id)) : undefined)
                    : undefined;
                // captured with the server ID, before generation can touch the key
                const newsletterReactionTargetId = newsletterReactKey?.id ?? undefined;
                if (newsletterReactKey && !newsletterReactionServerId) {
                    throw new HttpError('Channel reactions require the original server ID (server_id). Wait for the ACK or use the key from messages.update.', { statusCode: 400 });
                }
                const isEventMsg = 'event' in content && !!content.event;
                const isDeleteMsg = 'delete' in content && !!content.delete;
                const isEditMsg = 'edit' in content && !!content.edit;
                const isPinMsg = 'pin' in content && !!content.pin;
                const isKeepMsg = 'keep' in content && !!content.keep;
                const isPollMsg = 'poll' in content && !!content.poll;
                const isQuizMsg = 'poll' in content && !!content.poll.pollType;
                const isAiMsg = 'ai' in content && !!content.ai;
                const isNeedBizAttrs = 'secureMetaServiceLabel' in content && !!content.secureMetaServiceLabel;
                const additionalAttributes = options.additionalAttributes || {};
                const additionalNodes = options.additionalNodes || [];
                // interactive, replyButtons and list go out with the plain `<biz>` node WA Web reads (Baileys 7.2.4).
                // Pass `hostedBiz: true` in the options to keep the hosted node, and `buttons` / `interactiveButtons` /
                // `secureMetaServiceLabel` always keep it.
                if (!options.hostedBiz && !isNeedBizAttrs && (content.interactive || content.replyButtons || content.list)) {
                    await plainBizMessageIds.set(fullMsg.key.id, true);
                }
                // required for delete
                if (isDeleteMsg || isKeepMsg) {
                    // if the chat is a group, and I am not the author, then delete the message as an admin
                    if (isJidGroup(content.delete?.remoteJid) && !content.delete?.fromMe) {
                        additionalAttributes.edit = '8';
                    }
                    else {
                        additionalAttributes.edit = '7';
                    }
                }
                else if (isEditMsg) {
                    additionalAttributes.edit = isNewsletter ? '3' : '1';
                }
                else if (unkeepKey?.fromMe && keepKey === unkeepKey) {
                    // WAWebSendMsgCommonApi.getEditAttrValue: undoing a keep on your own message counts as a sender revoke
                    additionalAttributes.edit = '7';
                }
                else if (isPinMsg) {
                    additionalAttributes.edit = '2';
                }
                else if (isPollMsg) {
                    if (!isNewsletter && isQuizMsg) {
                        throw new HttpError('Quiz are only allowed for newsletter', { statusCode: 400 });
                    }
                    additionalNodes.push({
                        tag: 'meta',
                        attrs: {
                            // Lia@Note 08-02-26 --- Still a hypothesis regarding PollResult ༎ຶ⁠‿⁠༎ຶ
                            polltype: isQuizMsg ? 'quiz_creation' : 'creation',
                            contenttype: isPollMsg && isNewsletter ? 'text' : undefined
                        },
                        content: undefined
                    });
                }
                else if (isEventMsg) {
                    additionalNodes.push({
                        tag: 'meta',
                        attrs: {
                            event_type: 'creation'
                        },
                        content: undefined
                    });
                }
                // Lia@Changes 30-01-26 --- Add support for AI label in message when "ai" is true, but works only in private chat
                else if (isAiMsg) {
                    if (!(isPnUser(jid) || isLidUser(jid))) {
                        throw new HttpError('AI icon on message are only allowed in private chat', { statusCode: 400 });
                    }
                    if ('messageContextInfo' in fullMsg.message && !!fullMsg.message.messageContextInfo) {
                        fullMsg.message.messageContextInfo.supportPayload = BIZ_BOT_SUPPORT_PAYLOAD;
                    }
                    ;
                    additionalNodes.push({
                        tag: 'bot',
                        attrs: {
                            biz_bot: '1'
                        },
                        content: undefined
                    });
                    delete content.ai;
                }
                let scheduled;
                let scheduledMediaType;
                if (scheduledTimestamp) {
                    const reason = getUnschedulableReason(fullMsg.message) ||
                        (fullMsg.message?.groupStatusMessage || fullMsg.message?.groupStatusMessageV2 ? 'statuses cannot be scheduled' : undefined);
                    if (reason) {
                        throw new HttpError(`This message cannot be scheduled: ${reason}`, { statusCode: 400 });
                    }
                    // WAWebScheduledMsgSenderJob.maybeWrapScheduledMessageForSend: the stanza keeps the type and
                    // mediatype of the message inside, and the key goes in <meta type="scheduled_message">
                    const original = fullMsg.message;
                    scheduled = encryptScheduledMessage(original);
                    additionalAttributes.type = getMessageType(normalizeMessageContent(original));
                    scheduledMediaType = getMediaType(normalizeMessageContent(original));
                    additionalNodes.push(buildScheduledMessageMetaNode(scheduled.revealKeyId, {
                        scheduledTimestamp,
                        revealKey: scheduled.revealKey
                    }));
                    fullMsg.message = scheduled.wrapped;
                    // stored before the send, so a post that arrives with the ack finds it
                    await rememberScheduledMessage(fullMsg.key, scheduled, scheduledTimestamp);
                }
                try {
                    await relayMessage(jid, fullMsg.message, {
                        messageId: fullMsg.key.id,
                        useCachedGroupMetadata: options.useCachedGroupMetadata,
                        addBizAttributes: isNeedBizAttrs,
                        statusJidList: options.statusJidList,
                        additionalAttributes,
                        additionalNodes,
                        ...(options.groupDirectReceivers ? { groupDirectReceivers: options.groupDirectReceivers } : {}),
                        newsletterSubscriberOnly: options.newsletterSubscriberOnly,
                        newsletterMessage: fullMsg,
                        newsletterReactionServerId,
                        newsletterReactionTargetId,
                        // a scheduled message is accepted only once the server acks it
                        ...(scheduled ? { awaitServerAck: true, mediaType: scheduledMediaType } : {})
                    });
                }
                catch (error) {
                    // keep the record when the outcome is unknown (timeout, lost connection), so a later post still matches
                    const statusCode = error instanceof HttpError ? error.output.statusCode : undefined;
                    if (scheduled &&
                        statusCode !== DisconnectReason.timedOut &&
                        statusCode !== DisconnectReason.connectionClosed) {
                        await forgetScheduledMessage(fullMsg.key, scheduled.revealKeyId);
                    }
                    if (scheduled && error instanceof HttpError && error.output.statusCode === SCHEDULED_MESSAGE_LIMIT_NACK_CODE) {
                        throw new HttpError('This chat already has as many scheduled messages as WhatsApp allows', {
                            statusCode: SCHEDULED_MESSAGE_LIMIT_NACK_CODE,
                            data: { key: fullMsg.key }
                        });
                    }
                    throw error;
                }
                emitOwnMessage(fullMsg);
                // Lia@Changes 31-01-26 --- Add support for album messages
                // Lia@Note 06-02-26 --- Refactored to reduce high RSS usage (⁠╥⁠﹏⁠╥⁠)
                if ('album' in content) {
                    const { delayMs = 1500 } = options;
                    for (const albumMedia of content.album) {
                        const albumMsg = await generateWAMessage(jid, albumMedia, {
                            logger,
                            userJid,
                            upload: waUploadToServer,
                            mediaCache: config.mediaCache,
                            options: config.options,
                            ...options,
                            messageId: generateMessageIDV2(userJid)
                        });
                        if (!hasValidAlbumMedia(normalizeMessageContent(albumMsg.message))) {
                            throw new HttpError('Invalid message type for album', { statusCode: 400 });
                        }
                        (_a = albumMsg.message).messageContextInfo || (_a.messageContextInfo = {});
                        albumMsg.message.messageContextInfo.messageAssociation = {
                            parentMessageKey: fullMsg.key,
                            associationType: AssociationType.MEDIA_ALBUM
                        };
                        await relayMessage(jid, albumMsg.message, {
                            messageId: albumMsg.key.id,
                            useCachedGroupMetadata: options.useCachedGroupMetadata,
                            addBizAttributes: isNeedBizAttrs,
                            statusJidList: options.statusJidList,
                            additionalAttributes,
                            additionalNodes
                        });
                        if (config.emitOwnEvents) {
                            process.nextTick(async () => {
                                await messageMutex.mutex(() => upsertMessage(albumMsg, 'append'));
                            });
                        }
                        await delay(delayMs);
                    }
                }
                return fullMsg;
            }
        }
    };
    /**
     * Elyrine: send a message with a custom/auto link preview (chats, groups, status and channels).
     * The thumbnail keeps the ratio of the source image (16:9 stays 16:9, 1:1 stays 1:1 ...).
     * @param input URL string, or { text?, url?, title?, description?, thumbnail?, favicon?, highQuality?, thumbnailSize?, strict?, ...messageContent }
     */
    /**
     * Sends an audio sticker: a sticker (from `sticker`, `image` or `video`) with a sound attached.
     * The sound comes from `audio` / `audioUrl`, a quoted audio, or the video.
     */
    api.sendStAudioMessage = async (jid, content, options = {}) => {
        const userJid = authState.creds.me.id;
        const genOpts = {
            logger,
            userJid,
            upload: waUploadToServer,
            mediaCache: config.mediaCache,
            options: config.options,
            ...options,
            jid
        };
        const message = await prepareAudioStickerMessage(content, genOpts);
        const fullMsg = generateWAMessageFromContent(jid, message, {
            ...genOpts,
            messageId: generateMessageIDV2(userJid)
        });
        await relayMessage(jid, fullMsg.message, {
            messageId: fullMsg.key.id,
            useCachedGroupMetadata: options.useCachedGroupMetadata,
            statusJidList: options.statusJidList,
            additionalAttributes: options.additionalAttributes,
            additionalNodes: options.additionalNodes
        });
        if (config.emitOwnEvents) {
            process.nextTick(async () => {
                await messageMutex.mutex(() => upsertMessage(fullMsg, 'append'));
            });
        }
        return fullMsg;
    };
    /**
     * Sets the chat theme of a group: a wallpaper (image path/URL/Buffer, stock or animated id), a solid colour,
     * a named theme and/or a bubble colour scheme, or `{ reset: true }`. `setThemeGroup(jid, 'example')` lists the presets.
     */
    api.setThemeGroup = async (jid, content, options = {}) => {
        if (!isJidGroup(jid)) {
            throw new HttpError('setThemeGroup only accepts a group jid', { statusCode: 400, data: { jid } });
        }
        if (isChatThemeExample(content)) {
            return getChatThemeExamples();
        }
        const userJid = authState.creds.me.id;
        const genOpts = {
            logger,
            userJid,
            upload: waUploadToServer,
            mediaCache: config.mediaCache,
            options: config.options,
            ...options,
            jid
        };
        const messages = await prepareChatThemeMessages(content, genOpts);
        let fullMsg;
        for (const message of messages) {
            const currentMsg = generateWAMessageFromContent(jid, message, {
                ...genOpts,
                messageId: generateMessageIDV2(userJid)
            });
            fullMsg = currentMsg;
            await relayMessage(jid, currentMsg.message, {
                messageId: currentMsg.key.id,
                mediaType: 'chat_theme',
                messageType: 'media',
                useCachedGroupMetadata: options.useCachedGroupMetadata,
                statusJidList: options.statusJidList,
                additionalAttributes: options.additionalAttributes,
                additionalNodes: options.additionalNodes
            });
            if (config.emitOwnEvents) {
                process.nextTick(async () => {
                    await messageMutex.mutex(() => upsertMessage(currentMsg, 'append'));
                });
            }
        }
        return fullMsg;
    };
    api.setThemGroup = api.setThemeGroup;
    api.setTgemGroup = api.setThemeGroup;
    api.sendLinkPreview = async (jid, input, options = {}) => {
        const data = typeof input === 'string' ? { text: input } : { ...input };
        const { text: rawText, url: rawUrl, title, description, thumbnail, favicon, canonicalUrl, previewType, thumbnailSize, highQuality, strict = false, timeout, headers, ...content } = data;
        const url = rawUrl ?? (rawText ? extractUrlFromText(rawText) : undefined);
        if (!url) {
            throw new HttpError('sendLinkPreview needs a url (or a text that contains one)', { statusCode: 400 });
        }
        let text = rawText ?? url;
        if (!text.includes(url)) {
            text = `${text}\n${url}`;
        }
        const newsletter = isJidNewsletter(jid);
        let linkPreview;
        try {
            linkPreview = await buildLinkPreview(url, { title, description, thumbnail, favicon, canonicalUrl, previewType, thumbnailSize, highQuality, matchedText: url }, {
                timeout,
                headers: headers ?? httpRequestOptions?.headers,
                upload: generateHighQualityLinkPreview !== false || highQuality ? waUploadToServer : undefined,
                logger,
                newsletter
            });
        }
        catch (error) {
            if (strict) {
                throw error;
            }
            logger.warn({ err: error?.message, url }, 'link preview failed, sending plain text');
        }
        if (!linkPreview && strict) {
            throw new HttpError('No preview data found for this url', { statusCode: 422 });
        }
        return api.sendMessage(jid, { ...content, text, ...(linkPreview ? { linkPreview } : {}) }, options);
    };
    return api;
};
