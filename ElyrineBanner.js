import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';

const pkg = (() => {
    try {
        const pkgPath = fileURLToPath(new URL('./package.json', import.meta.url));
        return JSON.parse(readFileSync(pkgPath, 'utf8'));
    } catch {
        return {};
    }
})();

const GITHUB = 'github.com/Lynxcode-id/elyrine-baileys';
const CONTACT = '6281362133135';
const WIDTH = 62;

const strip = (s) => s.replace(/\x1b\[[0-9;]*m/g, '');

// wide chars (CJK, emoji) take two terminal cells
const cw = (cp) =>
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe6f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f300 && cp <= 0x1faff)
        ? 2
        : 1;
const vw = (s) => {
    let w = 0;
    for (const ch of strip(s)) w += ch === '\u200d' || ch === '\ufe0f' ? 0 : cw(ch.codePointAt(0));
    return w;
};

// Elyra layout, white palette: white border, silver/grey text, cyan links
const buildLines = (fancy) => {
    const fg = (n) => (fancy ? `\x1b[38;5;${n}m` : '');
    const c = {
        reset: fancy ? '\x1b[0m' : '',
        bold: fancy ? '\x1b[1m' : '',
        dim: fancy ? '\x1b[2m' : '',
        italic: fancy ? '\x1b[3m' : '',
        white: fancy ? '\x1b[97m' : '',
        silver: fg(250),
        gray: fg(244),
        cyan: fg(117)
    };

    const center = (s) => {
        const v = vw(s);
        const left = Math.max(Math.floor((WIDTH - v) / 2), 0);
        return ' '.repeat(left) + s + ' '.repeat(Math.max(WIDTH - v - left, 0));
    };
    const left = (s, pad = 6) => ' '.repeat(pad) + s + ' '.repeat(Math.max(WIDTH - vw(s) - pad, 0));

    // white -> silver gradient for the title
    const gradient = (text, from = 255, to = 246) => {
        const chars = [...text];
        if (!fancy) return text;
        return (
            chars
                .map((ch, i) => `${fg(Math.round(from + ((to - from) * i) / Math.max(chars.length - 1, 1)))}${ch}`)
                .join('') + c.reset
        );
    };

    const b = c.white;
    const top = `${b}╭${'─'.repeat(WIDTH)}╮${c.reset}`;
    const bottom = `${b}╰${'─'.repeat(WIDTH)}╯${c.reset}`;
    const row = (s = '') => `${b}│${c.reset}${s}${b}│${c.reset}`;
    const blank = row(' '.repeat(WIDTH));
    const ornament = `${c.silver}✿${c.reset} ${c.gray}˖${c.reset} ${c.white}❀${c.reset} ${c.gray}˖${c.reset} ${c.silver}✿${c.reset}`;
    const divider = row(center(`${c.gray}${'╌'.repeat(10)}${c.reset} ${c.white}❀${c.reset} ${c.gray}${'╌'.repeat(10)}${c.reset}`));

    const version = pkg.version || '';
    const kanji = `${c.white}●${c.reset}  ${c.bold}${c.silver}桜${c.reset}  ${c.dim}·${c.reset}  ${c.bold}${c.silver}ようこそ${c.reset}  ${c.white}●${c.reset}`;
    const title = `${c.bold}${gradient(pkg.name || 'elyrine-baileys')}${version ? `  ${c.dim}${c.silver}v${version}${c.reset}` : ''}`;
    const tagline = `${c.silver}Baileys v7 fork custom-built for Elyrine${c.reset}`;
    const sub = `${c.dim}Interactive messages ${c.white}·${c.reset}${c.dim} native flow ${c.white}·${c.reset}${c.dim} link preview${c.reset}`;
    const quote = `${c.italic}${c.dim}「 小さな桜、大きな夢 」${c.reset}`;

    const info = [
        ['Node', `${c.dim}${process.versions.node}${c.reset}`],
        ['GitHub', `${c.cyan}${GITHUB}${c.reset}`],
        ['Dev', `${c.silver}Lynx Decode (Arman Maulana)${c.reset}`],
        ['Report', `${c.cyan}${CONTACT}${c.reset} ${c.dim}(developer / bug report)${c.reset}`]
    ];
    const labelWidth = Math.max(...info.map(([k]) => k.length));

    return [
        top,
        blank,
        row(center(ornament)),
        row(center(kanji)),
        blank,
        row(center(title)),
        row(center(tagline)),
        row(center(sub)),
        blank,
        divider,
        blank,
        ...info.map(([k, v]) => row(left(`${c.white}▸${c.reset} ${c.white}${k.padEnd(labelWidth)}${c.reset}  ${v}`))),
        blank,
        row(center(quote)),
        row(center(`${c.italic}${c.dim}Powered by Elyra Labs — ありがとう!${c.reset}`)),
        blank,
        row(center(ornament)),
        bottom
    ];
};

export function getBannerLines() {
    return buildLines(false);
}

export function renderFrame() {
    return buildLines(true).join('\n');
}

export function printBanner() {
    if (process.env.ELYRINE_BANNER === '0') return;
    if (globalThis.__ElyrineBannerShown) return;
    globalThis.__ElyrineBannerShown = true;

    const fancy = (Boolean(process.stdout.isTTY) || process.env.FORCE_COLOR !== undefined) && process.env.NO_COLOR === undefined;
    console.log('\n' + (fancy ? renderFrame() : getBannerLines().join('\n')) + '\n');
}
