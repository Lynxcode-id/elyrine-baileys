import { getBinaryNodeChild } from '../WABinary/index.js';
import { USyncBotProfileProtocol } from './Protocols/UsyncBotProfileProtocol.js';
import { USyncLIDProtocol } from './Protocols/UsyncLIDProtocol.js';
import { USyncContactProtocol, USyncDeviceProtocol, USyncDisappearingModeProtocol, USyncStatusProtocol, USyncUsernameProtocol, USyncBusinessProtocol, USyncPictureProtocol, USyncSidelistProtocol, USyncFeatureProtocol } from './Protocols/index.js';
import { USyncUser } from './USyncUser.js';
/**
 * A question to WhatsApp about some users, such as which devices they have. Send it with
 * `sock.executeUSyncQuery()`.
 */
export class USyncQuery {
    constructor() {
        this.protocols = [];
        this.users = [];
        this.context = 'interactive';
        this.mode = 'query';
    }
    /**
     * Changes how to ask.
     *
     * @param mode - for example `'query'` or `'delta'`
     * @returns the same query
     */
    withMode(mode) {
        this.mode = mode;
        return this;
    }
    /**
     * Changes why you ask.
     *
     * @param context - for example `'interactive'`, `'background'` or `'message'`
     * @returns the same query
     */
    withContext(context) {
        this.context = context;
        return this;
    }
    /**
     * Adds someone to ask about.
     *
     * @param user - the user
     * @returns the same query
     */
    withUser(user) {
        this.users.push(user);
        return this;
    }
    /**
     * Reads WhatsApp's answer.
     *
     * @param result - the answer
     * @returns the data, or `undefined` if the answer isn't a result
     */
    parseUSyncQueryResult(result) {
        if (result?.attrs.type !== 'result') {
            return;
        }
        const protocolMap = Object.fromEntries(this.protocols.map(protocol => {
            return [protocol.name, protocol.parser];
        }));
        const queryResult = {
            list: [],
            sideList: []
        };
        const usyncNode = getBinaryNodeChild(result, 'usync');
        const resultNode = getBinaryNodeChild(usyncNode, 'result');
        for (const { name } of this.protocols) {
            const protocolNode = getBinaryNodeChild(resultNode, name);
            const error = getBinaryNodeChild(protocolNode, 'error');
            if (error) {
                const { code, text, backoff } = error.attrs;
                queryResult.errors ?? (queryResult.errors = {});
                queryResult.errors[name] = {
                    code: Number(code) || 0,
                    ...(text ? { text } : {}),
                    ...(Number(backoff) > 0 ? { backoff: Number(backoff) } : {})
                };
            }
            else if (Number(protocolNode?.attrs.refresh) > 0) {
                queryResult.refresh ?? (queryResult.refresh = {});
                queryResult.refresh[name] = Number(protocolNode.attrs.refresh);
            }
        }
        const listNode = usyncNode ? getBinaryNodeChild(usyncNode, 'list') : undefined;
        if (listNode?.content && Array.isArray(listNode.content)) {
            queryResult.list = listNode.content.reduce((acc, node) => {
                const id = node?.attrs.jid;
                const pn = node?.attrs.pn_jid;
                if (id) {
                    const data = Array.isArray(node?.content)
                        ? Object.fromEntries(node.content
                            .map(content => {
                            const protocol = content.tag;
                            const parser = protocolMap[protocol];
                            if (parser) {
                                return [protocol, parser(content)];
                            }
                            else {
                                return [protocol, null];
                            }
                        })
                            .filter(([, b]) => b !== null))
                        : {};
                    acc.push({ ...data, id, ...(pn ? { pn } : {}) });
                }
                return acc;
            }, []);
        }
        const sideListNode = usyncNode ? getBinaryNodeChild(usyncNode, 'side_list') : undefined;
        if (sideListNode?.content && Array.isArray(sideListNode.content)) {
            queryResult.sideList = sideListNode.content.reduce((acc, node) => {
                const id = node?.attrs.jid;
                if (id) {
                    const data = Array.isArray(node?.content)
                        ? Object.fromEntries(node.content
                            .map(content => {
                            const protocol = content.tag;
                            const parser = protocolMap[protocol];
                            if (parser) {
                                return [protocol, parser(content)];
                            }
                            else {
                                return [protocol, null];
                            }
                        })
                            .filter(([, b]) => b !== null))
                        : {};
                    acc.push({ ...data, id });
                }
                return acc;
            }, []);
        }
        return queryResult;
    }
    /**
     * Asks for each user's devices, as `devices` in the result.
     *
     * @returns the same query
     */
    withDeviceProtocol() {
        this.protocols.push(new USyncDeviceProtocol());
        return this;
    }
    /**
     * Asks whether each user is on WhatsApp, as `contact` in the result.
     *
     * @param addressingMode - `'lid'` to get LIDs
     * @returns the same query
     */
    withContactProtocol(addressingMode) {
        this.protocols.push(new USyncContactProtocol(addressingMode));
        return this;
    }
    /**
     * Asks for each user's About text, as `status` in the result.
     *
     * @returns the same query
     */
    withStatusProtocol() {
        this.protocols.push(new USyncStatusProtocol());
        return this;
    }
    /**
     * Asks for each user's default timer for new chats, as `disappearing_mode` in the result.
     *
     * @returns the same query
     */
    withDisappearingModeProtocol() {
        this.protocols.push(new USyncDisappearingModeProtocol());
        return this;
    }
    /**
     * Asks for the profile of each bot, as `bot` in the result.
     *
     * @returns the same query
     */
    withBotProfileProtocol() {
        this.protocols.push(new USyncBotProfileProtocol());
        return this;
    }
    /**
     * Asks for each user's LID, as `lid` in the result.
     *
     * @returns the same query
     */
    withLIDProtocol() {
        this.protocols.push(new USyncLIDProtocol());
        return this;
    }
    /**
     * Asks for each user's username, as `username` in the result.
     *
     * @returns the same query
     */
    withUsernameProtocol() {
        this.protocols.push(new USyncUsernameProtocol());
        return this;
    }
    withBusinessProtocol(profileVersion) {
        this.protocols.push(new USyncBusinessProtocol(profileVersion));
        return this;
    }
    withPictureProtocol(type) {
        this.protocols.push(new USyncPictureProtocol(type));
        return this;
    }
    withSidelistProtocol(useLidAddressing) {
        this.protocols.push(new USyncSidelistProtocol(useLidAddressing));
        return this;
    }
    withFeatureProtocol(features) {
        this.protocols.push(new USyncFeatureProtocol(features));
        return this;
    }
}
