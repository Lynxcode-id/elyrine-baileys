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

// Faded blue palette (24-bit RGB): midnight -> royal -> azure -> sky -> ice
const STOPS = [
    [16, 32, 104],
    [34, 80, 186],
    [62, 136, 232],
    [116, 188, 250],
    [186, 222, 255]
];
const BASE = [6, 12, 38];

const FRAMES = 36;
const FRAME_MS = 42;
const FADE_FRAMES = 10;
const PHASE_STEP = 0.36;

const lerp = (a, b, t) => Math.round(a + (b - a) * t);
const mix = (a, b, t) => a.map((v, k) => lerp(v, b[k], t));

const colorAt = (t) => {
    const x = Math.min(Math.max(t, 0), 1) * (STOPS.length - 1);
    const i = Math.min(Math.floor(x), STOPS.length - 2);
    return mix(STOPS[i], STOPS[i + 1], x - i);
};

const GLYPHS = {
    E: ['█████', '█    ', '████ ', '█    ', '█████'],
    L: ['█    ', '█    ', '█    ', '█    ', '█████'],
    Y: ['█   █', ' █ █ ', '  █  ', '  █  ', '  █  '],
    R: ['████ ', '█   █', '████ ', '█  █ ', '█   █'],
    I: [' ███ ', '  █  ', '  █  ', '  █  ', ' ███ '],
    N: ['█   █', '██  █', '█ █ █', '█  ██', '█   █']
};

const WORD = 'ELYRINE';
const BIG_TITLE = Array.from({ length: 5 }, (_, r) => [...WORD].map((c) => GLYPHS[c][r]).join('  '));
const BIG_WIDTH = BIG_TITLE[0].length;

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
    const cols = Number(process.stdout.columns) || 60;
    return Math.min(Math.max(cols - 2, 38), 56);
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
    if (content >= BIG_WIDTH) {
        for (const line of BIG_TITLE) rows.push(center(line, 'title'));
    } else {
        rows.push(center('E L Y R I N E', 'title'));
    }
    rows.push(wrap([]));
    rows.push(center('B A I L E Y S   ·   O F F I C I A L', 'sub'));
    rows.push(edge('├', '─', '┤'));
    rows.push(wrap([]));
    INFO.forEach(([k, v]) => {
        const valueRoom = content - 4 - LABEL_WIDTH - 2;
        rows.push(wrap([
            ...cells('  › ', 'label'),
            ...cells(k.padEnd(LABEL_WIDTH), 'label'),
            ...cells('  ', 'gap'),
            ...cells(cut(v, valueRoom), 'value')
        ]));
    });
    rows.push(wrap([]));
    rows.push(edge('├', '─', '┤'));
    rows.push(center('Thank you for choosing Elyrine Baileys.', 'text'));
    rows.push(center('Your support keeps our development moving.', 'text'));
    rows.push(center('Powered by Elyra Labs  ·  © 2026', 'sub'));
    rows.push(edge('╰', '─', '╯'));
    return rows;
};

export function getBannerLines() {
    return buildModel().map((row) => row.map(([ch]) => ch).join(''));
}

const toneOf = (kind, w) => {
    switch (kind) {
        case 'border': return 0.2 + 0.8 * w;
        case 'title': return 0.35 + 0.65 * w;
        case 'sub': return 0.25 + 0.5 * w;
        case 'label': return 0.5 * w + 0.22;
        case 'value': return 0.5 + 0.5 * w;
        default: return 0.3 + 0.5 * w;
    }
};

export function renderFrame(phase = 0, fade = 1, model = buildModel()) {
    const reset = '\x1b[0m';
    return model.map((row, y) => {
        let out = '';
        let last = '';
        row.forEach(([ch, kind], x) => {
            if (ch === ' ') {
                out += ' ';
                return;
            }
            const w1 = 0.5 + 0.5 * Math.sin(x * 0.17 - y * 0.55 - phase);
            const w2 = 0.5 + 0.5 * Math.sin(x * 0.07 + y * 0.23 + phase * 0.6);
            const [r, g, b] = mix(BASE, colorAt(toneOf(kind, 0.62 * w1 + 0.38 * w2)), fade);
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

const sleep = (ms) => {
    try {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
    } catch {
        const end = Date.now() + ms;
        while (Date.now() < end) {}
    }
};

export function printBanner() {
    const mode = process.env.ELYRINE_BANNER;
    if (mode === '0') return;
    if (globalThis.__ElyrineBannerShown) return;
    globalThis.__ElyrineBannerShown = true;

    const model = buildModel();
    const fancy = (Boolean(process.stdout.isTTY) || process.env.FORCE_COLOR !== undefined) && process.env.NO_COLOR === undefined;
    if (!fancy) {
        console.log('\n' + getBannerLines().join('\n') + '\n');
        return;
    }

    const animate = Boolean(process.stdout.isTTY) && mode !== 'static' && !process.env.CI;
    if (!animate) {
        console.log('\n' + renderFrame(FRAMES * PHASE_STEP, 1, model) + '\n');
        return;
    }

    const height = model.length;
    const out = process.stdout;
    out.write('\n\x1b[?25l');
    try {
        for (let f = 0; f < FRAMES; f++) {
            const fade = Math.min(1, (f + 1) / FADE_FRAMES);
            if (f > 0) out.write(`\x1b[${height}A\r`);
            out.write(renderFrame(f * PHASE_STEP, fade, model) + '\n');
            if (f < FRAMES - 1) sleep(FRAME_MS);
        }
    } finally {
        out.write('\x1b[?25h\n');
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) printBanner();
