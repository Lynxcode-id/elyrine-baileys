import { readFileSync } from 'fs';
import { fileURLToPath, pathToFileURL } from 'url';

const pkg = (() => {
    try {
        const pkgPath = fileURLToPath(new URL('./package.json', import.meta.url));
        return JSON.parse(readFileSync(pkgPath, 'utf8'));
    } catch {
        return {};
    }
})();

// Glowy gold palette (24-bit RGB): dark amber -> amber -> gold -> bright gold -> pale gold
const STOPS = [
    [120, 90, 10],
    [180, 136, 20],
    [230, 178, 40],
    [255, 210, 90],
    [255, 240, 170]
];
const BASE = [18, 14, 4];

const lerp = (a, b, t) => Math.round(a + (b - a) * t);
const mix = (a, b, t) => a.map((v, k) => lerp(v, b[k], t));

const colorAt = (t) => {
    const x = Math.min(Math.max(t, 0), 1) * (STOPS.length - 1);
    const i = Math.min(Math.floor(x), STOPS.length - 2);
    return mix(STOPS[i], STOPS[i + 1], x - i);
};

const INFO = [
    ['Developer', 'Lynx Decode'],
    ['Identity', 'Arman'],
    ['Main Lab', 'Elyra Labs'],
    ['Dedicated For', 'ELYRINE'],
    ['Original Fork', 'Itsliaaa/baileys'],
    ['Version', `v${pkg.version || '1.0.0'}`],
    ['Runtime', `Node ${process.versions.node}`]
];
const LABEL_WIDTH = Math.max(...INFO.map(([k]) => k.length));

const cut = (s, n) => (s.length > n ? s.slice(0, Math.max(n - 1, 0)) + '…' : s);
const cells = (s, kind) => [...s].map((ch) => [ch, kind]);

const boxWidth = () => {
    const cols = Number(process.stdout.columns) || 48;
    const need = LABEL_WIDTH + 2 + 22 + 6;
    return Math.min(Math.max(Math.min(cols - 2, need), 34), 44);
};

const buildModel = (W = boxWidth()) => {
    const inner = W - 2;
    const content = W - 4;
    const rows = [];

    const wrap = (arr) => {
        const pad = content - arr.length;
        const left = Math.max(pad, 0);
        return [['│', 'border'], [' ', 'gap'], ...arr, ...cells(' '.repeat(left), 'gap'), [' ', 'gap'], ['│', 'border']];
    };
    const center = (s, kind) => {
        const t = cut(s, content);
        const l = Math.floor((content - t.length) / 2);
        return wrap([...cells(' '.repeat(l), 'gap'), ...cells(t, kind)]);
    };
    const edge = (l, m, r) => cells(l + m.repeat(inner) + r, 'border');

    rows.push(edge('╭', '─', '╮'));
    rows.push(wrap([]));
    rows.push(center('E L Y R I N E', 'title'));
    rows.push(center('B A I L E Y S', 'sub'));
    rows.push(edge('├', '─', '┤'));
    INFO.forEach(([k, v]) => {
        const valueRoom = content - 4 - LABEL_WIDTH - 2;
        rows.push(wrap([
            ...cells('  › ', 'label'),
            ...cells(k.padEnd(LABEL_WIDTH), 'label'),
            ...cells('  ', 'gap'),
            ...cells(cut(v, valueRoom), 'value')
        ]));
    });
    rows.push(edge('├', '─', '┤'));
    rows.push(center('Powered by Elyra Labs', 'sub'));
    rows.push(edge('╰', '─', '╯'));
    return rows;
};

export function getBannerLines() {
    return buildModel().map((row) => row.map(([ch]) => ch).join(''));
}

const toneOf = (kind, w) => {
    switch (kind) {
        case 'border': return 0.2 + 0.6 * w;
        case 'title': return 0.6 + 0.4 * w;
        case 'sub': return 0.3 + 0.4 * w;
        case 'label': return 0.25 + 0.35 * w;
        case 'value': return 0.5 + 0.5 * w;
        default: return 0.3 + 0.4 * w;
    }
};

export function renderFrame(model = buildModel()) {
    const reset = '\x1b[0m';
    return model.map((row, y) => {
        let out = '';
        let last = '';
        row.forEach(([ch, kind], x) => {
            if (ch === ' ') {
                out += ' ';
                return;
            }
            const glow = 0.5 + 0.5 * Math.sin(x * 0.22 - y * 0.6);
            const [r, g, b] = mix(BASE, colorAt(toneOf(kind, glow)), 1);
            const style = kind === 'title' ? '\x1b[1m' : '';
            const code = `${style}\x1b[38;2;${r};${g};${b}m`;
            if (code !== last) {
                out += code;
                last = code;
            }
            out += ch;
        });
        return out + reset;
    }).join('\n');
}

export function printBanner() {
    if (process.env.ELYRINE_BANNER === '0') return;
    if (globalThis.__ElyrineBannerShown) return;
    globalThis.__ElyrineBannerShown = true;

    const model = buildModel();
    const fancy = (Boolean(process.stdout.isTTY) || process.env.FORCE_COLOR !== undefined) && process.env.NO_COLOR === undefined;
    if (!fancy) {
        console.log('\n' + getBannerLines().join('\n') + '\n');
        return;
    }
    console.log('\n' + renderFrame(model) + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) printBanner();