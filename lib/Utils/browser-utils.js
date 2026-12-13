import { platform, release } from 'node:os';
import { proto } from '../../WAProto/index.js';
const PLATFORM_MAP = {
    aix: 'AIX',
    darwin: 'Mac OS',
    win32: 'Windows',
    android: 'Android',
    freebsd: 'FreeBSD',
    openbsd: 'OpenBSD',
    sunos: 'Solaris',
    linux: undefined,
    haiku: undefined,
    cygwin: undefined,
    netbsd: undefined
};
const DEFAULT_BROWSER = 'Chrome';
const BROWSER_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,31}$/;
const BROWSER_VERSION_RE = /^[A-Za-z0-9][A-Za-z0-9 ._()+:-]{0,63}$/;
const DEFAULT_VERSIONS = {
    Ubuntu: '22.04.4',
    'Mac OS': '14.4.1',
    Baileys: '6.5.0',
    Windows: '10.0.22631',
    Android: '14.0.0'
};
const FALLBACK_TUPLE = ['Ubuntu', DEFAULT_BROWSER, DEFAULT_VERSIONS.Ubuntu];
const normalizeBrowser = browser => {
    const value = typeof browser === 'string' ? browser.trim() : '';
    return BROWSER_NAME_RE.test(value) ? value : undefined;
};
const normalizeVersion = version => {
    const value = typeof version === 'string' ? version.trim() : '';
    return BROWSER_VERSION_RE.test(value) ? value : undefined;
};
/**
 * [os, browser, version], or `undefined` when the browser name or an explicit version is invalid.
 * A missing or empty version takes the OS default.
 */
const makeBrowserTuple = (os, browser, version) => {
    const name = normalizeBrowser(browser);
    if (!name) {
        return undefined;
    }
    const hasVersion = version !== undefined && version !== null && version !== '';
    const explicitVersion = normalizeVersion(version);
    if (hasVersion && !explicitVersion) {
        return undefined;
    }
    const safeVersion = explicitVersion || DEFAULT_VERSIONS[os];
    if (!safeVersion) {
        return undefined;
    }
    return [os, name, safeVersion];
};
/** The tuple for the OS the process runs on. Falls back step by step, never throws. */
const appropriateBrowser = (browser = DEFAULT_BROWSER) => {
    const os = PLATFORM_MAP[platform()] || 'Ubuntu';
    return makeBrowserTuple(os, browser, release()) ||
        makeBrowserTuple(os, DEFAULT_BROWSER, DEFAULT_VERSIONS[os]) ||
        FALLBACK_TUPLE;
};
export const Browsers = {
    ubuntu: (browser, version) => makeBrowserTuple('Ubuntu', browser, version ?? DEFAULT_VERSIONS.Ubuntu) || appropriateBrowser(),
    macOS: (browser, version) => makeBrowserTuple('Mac OS', browser, version ?? DEFAULT_VERSIONS['Mac OS']) || appropriateBrowser(),
    baileys: (browser, version) => makeBrowserTuple('Baileys', browser, version ?? DEFAULT_VERSIONS.Baileys) || appropriateBrowser(),
    windows: (browser, version) => makeBrowserTuple('Windows', browser, version ?? DEFAULT_VERSIONS.Windows) || appropriateBrowser(),
    /** `['Android', browser, version]`, which takes the Android login path. */
    android: (browser, version) => makeBrowserTuple('Android', browser, version ?? DEFAULT_VERSIONS.Android) || appropriateBrowser(),
    /**
     * The browser identity that fits the OS the process runs on (`Mac OS`, `Windows`, `Android` on Termux,
     * `Ubuntu` otherwise), with the real OS release as version. Invalid values fall back to a safe tuple.
     */
    appropriate: browser => appropriateBrowser(browser)
};
/** True when the OS or the browser name of the tuple says Android (both `['Android', 'Chrome', v]` and the older `['Chrome', 'Android', '']`). */
export const isAndroidBrowser = browser => {
    if (!Array.isArray(browser)) {
        return false;
    }
    return [browser[0], browser[1]].some(value => typeof value === 'string' && value.toLowerCase().includes('android'));
};
/**
 * Coerces a browser tuple from the user's config into the shape WhatsApp expects.
 * Invalid input falls back to the tuple for the host OS instead of throwing while a socket starts.
 */
export const sanitizeBrowser = browser => {
    if (Array.isArray(browser) && browser.length >= 3) {
        const os = typeof browser[0] === 'string' && browser[0].trim() ? browser[0].trim() : undefined;
        const tuple = os && makeBrowserTuple(os, browser[1], browser[2]);
        if (tuple) {
            return tuple;
        }
    }
    if (isAndroidBrowser(browser)) {
        // older shape ['Chrome', 'Android', '']: keep the Android path, take the other entry as the browser name
        const name = [browser[0], browser[1]].find(value => typeof value === 'string' && !value.toLowerCase().includes('android'));
        return Browsers.android(name || DEFAULT_BROWSER);
    }
    return appropriateBrowser(DEFAULT_BROWSER);
};
export const getPlatformId = (browser) => {
    const platformType = proto.DeviceProps.PlatformType[String(browser).toUpperCase()];
    return platformType ? platformType.toString() : '1'; //chrome
};
