import { randomBytes } from 'node:crypto';
import { URL } from 'node:url';
import { promisify } from 'node:util';
import { proto } from '../../WAProto/index.js';
import { HttpError, encodeQR } from '../Addon/index.js';
import { DEF_CALLBACK_PREFIX, DEF_TAG_PREFIX, INITIAL_PREKEY_COUNT, MIN_PREKEY_COUNT, NOISE_WA_HEADER, PROCESSABLE_HISTORY_TYPES, TimeMs, UPLOAD_TIMEOUT, PAIRING_RESPONSE_GRACE_MS } from '../Defaults/index.js';
import { QueryIds, ReachoutTimelockEnforcementType } from '../Types/index.js';
import { DisconnectReason, XWAPaths } from '../Types/index.js';
import { createDebugTrace, describeClientPayload, describeNode, hintForStatus } from '../Utils/debug-trace.js';
import { addTransactionCapability, aesEncryptCTR, bindWaitForConnectionUpdate, buildPairingQRData, bytesToCrockford, configureSuccessfulPairing, Curve, defaultReconnectPolicy, derivePairingCodeKey, generateLoginNode, generateMdTagPrefix, generateRegistrationNode, getCodeFromWSError, getCompanionPlatformId, getPairingCodePlatform, isAndroidBrowser, sanitizeBrowser, getErrorCodeFromStreamError, getNextPreKeysNode, makeEventBuffer, makeNoiseHandler, promiseTimeout, signedKeyPair, xmppSignedPreKey } from '../Utils/index.js';
import { assertNodeErrorFree, binaryNodeToString, encodeBinaryNode, getAllBinaryNodeChildren, getBinaryNodeChild, getBinaryNodeChildren, isHostedLidUser, isLidUser, jidDecode, jidEncode, jidNormalizedUser, S_WHATSAPP_NET } from '../WABinary/index.js';
import { BinaryInfo } from '../WAM/BinaryInfo.js';
import { stripUsernamePrefix } from '../Utils/username.js';
import { USyncQuery, USyncUser } from '../WAUSync/index.js';
import { WebSocketClient } from './Client/index.js';
import { executeWMexQuery } from './mex.js';
/**
 * Connects to WA servers and performs:
 * - simple queries (no retry mechanism, wait for connection establishment)
 * - listen to messages and emit events
 * - query phone connection
 */
export const makeSocket = (config) => {
    const { waWebSocketUrl, connectTimeoutMs, logger, keepAliveIntervalMs, browser: configuredBrowser, auth: authState, printQRInTerminal, defaultQueryTimeoutMs, transactionOpts, qrTimeout, pairingCodeTimeoutMs, makeSignalRepository } = config;
    const browser = sanitizeBrowser(configuredBrowser);
    config.browser = browser;
    const dbg = createDebugTrace(config, logger);
    dbg('config', {
        browser,
        android: isAndroidBrowser(browser),
        spoofAndroid: !!config.viewOnce?.spoofAndroid,
        version: config.version,
        waWebSocketUrl: typeof waWebSocketUrl === 'string' ? waWebSocketUrl : waWebSocketUrl?.href,
        hasSavedSession: !!authState?.creds?.me,
        registered: !!authState?.creds?.registered,
        hasRoutingInfo: !!authState?.creds?.routingInfo,
        pairingCodeSet: !!authState?.creds?.pairingCode,
        syncFullHistory: !!config.syncFullHistory,
        countryCode: config.countryCode,
        printQRInTerminal: !!printQRInTerminal,
        autoConnect: config.autoConnect !== false
    });
    if (dbg.enabled && isAndroidBrowser(browser)) {
        dbg('android.note', {
            summary: 'Android browser identity: the socket speaks the WhatsApp Web protocol but tells the server platform=ANDROID.',
            checks: [
                'userAgent.osVersion / device are "0.1" / "Desktop" unless viewOnce.spoofAndroid is set (see client.payload below)',
                'webInfo is left out of the payload for Android; a server that expects it can answer 401 / 403 / 516',
                'on a QR login the QR carries the companion platform id of the Android browser'
            ]
        });
    }
    const publicWAMBuffer = new BinaryInfo();
    let serverTimeOffsetMs = 0;
    const uqTagId = generateMdTagPrefix();
    const generateMessageTag = () => `${uqTagId}${epoch++}`;
    if (isAndroidBrowser(browser)) {
        logger.warn('⚠️ Using the Android browser is experimental and may lead to unexpected behavior. Use at your own risk.');
    }
    const syncDisabled = PROCESSABLE_HISTORY_TYPES.map(syncType => config.shouldSyncHistoryMessage({ syncType })).filter(x => x === false)
        .length === PROCESSABLE_HISTORY_TYPES.length;
    if (syncDisabled) {
        logger.warn('⚠️ DANGER: DISABLING ALL SYNC BY shouldSyncHistoryMsg PREVENTS BAILEYS FROM ACCESSING INITIAL LID MAPPINGS, LEADING TO INSTABILIY AND SESSION ERRORS');
    }
    const url = new URL(typeof waWebSocketUrl === 'string' ? waWebSocketUrl : waWebSocketUrl.href);
    if (config.mobile || url.protocol === 'tcp:') {
        throw new HttpError('Mobile API is not supported anymore', { statusCode: DisconnectReason.loggedOut });
    }
    // Baileys 7.2.3 #3137: only the default endpoint inherits the saved edge routing (the old check compared the protocol without its colon, so it never matched)
    const route = authState?.creds?.routingInfo;
    if (url.href.startsWith('wss://web.whatsapp.com/ws/chat') && Buffer.isBuffer(route) && route.length) {
        url.searchParams.set('ED', route.toString('base64url'));
    }
    /**
     * `true` (the default): connect now, and destroy the socket when the connection ends.
     * `false`: the socket owns its connection; see `connect()`, `disconnect()`, `destroy()`.
     */
    const autoConnect = config.autoConnect !== false;
    const reconnectPolicy = config.reconnect === false
        ? undefined
        : typeof config.reconnect === 'function'
            ? config.reconnect
            : defaultReconnectPolicy;
    if (autoConnect && config.reconnect !== undefined) {
        logger.warn('the reconnect option only applies to sockets created with autoConnect: false; ignoring it');
    }
    const makeConnectionNoise = () => {
        /** ephemeral key pair used to encrypt/decrypt communication. Unique for each connection */
        const keyPair = Curve.generateKeyPair();
        /** WA noise protocol wrapper */
        const handler = makeNoiseHandler({
            keyPair,
            NOISE_HEADER: NOISE_WA_HEADER,
            logger,
            routingInfo: authState?.creds?.routingInfo,
            certificateRoot: config.noiseCertificateRoot
        });
        return { keyPair, handler };
    };
    let { keyPair: ephemeralKeyPair, handler: noise } = makeConnectionNoise();
    const ws = new WebSocketClient(url, config);
    const sendPromise = promisify(ws.send);
    /** send a raw buffer */
    const sendRawMessage = async (data) => {
        if (!ws.isOpen) {
            throw new HttpError('Connection Closed', { statusCode: DisconnectReason.connectionClosed });
        }
        const bytes = noise.encodeFrame(data);
        await promiseTimeout(connectTimeoutMs, async (resolve, reject) => {
            try {
                await sendPromise.call(ws, bytes);
                resolve();
            }
            catch (error) {
                reject(error);
            }
        });
    };
    /** send a binary node */
    const sendNode = (frame) => {
        if (logger.level === 'trace') {
            logger.trace({ xml: binaryNodeToString(frame), msg: 'xml send' });
        }
        const buff = encodeBinaryNode(frame);
        return sendRawMessage(buff);
    };
    /**
     * Wait for a message with a certain tag to be received
     * @param msgId the message tag to await
     * @param timeoutMs timeout after which the promise will reject (408). A tag that is already awaited rejects with 409.
     */
    const inFlightQueryTags = new Set();
    const waitForMessage = async (msgId, timeoutMs = defaultQueryTimeoutMs) => {
        if (inFlightQueryTags.has(msgId)) {
            // a second waiter on the same tag would steal (or lose) the response: fail it right away
            throw new HttpError('duplicate in-flight query tag', { statusCode: 409, data: { msgId } });
        }
        inFlightQueryTags.add(msgId);
        let onRecv;
        let onErr;
        try {
            const result = await promiseTimeout(timeoutMs, (resolve, reject) => {
                onRecv = data => {
                    resolve(data);
                };
                onErr = err => {
                    reject(err ||
                        new HttpError('Connection Closed', {
                            statusCode: DisconnectReason.connectionClosed
                        }));
                };
                ws.on(`TAG:${msgId}`, onRecv);
                ws.on('close', onErr);
                ws.on('error', onErr);
                return () => reject(new HttpError('Query Cancelled'));
            });
            return result;
        }
        catch (error) {
            // a timeout throws a 408 (it used to resolve undefined, which callers mistook for "no tag")
            if (error instanceof HttpError && error.output?.statusCode === DisconnectReason.timedOut) {
                logger?.warn?.({ msgId }, 'timed out waiting for message');
                throw new HttpError(`Timed out waiting for response to query ${msgId}`, {
                    statusCode: DisconnectReason.timedOut,
                    data: { msgId, timeoutMs }
                });
            }
            throw error;
        }
        finally {
            inFlightQueryTags.delete(msgId);
            if (onRecv)
                ws.off(`TAG:${msgId}`, onRecv);
            if (onErr) {
                ws.off('close', onErr);
                ws.off('error', onErr);
            }
        }
    };
    /** send a query, and wait for its response. auto-generates message ID if not provided */
    const query = async (node, timeoutMs) => {
        if (!node.attrs.id) {
            node.attrs.id = generateMessageTag();
        }
        const msgId = node.attrs.id;
        const result = await promiseTimeout(timeoutMs, async (resolve, reject) => {
            const result = waitForMessage(msgId, timeoutMs).catch(reject);
            sendNode(node)
                .then(async () => resolve(await result))
                .catch(reject);
        });
        if (result && 'tag' in result) {
            assertNodeErrorFree(result);
        }
        return result;
    };
    // Validate current key-bundle on server; on failure, trigger pre-key upload and rethrow
    const digestKeyBundle = async () => {
        const res = await query({
            tag: 'iq',
            attrs: { to: S_WHATSAPP_NET, type: 'get', xmlns: 'encrypt' },
            content: [{ tag: 'digest', attrs: {} }]
        });
        const digestNode = getBinaryNodeChild(res, 'digest');
        if (!digestNode) {
            await uploadPreKeys();
            throw new Error('encrypt/get digest returned no digest node');
        }
    };
    // Rotate our signed pre-key on server; on failure, run digest as fallback and rethrow
    const rotateSignedPreKey = async () => {
        const newId = (creds.signedPreKey.keyId || 0) + 1;
        const skey = await signedKeyPair(creds.signedIdentityKey, newId);
        await query({
            tag: 'iq',
            attrs: { to: S_WHATSAPP_NET, type: 'set', xmlns: 'encrypt' },
            content: [
                {
                    tag: 'rotate',
                    attrs: {},
                    content: [xmppSignedPreKey(skey)]
                }
            ]
        });
        // Persist new signed pre-key in creds
        ev.emit('creds.update', { signedPreKey: skey });
    };
    const executeUSyncQuery = async (usyncQuery) => {
        if (usyncQuery.protocols.length === 0) {
            throw new HttpError('USyncQuery must have at least one protocol');
        }
        // todo: validate users, throw WARNING on no valid users
        // variable below has only validated users
        const validUsers = usyncQuery.users;
        const userNodes = validUsers.map(user => {
            return {
                tag: 'user',
                attrs: {
                    jid: !user.phone ? user.id : undefined
                },
                content: usyncQuery.protocols.map(a => a.getUserElement(user)).filter(a => a !== null)
            };
        });
        const listNode = {
            tag: 'list',
            attrs: {},
            content: userNodes
        };
        const queryNode = {
            tag: 'query',
            attrs: {},
            content: usyncQuery.protocols.map(a => a.getQueryElement())
        };
        const iq = {
            tag: 'iq',
            attrs: {
                to: S_WHATSAPP_NET,
                type: 'get',
                xmlns: 'usync'
            },
            content: [
                {
                    tag: 'usync',
                    attrs: {
                        context: usyncQuery.context,
                        mode: usyncQuery.mode,
                        sid: generateMessageTag(),
                        last: 'true',
                        index: '0'
                    },
                    content: [queryNode, listNode]
                }
            ]
        };
        const result = await query(iq);
        return usyncQuery.parseUSyncQueryResult(result);
    };
    const onWhatsApp = async (...phoneNumber) => {
        let usyncQuery = new USyncQuery();
        let contactEnabled = false;
        for (const jid of phoneNumber) {
            if (isLidUser(jid)) {
                logger?.warn('LIDs are not supported with onWhatsApp');
                continue;
            }
            else {
                if (!contactEnabled) {
                    contactEnabled = true;
                    usyncQuery = usyncQuery.withContactProtocol();
                }
                const phone = `+${jid.replace('+', '').split('@')[0]?.split(':')[0]}`;
                usyncQuery.withUser(new USyncUser().withPhone(phone));
            }
        }
        if (usyncQuery.users.length === 0) {
            return []; // return early without forcing an empty query
        }
        const results = await executeUSyncQuery(usyncQuery);
        if (results) {
            return results.list.filter(a => !!a.contact).map(({ contact, id }) => ({ jid: id, exists: contact }));
        }
    };
    const onWhatsAppUsername = async (...usernames) => {
        let usyncQuery = new USyncQuery().withContactProtocol();
        let added = 0;
        const requestedUsernames = [];
        for (const entry of usernames) {
            const raw = typeof entry === 'string' ? entry : entry?.username;
            const username = typeof raw === 'string' ? raw.replace(/^@/, '').trim() : '';
            if (!username) {
                continue;
            }
            const user = new USyncUser().withUsername(username);
            const pin = typeof entry === 'object' && entry !== null ? entry.pin ?? entry.usernameKey : undefined;
            if (pin !== undefined && pin !== null) {
                user.withUsernameKey(pin);
            }
            usyncQuery.withUser(user);
            requestedUsernames.push(username);
            added++;
        }
        if (added === 0) {
            return [];
        }
        const results = await executeUSyncQuery(usyncQuery);
        if (results) {
            const found = results.list.filter(a => !!a.contact).map(({ contact, id }) => ({ jid: id, exists: contact, username: contact?.username }));
            const mappings = [];
            for (const entry of found) {
                // with a single requested username the answer can only be about it
                const username = entry.username || (added === 1 ? requestedUsernames[0] : undefined);
                if (username && entry.exists?.type !== 'out') {
                    mappings.push({ lid: entry.jid, username });
                }
            }
            if (mappings.length > 0) {
                try {
                    await signalRepository.usernameMapping.storeUsernameMappings(mappings);
                }
                catch (error) {
                    logger?.warn?.({ error }, 'failed to store username mapping');
                }
            }
            return found.map(({ jid, exists }) => ({ jid, exists }));
        }
        return [];
    };
    const getUsernames = async (...jids) => {
        const list = jids.flat();
        let usyncQuery = new USyncQuery().withUsernameProtocol();
        let added = 0;
        for (const entry of list) {
            const value = typeof entry === 'string' ? entry : '';
            if (!value || !value.includes('@')) {
                continue;
            }
            usyncQuery.withUser(new USyncUser().withId(jidNormalizedUser(value)));
            added++;
        }
        if (added === 0) {
            return [];
        }
        const results = await executeUSyncQuery(usyncQuery);
        if (results) {
            return results.list
                .filter(a => typeof a.username === 'string' && a.username.length > 0)
                .map(({ username, id }) => ({ jid: id, username }));
            if (found.length > 0) {
                try {
                    await signalRepository.usernameMapping.storeUsernameMappings(found.map(({ jid, username }) => ({ lid: jid, username })));
                }
                catch (error) {
                    logger?.warn?.({ error }, 'failed to store username mapping');
                }
            }
            return found;
        }
        return [];
    };
    const getLIDForUsername = async (username) => {
        const value = typeof username === 'string' ? stripUsernamePrefix(username).trim() : '';
        if (!value) {
            return null;
        }
        const cached = await signalRepository.usernameMapping.getLIDForUsername(value);
        if (cached) {
            return cached;
        }
        const results = await onWhatsAppUsername(value);
        return results[0]?.jid || null;
    };
    const getUsernameForLID = async (lid) => {
        if (typeof lid !== 'string' || (!isLidUser(lid) && !isHostedLidUser(lid))) {
            return null;
        }
        const cached = await signalRepository.usernameMapping.getUsernameForLID(lid);
        if (cached) {
            return cached;
        }
        const results = await getUsernames(lid);
        return results[0]?.username || null;
    };
    const pnFromLIDUSync = async (jids) => {
        const usyncQuery = new USyncQuery().withLIDProtocol().withContext('background');
        for (const jid of jids) {
            if (isLidUser(jid)) {
                logger?.warn('LID user found in LID fetch call');
                continue;
            }
            else {
                usyncQuery.withUser(new USyncUser().withId(jid));
            }
        }
        if (usyncQuery.users.length === 0) {
            return []; // return early without forcing an empty query
        }
        const results = await executeUSyncQuery(usyncQuery);
        if (results) {
            return results.list.filter(a => !!a.lid).map(({ lid, id }) => ({ pn: id, lid: lid }));
        }
        return [];
    };
    const ev = makeEventBuffer(logger);
    const { creds } = authState;
    // add transaction capability
    const keys = addTransactionCapability(authState.keys, logger, transactionOpts);
    const signalRepository = makeSignalRepository({ creds, keys }, logger, pnFromLIDUSync);
    let lastDateRecv;
    let epoch = 1;
    let keepAliveReq;
    let keepAliveGeneration = 0;
    let qrTimer;
    /** true once the current connection has ended (or before the first one starts) */
    let closed = !autoConnect;
    let status = 'idle';
    /** set by `disconnect()` / `destroy()`: do not reconnect until `connect()` is called again */
    let stopReconnecting = false;
    let reconnectAttempt = 0;
    let reconnectTimer;
    /** settles the promise `connect()` returned */
    let pendingConnect;
    /** resolves when the connection that is closing has finished closing */
    let closingPromise;
    /** set once `end()` or `destroy()` starts */
    let destroying = false;
    /** run when a connection ends; the socket may connect again */
    const connectionEndHandlers = [];
    /** run once, when the socket is destroyed */
    const socketEndHandlers = [];
    /** log & process any unexpected errors */
    const onUnexpectedError = (err, msg) => {
        logger.error({ err }, `unexpected error in '${msg}'`);
    };
    /** await the next incoming message */
    const awaitNextMessage = async (sendMsg) => {
        if (!ws.isOpen) {
            throw new HttpError('Connection Closed', {
                statusCode: DisconnectReason.connectionClosed
            });
        }
        let onOpen;
        let onClose;
        const result = promiseTimeout(connectTimeoutMs, (resolve, reject) => {
            onOpen = resolve;
            onClose = mapWebSocketError(reject);
            ws.on('frame', onOpen);
            ws.on('close', onClose);
            ws.on('error', onClose);
        }).finally(() => {
            ws.off('frame', onOpen);
            ws.off('close', onClose);
            ws.off('error', onClose);
        });
        if (sendMsg) {
            sendRawMessage(sendMsg).catch(onClose);
        }
        return result;
    };
    /** connection handshake */
    const validateConnection = async () => {
        let helloMsg = {
            clientHello: { ephemeral: ephemeralKeyPair.public }
        };
        helloMsg = proto.HandshakeMessage.fromObject(helloMsg);
        logger.info({ browser, helloMsg }, 'connected to WA');
        const init = proto.HandshakeMessage.encode(helloMsg).finish();
        const result = await awaitNextMessage(init);
        const handshake = proto.HandshakeMessage.decode(result);
        logger.trace({ handshake }, 'handshake recv from WA');
        dbg('handshake.server', {
            hasServerHello: !!handshake.serverHello,
            ephemeralBytes: handshake.serverHello?.ephemeral?.length,
            staticBytes: handshake.serverHello?.static?.length,
            payloadBytes: handshake.serverHello?.payload?.length
        });
        const keyEnc = noise.processHandshake(handshake, creds.noiseKey);
        let node;
        if (!creds.me || (!!creds.pairingCode && !creds.registered)) {
            node = generateRegistrationNode(creds, config);
            logger.info({ node }, 'not logged in, attempting registration...');
        }
        else {
            node = generateLoginNode(creds.me.id, config);
            logger.info({ node }, 'logging in...');
        }
        dbg('client.payload', describeClientPayload(node));
        const payloadEnc = noise.encrypt(proto.ClientPayload.encode(node).finish());
        await sendRawMessage(proto.HandshakeMessage.encode({
            clientFinish: {
                static: keyEnc,
                payload: payloadEnc
            }
        }).finish());
        await noise.finishInit();
        dbg('handshake.done', { note: 'client finish sent; waiting for the server (success / failure / pair-device)' });
        startKeepAliveRequest();
    };
    const getAvailablePreKeysOnServer = async () => {
        const result = await query({
            tag: 'iq',
            attrs: {
                id: generateMessageTag(),
                xmlns: 'encrypt',
                type: 'get',
                to: S_WHATSAPP_NET
            },
            content: [{ tag: 'count', attrs: {} }]
        });
        const countChild = getBinaryNodeChild(result, 'count');
        return +countChild.attrs.value;
    };
    // WAWeb has no time throttle here; the server drives uploads via PreKeyLow notifications.
    let uploadPreKeysPromise = null;
    /** generates and uploads a set of pre-keys to the server */
    const uploadPreKeys = async (count = MIN_PREKEY_COUNT) => {
        if (uploadPreKeysPromise) {
            logger.debug('Pre-key upload already in progress, waiting for completion');
            await uploadPreKeysPromise;
            return;
        }
        const uploadLogic = async (retryCount) => {
            logger.info({ count, retryCount }, 'uploading pre-keys');
            // Generate and save pre-keys atomically (prevents ID collisions on retry)
            const node = await keys.transaction(async () => {
                logger.debug({ requestedCount: count }, 'generating pre-keys with requested count');
                const { update, node } = await getNextPreKeysNode({ creds, keys }, count);
                // Update credentials immediately to prevent duplicate IDs on retry
                ev.emit('creds.update', update);
                return node;
            }, creds?.me?.id || 'upload-pre-keys');
            // Upload to server (outside transaction, can fail without affecting local keys)
            try {
                await query(node);
                logger.info({ count }, 'uploaded pre-keys successfully');
            }
            catch (uploadError) {
                logger.error({ uploadError: uploadError.toString(), count }, 'Failed to upload pre-keys to server');
                // Recurse into uploadLogic; calling uploadPreKeys would await its own in-flight promise.
                if (retryCount < 3) {
                    const backoffDelay = Math.min(1000 * Math.pow(2, retryCount), 10000);
                    logger.info(`Retrying pre-key upload in ${backoffDelay}ms`);
                    await new Promise(resolve => setTimeout(resolve, backoffDelay));
                    return uploadLogic(retryCount + 1);
                }
                throw uploadError;
            }
        };
        // Add timeout protection
        uploadPreKeysPromise = Promise.race([
            uploadLogic(0),
            new Promise((_, reject) => setTimeout(() => reject(new HttpError('Pre-key upload timeout', { statusCode: 408 })), UPLOAD_TIMEOUT))
        ]);
        try {
            await uploadPreKeysPromise;
        }
        finally {
            uploadPreKeysPromise = null;
        }
    };
    const verifyCurrentPreKeyExists = async () => {
        const currentPreKeyId = creds.nextPreKeyId - 1;
        if (currentPreKeyId <= 0) {
            return { exists: false, currentPreKeyId: 0 };
        }
        const preKeys = await keys.get('pre-key', [currentPreKeyId.toString()]);
        const exists = !!preKeys[currentPreKeyId.toString()];
        return { exists, currentPreKeyId };
    };
    const uploadPreKeysToServerIfRequired = async () => {
        try {
            let count = 0;
            const preKeyCount = await getAvailablePreKeysOnServer();
            if (preKeyCount === 0)
                count = INITIAL_PREKEY_COUNT;
            else
                count = MIN_PREKEY_COUNT;
            const { exists: currentPreKeyExists, currentPreKeyId } = await verifyCurrentPreKeyExists();
            logger.info(`${preKeyCount} pre-keys found on server`);
            logger.info(`Current prekey ID: ${currentPreKeyId}, exists in storage: ${currentPreKeyExists}`);
            const lowServerCount = preKeyCount <= count;
            const missingCurrentPreKey = !currentPreKeyExists && currentPreKeyId > 0;
            const shouldUpload = lowServerCount || missingCurrentPreKey;
            if (shouldUpload) {
                const reasons = [];
                if (lowServerCount)
                    reasons.push(`server count low (${preKeyCount})`);
                if (missingCurrentPreKey)
                    reasons.push(`current prekey ${currentPreKeyId} missing from storage`);
                logger.info(`Uploading PreKeys due to: ${reasons.join(', ')}`);
                await uploadPreKeys(count);
            }
            else {
                logger.info(`PreKey validation passed - Server: ${preKeyCount}, Current prekey ${currentPreKeyId} exists`);
            }
        }
        catch (error) {
            logger.error({ error }, 'Failed to check/upload pre-keys during initialization');
            // Don't throw - allow connection to continue even if pre-key check fails
        }
    };
    const logListenerError = (err, event) => {
        logger.error({ err, event: String(event) }, 'error in handling received frame');
    };
    ws.onListenerError = logListenerError;
    /**
     * Emits one event for a frame. A listener that throws is logged, so it can't stop
     * the frame from reaching the other events, or take down the process.
     * Rejections from async listeners are logged through ws.onListenerError.
     */
    const emitFrameEvent = (event, frame) => {
        try {
            return ws.emit(event, frame);
        }
        catch (err) {
            logListenerError(err, event);
            return true;
        }
    };
    const onMessageReceived = async (data) => {
        try {
          await noise.decodeFrame(data, frame => {
            // reset ping timeout
            lastDateRecv = new Date();
            let anyTriggered = false;
            anyTriggered = emitFrameEvent('frame', frame);
            // if it's a binary node
            if (!(frame instanceof Uint8Array)) {
                const msgId = frame.attrs.id;
                if (logger.level === 'trace') {
                    logger.trace({ xml: binaryNodeToString(frame), msg: 'recv xml' });
                }
                /* Check if this is a response to a message we sent */
                anyTriggered = emitFrameEvent(`${DEF_TAG_PREFIX}${msgId}`, frame) || anyTriggered;
                /* Check if this is a response to a message we are expecting */
                const l0 = frame.tag;
                const l1 = frame.attrs || {};
                const l2 = Array.isArray(frame.content) ? frame.content[0]?.tag : '';
                for (const key of Object.keys(l1)) {
                    anyTriggered = emitFrameEvent(`${DEF_CALLBACK_PREFIX}${l0},${key}:${l1[key]},${l2}`, frame) || anyTriggered;
                    anyTriggered = emitFrameEvent(`${DEF_CALLBACK_PREFIX}${l0},${key}:${l1[key]}`, frame) || anyTriggered;
                    anyTriggered = emitFrameEvent(`${DEF_CALLBACK_PREFIX}${l0},${key}`, frame) || anyTriggered;
                }
                anyTriggered = emitFrameEvent(`${DEF_CALLBACK_PREFIX}${l0},,${l2}`, frame) || anyTriggered;
                anyTriggered = emitFrameEvent(`${DEF_CALLBACK_PREFIX}${l0}`, frame) || anyTriggered;
                if (!anyTriggered && logger.level === 'debug') {
                    logger.debug({ unhandled: true, msgId, fromMe: false, frame }, 'communication recv');
                }
            }
          });
        }
        catch (err) {
            // the encrypted stream can't be read past this point
            logger.error({ err }, 'error in decoding frame');
            void onConnectionEnd(err, 'transport');
        }
    };
    const runHandlers = async (handlers, error) => {
        for (const handler of handlers) {
            try {
                await handler(error);
            }
            catch (err) {
                logger.error({ err }, 'error in socket end handler');
            }
        }
    };
    const settleConnect = (error) => {
        const pending = pendingConnect;
        pendingConnect = undefined;
        if (!pending)
            return;
        if (error)
            pending.reject(error);
        else
            pending.resolve();
    };
    /** Starts a new connection: fresh noise keys, a new WebSocket, `connecting` emitted on the next tick. */
    const startConnection = () => {
        if (!closed && status !== 'idle') {
            return;
        }
        if (status !== 'idle') {
            // every connection after the first needs its own handshake keys
            ;
            ({ keyPair: ephemeralKeyPair, handler: noise } = makeConnectionNoise());
        }
        closed = false;
        status = 'connecting';
        lastDateRecv = undefined;
        ws.connect();
        process.nextTick(() => {
            if (closed)
                return;
            if (creds.me?.id) {
                // start buffering important events
                // if we're logged in
                ev.buffer();
                didStartBuffer = true;
            }
            ev.emit('connection.update', { connection: 'connecting', receivedPendingNotifications: false, qr: undefined });
        });
    };
    /**
     * Closes the current connection but keeps the socket: listeners, caches and
     * the event emitter stay, and `connect()` can start a new connection.
     * Returns false if no connection was open.
     */
    const closeConnection = async (error, initiatedBy) => {
        if (closed) {
            logger.trace({ trace: error?.stack }, 'connection already closed');
            return false;
        }
        closed = true;
        status = 'closing';
        logger.info({ trace: error?.stack, initiatedBy }, error ? 'connection errored' : 'connection closed');
        let finishClosing;
        closingPromise = new Promise(resolve => (finishClosing = resolve));
        try {
            keepAliveGeneration += 1;
            clearInterval(keepAliveReq);
            clearTimeout(qrTimer);
            try {
                await ws.close();
            }
            catch { }
            await runHandlers(connectionEndHandlers, error);
            if (didStartBuffer && ev.isBuffering()) {
                // the offline batch never finished; release what was buffered
                ev.flush();
            }
            didStartBuffer = false;
            status = 'closed';
            ev.emit('connection.update', {
                connection: 'close',
                lastDisconnect: {
                    error,
                    date: new Date(),
                    initiatedBy
                }
            });
        }
        finally {
            closingPromise = undefined;
            finishClosing();
        }
        return true;
    };
    /** Decides whether to reconnect after a connection ended by itself, and schedules it. */
    const afterConnectionEnded = (error, initiatedBy) => {
        if (!closed || destroying) {
            // connect() already started a new connection, or the socket is being destroyed
            return;
        }
        const statusCode = error?.output?.statusCode;
        let delay = false;
        if (!stopReconnecting && reconnectPolicy) {
            try {
                delay = reconnectPolicy({
                    error,
                    statusCode,
                    initiatedBy,
                    attempt: reconnectAttempt + 1,
                    isLoggedIn: !!authState.creds.me?.id
                });
            }
            catch (err) {
                logger.error({ err }, 'reconnect policy threw; not reconnecting');
            }
        }
        if (delay === false || status === 'destroyed') {
            reconnectAttempt = 0;
            settleConnect(error ?? new HttpError('Connection Closed', { statusCode: DisconnectReason.connectionClosed }));
            return;
        }
        reconnectAttempt += 1;
        status = 'reconnecting';
        logger.info({ attempt: reconnectAttempt, delayMs: delay, statusCode }, 'reconnecting');
        reconnectTimer = setTimeout(() => {
            reconnectTimer = undefined;
            if (status === 'reconnecting' && !stopReconnecting) {
                startConnection();
            }
        }, delay);
    };
    /**
     * Called whenever the server, the network or a local failure ends the connection.
     * With `autoConnect` (the default) this destroys the socket, as in every release so far.
     */
    const onConnectionEnd = async (error, initiatedBy) => {
        if (dbg.enabled) {
            const statusCode = error?.output?.statusCode ?? error?.statusCode;
            dbg('connection.end', {
                initiatedBy,
                message: error?.message,
                statusCode,
                data: error?.data,
                hint: hintForStatus(statusCode, error?.message)
            });
        }
        if (autoConnect) {
            return end(error);
        }
        if (await closeConnection(error, initiatedBy)) {
            afterConnectionEnded(error, initiatedBy);
        }
    };
    const cancelReconnect = () => {
        stopReconnecting = true;
        if (reconnectTimer) {
            clearTimeout(reconnectTimer);
            reconnectTimer = undefined;
        }
        if (status === 'reconnecting') {
            status = 'closed';
        }
    };
    /**
     * Connects to WhatsApp. Resolves once the connection is open (logged in), and
     * rejects with the error that closed it if it closes first and no reconnect follows.
     * Calling it while connecting or open returns the same promise or resolves at once.
     */
    const connect = async () => {
        if (destroying) {
            throw new HttpError('The socket was destroyed', { statusCode: DisconnectReason.connectionClosed });
        }
        stopReconnecting = false;
        if (status === 'open') {
            return;
        }
        if (!pendingConnect) {
            let resolve;
            let reject;
            const promise = new Promise((res, rej) => {
                resolve = res;
                reject = rej;
            });
            pendingConnect = { promise, resolve, reject };
        }
        const { promise } = pendingConnect;
        if (status === 'connecting') {
            return promise;
        }
        if (closingPromise) {
            await closingPromise;
        }
        if (reconnectTimer) {
            clearTimeout(reconnectTimer);
            reconnectTimer = undefined;
        }
        reconnectAttempt = 0;
        startConnection();
        return promise;
    };
    /**
     * Closes the connection and keeps the socket for a later `connect()`.
     * No reconnect happens until `connect()` is called again.
     */
    const disconnect = async (error) => {
        cancelReconnect();
        if (destroying) {
            return;
        }
        const reason = error ?? new HttpError('Disconnected', { statusCode: DisconnectReason.connectionClosed });
        if (!(await closeConnection(reason, 'local'))) {
            if (closingPromise)
                await closingPromise;
        }
        settleConnect(reason);
    };
    /** Releases the socket for good: closes the connection, caches and listeners. It cannot connect again. */
    const destroy = async (error) => {
        if (destroying) {
            return;
        }
        destroying = true;
        cancelReconnect();
        const reason = error ?? new HttpError('Socket destroyed', { statusCode: DisconnectReason.connectionClosed });
        if (!(await closeConnection(reason, 'local')) && closingPromise) {
            await closingPromise;
        }
        status = 'destroyed';
        settleConnect(reason);
        signalRepository.close?.();
        await runHandlers(socketEndHandlers, reason);
        ev.removeAllListeners('connection.update');
        ev.destroy();
    };
    /**
     * Ends the connection and destroys the socket, exactly as in earlier releases.
     * Prefer `disconnect()` to keep the socket, or `destroy()` to release it.
     */
    const end = async (error) => {
        if (destroying) {
            logger.trace({ trace: error?.stack }, 'connection already closed');
            return;
        }
        destroying = true;
        if (closingPromise) {
            // a disconnect() is finishing; let it emit its close first
            await closingPromise;
        }
        const hadConnection = !closed;
        closed = true;
        cancelReconnect();
        status = 'closing';
        logger.info({ trace: error?.stack }, error ? 'connection errored' : 'connection closed');
        keepAliveGeneration += 1;
        clearInterval(keepAliveReq);
        clearTimeout(qrTimer);
        ws.removeAllListeners('close');
        ws.removeAllListeners('open');
        ws.removeAllListeners('message');
        signalRepository.close?.();
        if (!ws.isClosed && !ws.isClosing) {
            try {
                await ws.close();
            }
            catch { }
        }
        if (hadConnection) {
            await runHandlers(connectionEndHandlers, error);
        }
        await runHandlers(socketEndHandlers, error);
        status = 'destroyed';
        settleConnect(error ?? new HttpError('Connection Closed', { statusCode: DisconnectReason.connectionClosed }));
        if (hadConnection) {
            ev.emit('connection.update', {
                connection: 'close',
                lastDisconnect: {
                    error,
                    date: new Date()
                }
            });
        }
        ev.removeAllListeners('connection.update');
        ev.destroy();
    };
    const waitForSocketOpen = async () => {
        if (ws.isOpen) {
            return;
        }
        if (ws.isClosed || ws.isClosing) {
            throw new HttpError('Connection Closed', { statusCode: DisconnectReason.connectionClosed });
        }
        let onOpen;
        let onClose;
        await new Promise((resolve, reject) => {
            onOpen = () => resolve(undefined);
            onClose = mapWebSocketError(reject);
            ws.on('open', onOpen);
            ws.on('close', onClose);
            ws.on('error', onClose);
        }).finally(() => {
            ws.off('open', onOpen);
            ws.off('close', onClose);
            ws.off('error', onClose);
        });
    };
    const startKeepAliveRequest = () => {
        clearInterval(keepAliveReq);
        const generation = ++keepAliveGeneration;
        keepAliveReq = setInterval(() => {
            if (!lastDateRecv) {
                lastDateRecv = new Date();
            }
            const diff = Date.now() - lastDateRecv.getTime();
            /*
                check if it's been a suspicious amount of time since the server responded with our last seen
                it could be that the network is down
            */
            if (diff > keepAliveIntervalMs + 5000) {
                void onConnectionEnd(new HttpError('Connection was lost', { statusCode: DisconnectReason.connectionLost }), 'transport');
            }
            else if (ws.isOpen) {
                // if its all good, send a keep alive request
                const id = generateMessageTag();
                const ping = {
                    tag: 'iq',
                    attrs: { id, to: S_WHATSAPP_NET, type: 'get', xmlns: 'w:p' },
                    content: [{ tag: 'ping', attrs: {} }]
                };
                // Any reply shows the connection works, even an error one, so this doesn't use query()
                Promise.all([waitForMessage(id, keepAliveIntervalMs + 5000), sendNode(ping)]).catch(err => {
                    logger.error({ trace: err.stack }, 'error in sending keep alive');
                    if (generation === keepAliveGeneration && !closed) {
                        void onConnectionEnd(new HttpError('Connection was lost', { statusCode: DisconnectReason.connectionLost }), 'transport');
                    }
                });
            }
            else {
                logger.warn('keep alive called when WS not open');
            }
        }, keepAliveIntervalMs);
    };
    /** i have no idea why this exists. pls enlighten me */
    const sendPassiveIq = (tag) => query({
        tag: 'iq',
        attrs: {
            to: S_WHATSAPP_NET,
            xmlns: 'passive',
            type: 'set'
        },
        content: [{ tag, attrs: {} }]
    });
    /** logout & invalidate connection */
    const logout = async (msg) => {
        const jid = authState.creds.me?.id;
        if (jid) {
            await sendNode({
                tag: 'iq',
                attrs: {
                    to: S_WHATSAPP_NET,
                    type: 'set',
                    id: generateMessageTag(),
                    xmlns: 'md'
                },
                content: [
                    {
                        tag: 'remove-companion-device',
                        attrs: {
                            jid,
                            reason: 'user_initiated'
                        }
                    }
                ]
            });
        }
        void onConnectionEnd(new HttpError(msg || 'Intentional Logout', { statusCode: DisconnectReason.loggedOut }), 'local');
    };
    let pendingPairing;
    const clearPendingPairing = () => {
        if (pendingPairing?.timer) {
            clearTimeout(pendingPairing.timer);
        }
        pendingPairing = undefined;
    };

    const cancelPairingCode = () => {
        const wasPending = Boolean(pendingPairing);
        clearPendingPairing();
        return wasPending;
    };
    connectionEndHandlers.push(clearPendingPairing);
    socketEndHandlers.push(clearPendingPairing);
    const requestPairingCode = async (phoneNumber, customPairingCode) => {
        if (pendingPairing) {
            const secondsLeft = Math.max(0, Math.ceil((pendingPairing.expiresAt - Date.now()) / 1000));
            throw new HttpError('a pairing code is already pending; finish it, wait for it to expire, or call cancelPairingCode()', {
                statusCode: 409,
                data: { phoneNumber: pendingPairing.phoneNumber, secondsLeft }
            });
        }
        const normalizedNumber = String(phoneNumber ?? '').replace(/\D/g, '');
        if (normalizedNumber.startsWith('0') || normalizedNumber.length < 6 || normalizedNumber.length > 15) {
            throw new HttpError('phoneNumber must be in international format: country code followed by the national number, digits only', {
                statusCode: 400,
                data: { phoneNumber }
            });
        }
        const pairingCode = customPairingCode ?? bytesToCrockford(randomBytes(5));
        if (customPairingCode && customPairingCode?.length !== 8) {
            throw new Error('Custom pairing code must be exactly 8 chars');
        }
        const guardMs = pairingCodeTimeoutMs + PAIRING_RESPONSE_GRACE_MS;
        const timer = setTimeout(() => {
            logger.info({ phoneNumber: normalizedNumber }, 'pairing code expired without being used');
            pendingPairing = undefined;
        }, guardMs);
        timer.unref?.();
        pendingPairing = { phoneNumber: normalizedNumber, expiresAt: Date.now() + pairingCodeTimeoutMs, timer };
        authState.creds.pairingCode = pairingCode;
        authState.creds.me = {
            id: jidEncode(normalizedNumber, 's.whatsapp.net'),
            name: '~'
        };
        ev.emit('creds.update', authState.creds);
        const pairingPlatform = getPairingCodePlatform(browser);
        let response;
        try {
            response = await query({
                tag: 'iq',
                attrs: {
                    to: S_WHATSAPP_NET,
                    type: 'set',
                    id: generateMessageTag(),
                    xmlns: 'md'
                },
                content: [
                    {
                        tag: 'link_code_companion_reg',
                        attrs: {
                            jid: authState.creds.me.id,
                            stage: 'companion_hello',
                            should_show_push_notification: 'true'
                        },
                        content: [
                            {
                                tag: 'link_code_pairing_wrapped_companion_ephemeral_pub',
                                attrs: {},
                                content: await generatePairingKey()
                            },
                            {
                                tag: 'companion_server_auth_key_pub',
                                attrs: {},
                                content: authState.creds.noiseKey.public
                            },
                            {
                                tag: 'companion_platform_id',
                                attrs: {},
                                content: pairingPlatform.id
                            },
                            {
                                tag: 'companion_platform_display',
                                attrs: {},
                                content: pairingPlatform.display
                            },
                            {
                                tag: 'link_code_pairing_nonce',
                                attrs: {},
                                content: new Uint8Array(1)
                            }
                        ]
                    }
                ]
            });
        }
        catch (error) {
            dbg('pairing.code.error', { message: error?.message, statusCode: error?.output?.statusCode ?? error?.statusCode, data: error?.data, platform: pairingPlatform });
            clearPendingPairing();
            throw error;
        }

        if (!response) {
            clearPendingPairing();
            dbg('pairing.code.no_answer', { platform: pairingPlatform });
            throw new HttpError('the server never answered the pairing request', {
                statusCode: DisconnectReason.timedOut,
                data: { phoneNumber: normalizedNumber }
            });
        }
        const registration = getBinaryNodeChild(response, 'link_code_companion_reg');
        const pairingRef = registration && getBinaryNodeChild(registration, 'link_code_pairing_ref');
        if (!pairingRef?.content) {
            clearPendingPairing();
            dbg('pairing.code.not_registered', { response: describeNode(response), platform: pairingPlatform });
            throw new HttpError('the server accepted the pairing request without registering it', {
                statusCode: 500,
                data: { response: binaryNodeToString(response) }
            });
        }
        logger.info({
            phoneNumber: normalizedNumber,
            refLength: pairingRef.content.length,
            stage: registration.attrs?.stage
        }, 'pairing code registered with the server');
        dbg('pairing.code.registered', { stage: registration.attrs?.stage, refBytes: pairingRef.content.length, platform: pairingPlatform });
        return authState.creds.pairingCode;
    };
    async function generatePairingKey() {
        const salt = randomBytes(32);
        const randomIv = randomBytes(16);
        const key = await derivePairingCodeKey(authState.creds.pairingCode, salt);
        const ciphered = aesEncryptCTR(authState.creds.pairingEphemeralKeyPair.public, key, randomIv);
        return Buffer.concat([salt, randomIv, ciphered]);
    }
    const sendWAMBuffer = (wamBuffer) => {
        return query({
            tag: 'iq',
            attrs: {
                to: S_WHATSAPP_NET,
                id: generateMessageTag(),
                xmlns: 'w:stats'
            },
            content: [
                {
                    tag: 'add',
                    attrs: { t: Math.round(Date.now() / 1000) + '' },
                    content: wamBuffer
                }
            ]
        });
    };
    ws.on('message', onMessageReceived);
    if (dbg.enabled) {
        ws.on('open', () => {
            dbg.resetFrames();
            dbg('ws.open', { url: url.origin + url.pathname, hasEdgeRouting: url.searchParams.has('ED') });
        });
        ws.on('frame', frame => {
            if (!(frame instanceof Uint8Array)) {
                dbg.frame(frame);
            }
        });
        ws.on('error', err => dbg('ws.error', { message: err?.message, code: err?.code }));
        ws.on('close', (code, reason) => dbg('ws.close', { code, reason: reason ? String(reason) : '' }));
        ws.on('CB:failure', node => dbg('server.failure', {
            attrs: node.attrs,
            children: Array.isArray(node.content) ? node.content.map(child => describeNode(child)) : undefined,
            hint: hintForStatus(+(node.attrs.reason || 500))
        }));
        ws.on('CB:stream:error', node => dbg('server.stream_error', { node: describeNode(node), parsed: getErrorCodeFromStreamError(node) }));
        ws.on('CB:iq,type:set,pair-device', node => dbg('pair-device', {
            refs: getBinaryNodeChildren(getBinaryNodeChild(node, 'pair-device'), 'ref').length,
            note: 'the server wants a QR scan / code; with the Android identity this is the first answer you should get'
        }));
        ws.on('CB:iq,,pair-success', node => dbg('pair-success', describeNode(node)));
        ws.on('CB:success', node => dbg('login.success', { attrs: node.attrs }));
        ev.on('connection.update', update => dbg('connection.update', {
            connection: update.connection,
            isNewLogin: update.isNewLogin,
            hasQR: !!update.qr,
            receivedPendingNotifications: update.receivedPendingNotifications,
            lastDisconnect: update.lastDisconnect
                ? {
                    message: update.lastDisconnect.error?.message,
                    statusCode: update.lastDisconnect.error?.output?.statusCode ?? update.lastDisconnect.error?.statusCode,
                    hint: hintForStatus(update.lastDisconnect.error?.output?.statusCode ?? update.lastDisconnect.error?.statusCode, update.lastDisconnect.error?.message)
                }
                : undefined
        }));
    }
    ws.on('open', async () => {
        try {
            await validateConnection();
        }
        catch (err) {
            logger.error({ err }, 'error in validating connection');
            void onConnectionEnd(err, 'transport');
        }
    });
    ws.on('error', mapWebSocketError(err => void onConnectionEnd(err, 'transport')));
    ws.on('close', (code, reason) => {
        // Surface the WebSocket close frame in the error itself:
        // a 1000/1001 close is the server recycling the connection,
        // 1006 is the TCP path dying without a frame,
        // 1011/1012/1013 are server-side faults.
        const reasonText = reason ? String(reason).trim() : '';
        const detail = typeof code === 'number'
            ? ` (ws close ${code}${reasonText ? `: ${reasonText}` : ''})`
            : '';
        void onConnectionEnd(new HttpError(`Connection Terminated${detail}`, { statusCode: DisconnectReason.connectionClosed }), 'transport');
    });
    // the server terminated the connection
    ws.on('CB:xmlstreamend', () => void onConnectionEnd(new HttpError('Connection Terminated by Server', { statusCode: DisconnectReason.connectionClosed }), 'server'));
    // QR gen
    ws.on('CB:iq,type:set,pair-device', async (stanza) => {
        const iq = {
            tag: 'iq',
            attrs: {
                to: S_WHATSAPP_NET,
                type: 'result',
                id: stanza.attrs.id
            }
        };
        await sendNode(iq);
        const pairDeviceNode = getBinaryNodeChild(stanza, 'pair-device');
        const refNodes = getBinaryNodeChildren(pairDeviceNode, 'ref');
        const noiseKeyB64 = Buffer.from(creds.noiseKey.public).toString('base64');
        const identityKeyB64 = Buffer.from(creds.signedIdentityKey.public).toString('base64');
        const advB64 = creds.advSecretKey;
        let qrMs = qrTimeout || 60000; // time to let a QR live
        const genPairQR = () => {
            if (!ws.isOpen) {
                return;
            }
            const refNode = refNodes.shift();
            if (!refNode) {
                void onConnectionEnd(new HttpError('QR refs attempts ended', { statusCode: DisconnectReason.timedOut }), 'local');
                return;
            }
            const ref = refNode.content.toString('utf-8');
            const qr = buildPairingQRData(ref, noiseKeyB64, identityKeyB64, advB64, browser);
            dbg('qr.generated', { length: qr.length, refsLeft: refNodes.length, printQRInTerminal: !!printQRInTerminal });
            if (printQRInTerminal) {
                // The terminal QR must never keep the plain `qr` event from the listeners: if encoding fails or hangs,
                // the raw QR string is printed and emitted instead (a silent failure here left the login with no QR at all).
                const encoding = Promise.resolve().then(() => encodeQR(qr));
                const timeout = new Promise((_, reject) => {
                    const timer = setTimeout(() => reject(new Error('encodeQR did not answer in 5s')), 5000);
                    timer.unref?.();
                });
                Promise.race([encoding, timeout]).then(async (encodedQr) => {
                    // starforge 0.3.3 returns methods (getAscii), older builds returned an `ascii` string
                    const ascii = encodedQr?.ascii || await encodedQr?.getAscii?.();
                    if (!ascii) {
                        throw new Error('encodeQR returned no ascii QR');
                    }
                    dbg('qr.encoded', { ascii: true });
                    console.log(ascii);
                    ev.emit('connection.update', { ...encodedQr, ascii, qr });
                }).catch(err => {
                    logger.error({ err }, 'could not render the QR in the terminal');
                    dbg('qr.encode.error', { message: err?.message });
                    console.log('QR (tidak bisa digambar di terminal, buat QR dari teks ini):\n' + qr);
                    ev.emit('connection.update', { qr });
                });
            }
            else {
                ev.emit('connection.update', { qr });
            }
            qrTimer = setTimeout(genPairQR, qrMs);
            qrMs = qrTimeout || 20000; // shorter subsequent qrs
        };
        genPairQR();
    });
    // device paired for the first time
    // if device pairs successfully, the server asks to restart the connection
    ws.on('CB:iq,,pair-success', async (stanza) => {
        logger.debug('pair success recv');
        try {
            updateServerTimeOffset(stanza);
            const { reply, creds: updatedCreds } = configureSuccessfulPairing(stanza, creds);
            logger.info({ me: updatedCreds.me, platform: updatedCreds.platform }, 'pairing configured successfully, expect to restart the connection...');
            ev.emit('creds.update', updatedCreds);
            ev.emit('connection.update', { isNewLogin: true, qr: undefined });
            await sendNode(reply);
            void sendUnifiedSession();
        }
        catch (error) {
            logger.info({ trace: error.stack }, 'error in pairing');
            void onConnectionEnd(error, 'local');
        }
    });
    // login complete
    ws.on('CB:success', async (node) => {
        try {
            updateServerTimeOffset(node);
            await uploadPreKeysToServerIfRequired();
            await sendPassiveIq('active');
            // After successful login, validate our key-bundle against server
            try {
                await digestKeyBundle();
            }
            catch (e) {
                logger.warn({ e }, 'failed to run digest after login');
            }
        }
        catch (err) {
            logger.warn({ err }, 'failed to send initial passive iq');
        }
        logger.info('opened connection to WA');
        clearTimeout(qrTimer); // will never happen in all likelyhood -- but just in case WA sends success on first try
        if (!autoConnect && closed) {
            // this connection ended while the login steps above were running
            return;
        }
        ev.emit('creds.update', { me: { ...authState.creds.me, lid: node.attrs.lid } });
        status = 'open';
        reconnectAttempt = 0;
        ev.emit('connection.update', { connection: 'open' });
        settleConnect();
        void sendUnifiedSession();
        if (node.attrs.lid && authState.creds.me?.id) {
            const myLID = node.attrs.lid;
            process.nextTick(async () => {
                try {
                    const myPN = authState.creds.me.id;
                    // Store our own LID-PN mapping
                    await signalRepository.lidMapping.storeLIDPNMappings([{ lid: myLID, pn: myPN }]);
                    // Create device list for our own user (needed for bulk migration)
                    const { user, device } = jidDecode(myPN);
                    await authState.keys.set({
                        'device-list': {
                            [user]: [device?.toString() || '0']
                        }
                    });
                    // migrate our own session
                    await signalRepository.migrateSession(myPN, myLID);
                    logger.info({ myPN, myLID }, 'Own LID session created successfully');
                }
                catch (error) {
                    logger.error({ error, lid: myLID }, 'Failed to create own LID session');
                }
            });
        }
    });
    ws.on('CB:stream:error', (node) => {
        const [reasonNode] = getAllBinaryNodeChildren(node);
        logger.error({ reasonNode, fullErrorNode: node }, 'stream errored out');
        const { reason, statusCode } = getErrorCodeFromStreamError(node);
        void onConnectionEnd(new HttpError(`Stream Errored (${reason})`, { statusCode, data: reasonNode || node }), 'server');
    });
    // stream fail, possible logout
    ws.on('CB:failure', (node) => {
        const reason = +(node.attrs.reason || 500);
        void onConnectionEnd(new HttpError('Connection Failure', { statusCode: reason, data: node.attrs }), 'server');
    });
    ws.on('CB:ib,,downgrade_webclient', () => {
        void onConnectionEnd(new HttpError('Multi-device beta not joined', { statusCode: DisconnectReason.multideviceMismatch }), 'server');
    });
    ws.on('CB:ib,,offline_preview', async (node) => {
        logger.info('offline preview received', JSON.stringify(node));
        await sendNode({
            tag: 'ib',
            attrs: {},
            content: [{ tag: 'offline_batch', attrs: { count: '100' } }]
        });
    });
    ws.on('CB:ib,,edge_routing', (node) => {
        const edgeRoutingNode = getBinaryNodeChild(node, 'edge_routing');
        const routingInfo = getBinaryNodeChild(edgeRoutingNode, 'routing_info');
        if (routingInfo?.content) {
            authState.creds.routingInfo = Buffer.from(routingInfo?.content);
            ev.emit('creds.update', authState.creds);
        }
    });
    let didStartBuffer = false;
    if (autoConnect) {
        startConnection();
    }
    // called when all offline notifs are handled
    ws.on('CB:ib,,offline', (node) => {
        const child = getBinaryNodeChild(node, 'offline');
        const offlineNotifs = +(child?.attrs.count || 0);
        logger.info(`handled ${offlineNotifs} offline messages/notifications`);
        if (didStartBuffer) {
            ev.flush();
            logger.trace('flushed events for initial buffer');
        }
        ev.emit('connection.update', { receivedPendingNotifications: true });
    });
    // update credentials when required
    ev.on('creds.update', update => {
        const name = update.me?.name;
        // if name has just been received
        // a partial update carries no `me`, which would otherwise send a nameless <presence/>.
        // an attribute-less presence node is read as "available" by the server, which marks the
        // account online and suppresses push notifications to the user's phone.
        if (typeof name === 'string' && name.length > 0 && creds.me?.name !== name) {
            logger.debug({ name }, 'updated pushName');
            sendNode({
                tag: 'presence',
                attrs: { name }
            }).catch(err => {
                logger.warn({ trace: err.stack }, 'error in sending presence update on name change');
            });
        }
        Object.assign(creds, update);
    });
    const updateServerTimeOffset = ({ attrs }) => {
        const tValue = attrs?.t;
        if (!tValue) {
            return;
        }
        const parsed = Number(tValue);
        if (Number.isNaN(parsed) || parsed <= 0) {
            return;
        }
        const localMs = Date.now();
        serverTimeOffsetMs = parsed * 1000 - localMs;
        logger.debug({ offset: serverTimeOffsetMs }, 'calculated server time offset');
    };
    const getUnifiedSessionId = () => {
        const offsetMs = 3 * TimeMs.Day;
        const now = Date.now() + serverTimeOffsetMs;
        const id = (now + offsetMs) % TimeMs.Week;
        return id.toString();
    };
    const sendUnifiedSession = async () => {
        if (!ws.isOpen) {
            return;
        }
        const node = {
            tag: 'ib',
            attrs: {},
            content: [
                {
                    tag: 'unified_session',
                    attrs: {
                        id: getUnifiedSessionId()
                    }
                }
            ]
        };
        try {
            await sendNode(node);
        }
        catch (error) {
            logger.debug({ error }, 'failed to send unified_session telemetry');
        }
    };
    /** Runs `handler` once, when the socket is destroyed (`end()`, `destroy()`, or any close with `autoConnect`). */
    const registerSocketEndHandler = (handler) => {
        socketEndHandlers.push(handler);
    };
    /** Runs `handler` every time a connection ends, before `connection: 'close'` is emitted. */
    const registerConnectionEndHandler = (handler) => {
        connectionEndHandlers.push(handler);
    };
    // free the per-socket AsyncLocalStorage created by addTransactionCapability -
    // end() runs every handler unconditionally and is reached from ws.on('close'),
    // so this also fires for abnormal closes (1006)
    registerSocketEndHandler(() => {
        keys.disposeTransactionStorage();
    });
    /**
     * Fetches your account's standing when it comes to restrictions.
     * @returns Returns the state of the restrictions.
     */
    const fetchAccountReachoutTimelock = async () => {
        const queryResult = await executeWMexQuery({}, QueryIds.REACHOUT_TIMELOCK, XWAPaths.xwa2_fetch_account_reachout_timelock, query, generateMessageTag);
        const result = {
            isActive: !!queryResult?.is_active,
            timeEnforcementEnds: queryResult?.time_enforcement_ends && queryResult?.time_enforcement_ends !== '0'
                ? new Date(parseInt(queryResult.time_enforcement_ends, 10) * 1000)
                : undefined,
            enforcementType: queryResult?.enforcement_type ?? ReachoutTimelockEnforcementType.DEFAULT
        };
        ev.emit('connection.update', { reachoutTimeLock: result });
        return result;
    };
    /**
     * Fetches your account's new chat limits.
     * @returns Returns the quota and the usage.
     */
    const fetchNewChatMessageCap = async () => {
        return executeWMexQuery({ input: { type: 'INDIVIDUAL_NEW_CHAT_MSG' } }, QueryIds.MESSAGE_CAPPING_INFO, XWAPaths.xwa2_message_capping_info, query, generateMessageTag);
    };
    return {
        type: 'md',
        ws,
        ev,
        authState: { creds, keys },
        signalRepository,
        get user() {
            return authState.creds.me;
        },
        generateMessageTag,
        query,
        waitForMessage,
        waitForSocketOpen,
        sendRawMessage,
        sendNode,
        logout,
        end,
        connect,
        disconnect,
        destroy,
        /** Where the socket is in its life. `sock.status` reads the same value. */
        getStatus: () => status,
        registerSocketEndHandler,
        registerConnectionEndHandler,
        onUnexpectedError,
        uploadPreKeys,
        uploadPreKeysToServerIfRequired,
        digestKeyBundle,
        rotateSignedPreKey,
        requestPairingCode,
        updateServerTimeOffset,
        sendUnifiedSession,
        wamBuffer: publicWAMBuffer,
        /** Waits for the connection to WA to reach a state */
        waitForConnectionUpdate: bindWaitForConnectionUpdate(ev),
        sendWAMBuffer,
        executeUSyncQuery,
        onWhatsApp,
        onWhatsAppUsername,
        getUsernames,
        getLIDForUsername,
        getUsernameForLID,
        cancelPairingCode,
        fetchAccountReachoutTimelock,
        fetchNewChatMessageCap
    };
};
/**
 * map the websocket error to the right type
 * so it can be retried by the caller
 * */
function mapWebSocketError(handler) {
    return (error) => {
        handler(new HttpError(`WebSocket Error (${error?.message})`, { statusCode: getCodeFromWSError(error), data: error }));
    };
}
