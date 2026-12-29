import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, unlink, writeFile } from 'node:fs/promises';
import sharp from 'sharp';
import * as icons from 'simple-icons';
import subsetFont from 'subset-font';

const root = new URL('../', import.meta.url);
const config = JSON.parse(await readFile(new URL('config.json', import.meta.url)));
const cardsDir = new URL('cards/', import.meta.url);
const fontDir = new URL('node_modules/@fontsource/jetbrains-mono/', root);
const palettes = {
  light: {
    card: '#FBF3EC', border: '#EAD3CC', text: '#1E0B0C', muted: '#7A5E5A',
    levels: ['#F1E2DD', '#F7C6BF', '#F08A80', '#E1141A', '#9A0B10'],
    portrait: ['#801017', '#A71820', '#BB343A', '#D25357', '#E67D78', '#F2A69E', '#F8C7BA'],
    code: '#9A0B10',
    languages: ['#9A0B10', '#E1141A', '#C85864', '#F08A80', '#8D5D66', '#D79C94', '#AA7B77', '#E4BBB1']
  },
  dark: {
    card: '#140A0B', border: '#2E1A1C', text: '#FBF3EC', muted: '#A98F8B',
    levels: ['#24100F', '#5A0D12', '#9A1218', '#E1141A', '#FF5A5E'],
    portrait: ['#FF9A8D', '#FF746D', '#EE5554', '#CD3C42', '#AA2B33', '#7C222B', '#591B22'],
    code: '#FF7779',
    languages: ['#FF5A5E', '#C92F3C', '#F98D8D', '#A95869', '#FAABA3', '#803647', '#D3756F', '#B98E8A']
  }
};

const glyphs = Object.fromEntries(Object.entries({
  A:'01110/10001/10001/11111/10001/10001/10001', B:'11110/10001/10001/11110/10001/10001/11110',
  C:'01111/10000/10000/10000/10000/10000/01111', D:'11110/10001/10001/10001/10001/10001/11110',
  E:'11111/10000/10000/11110/10000/10000/11111', F:'11111/10000/10000/11110/10000/10000/10000',
  G:'01111/10000/10000/10111/10001/10001/01111', H:'10001/10001/10001/11111/10001/10001/10001',
  I:'11111/00100/00100/00100/00100/00100/11111', J:'00111/00010/00010/00010/10010/10010/01100',
  K:'10001/10010/10100/11000/10100/10010/10001', L:'10000/10000/10000/10000/10000/10000/11111',
  M:'10001/11011/10101/10101/10001/10001/10001', N:'10001/11001/10101/10011/10001/10001/10001',
  O:'01110/10001/10001/10001/10001/10001/01110', P:'11110/10001/10001/11110/10000/10000/10000',
  Q:'01110/10001/10001/10001/10101/10010/01101', R:'11110/10001/10001/11110/10100/10010/10001',
  S:'01111/10000/10000/01110/00001/00001/11110', T:'11111/00100/00100/00100/00100/00100/00100',
  U:'10001/10001/10001/10001/10001/10001/01110', V:'10001/10001/10001/10001/10001/01010/00100',
  W:'10001/10001/10001/10101/10101/11011/10001', X:'10001/10001/01010/00100/01010/10001/10001',
  Y:'10001/10001/01010/00100/00100/00100/00100', Z:'11111/00001/00010/00100/01000/10000/11111'
}).map(([letter, grid]) => [letter, grid.split('/')]));

const displayName = config.name.normalize('NFD').replace(/\p{M}/gu, '').replaceAll('Đ', 'D')
  .replaceAll('đ', 'd').toUpperCase();
if (!/^[A-Z]{1,8}$/.test(displayName)) throw new Error('Use a header name of 1–8 letters.');
if (config.stack.length > 16) throw new Error('Use at most 16 stack tools.');
const escape = (value) => String(value).replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[c]);
const number = (value) => new Intl.NumberFormat(config.locale).format(value);
const hash = (value) => createHash('sha256').update(value).digest('hex').slice(0, 7);
const seed = (n) => ((Math.imul(n + 17, 2654435761) >>> 16) % 100) / 100;
const sampleLabel = 'Sample data';

function pointInside(x, y, vertices) {
  if (!vertices?.length) return true;
  let inside = false;
  for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
    const [a, b] = [vertices[i], vertices[j]];
    if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) {
      inside = !inside;
    }
  }
  return inside;
}

const photo = await sharp(new URL(config.photo.path, root).pathname).rotate()
  .extract(config.photo.crop).resize(40, 40, { fit: 'fill' }).flatten().removeAlpha()
  .toColourspace('srgb').raw().toBuffer();
const portrait = Array.from({ length: 1600 }, (_, index) => {
  const x = index % 40;
  const y = Math.floor(index / 40);
  const [r, g, b] = photo.subarray(index * 3, index * 3 + 3);
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const shade = Math.round(Math.max(0, Math.min(1, (luma - 23) / 199)) * 6);
  return { x, y, shade, foreground: pointInside((x + 0.5) / 40, (y + 0.5) / 40, config.photo.silhouette) };
});

const fontCss = await readFile(new URL('400.css', fontDir), 'utf8');
const fonts = await Promise.all([...fontCss.matchAll(/url\(([^)]+)\)[^;]+;\s*unicode-range:\s*([^;]+);/g)]
  .map(async ([, path, ranges]) => ({
    bytes: await readFile(new URL(path, fontDir)),
    ranges: ranges.split(',').map((range) => {
      const [a, b = a] = range.trim().slice(2).split('-');
      return [parseInt(a, 16), parseInt(b, 16)];
    })
  })));
const fontCache = new Map();

async function embeddedFont(strings) {
  const characters = [...new Set(strings.join(''))].sort();
  const key = characters.join('');
  if (!fontCache.has(key)) {
    fontCache.set(key, Promise.all(fonts.map(async (font, index) => {
      const selected = characters.filter((char) => {
        const code = char.codePointAt(0);
        return fonts.findLastIndex(({ ranges }) => ranges.some(([lo, hi]) => lo <= code && code <= hi)) === index;
      });
      if (selected.length === 0) return '';
      const subset = await subsetFont(font.bytes, selected.join(''), { targetFormat: 'woff2' });
      const range = selected.map((char) => `U+${char.codePointAt(0).toString(16)}`).join(',');
      return `@font-face{font-family:JetBrains;src:url(data:font/woff2;base64,${subset.toString('base64')}) format('woff2');unicode-range:${range}}`;
    })).then((faces) => faces.join('\n')));
  }
  return fontCache.get(key);
}

const motion = `
text{font-family:JetBrains,monospace;font-weight:400}
.pop,.flip,.drop,.ink,.trace,.mark,.flash,.noise{transform-box:fill-box;transform-origin:center}
@media (prefers-reduced-motion:no-preference){
  .pop{animation:pop 12s var(--d,0s) infinite both}
  .flip{animation:flip 12s var(--d,0s) infinite both}
  .drop{animation:drop 12s var(--d,0s) infinite both}
  .ink{animation:ink 12s var(--d,0s) infinite both}
  .trace{animation:trace 12s var(--d,0s) infinite both}
  .mark{animation:ink 12s var(--d,0s) infinite both}
  .flash{animation:flash 12s var(--d,0s) infinite both}
  .noise{animation:noise 12s infinite both}
}
@keyframes pop{0%,98%,100%{opacity:0;transform:scale(.18)}3%,93%{opacity:1;transform:scale(1)}}
@keyframes flip{0%,98%,100%{opacity:0;transform:scaleX(.06)}4%,93%{opacity:1;transform:scaleX(1)}}
@keyframes drop{0%,98%,100%{opacity:0;transform:translateY(-24px)}3%,93%{opacity:1;transform:translateY(0)}}
@keyframes ink{0%,98%,100%{opacity:0}4%,93%{opacity:1}}
@keyframes trace{0%,98%,100%{stroke-dashoffset:1}12%,93%{stroke-dashoffset:0}}
@keyframes flash{0%,14%,24%,100%{opacity:0}18%{opacity:.56}}
@keyframes noise{0%,4%,100%{opacity:1}18%,92%{opacity:0}}
@media (prefers-reduced-motion:reduce){.motion-only{display:none}}
`;

const rect = (x, y, w, h, fill, attrs = '') =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" ${attrs}/>`;
const square = (x, y, size, fill, attrs = '', radius = 2) => rect(x, y, size, size, fill, `rx="${radius}" ${attrs}`);
const animated = (type, delay = 0) => `class="${type}" style="--d:${delay.toFixed(3)}s"`;
const group = (markup, type, delay) => `<g ${animated(type, delay)}>${markup}</g>`;
const safeColor = (color, fallback) => /^#[\da-f]{6}$/i.test(color ?? '') ? color : fallback;
const iconPaths = {
  linkedin: 'M5 9v10M5 5v.25M10 19V9m0 4c0-5 8-5 8 0v6',
  mail: 'M3 6h18v12H3zM3 7l9 6 9-6',
  default: 'M8 7l-5 5 5 5m8-10 5 5-5 5m-3-13-2 16'
};

function icon(slug, x, y, size, color) {
  const match = icons['si' + slug[0].toUpperCase() + slug.slice(1)];
  const source = match
    ? `<path d="${match.path}" fill="${color}"/>`
    : `<path d="${iconPaths[slug] ?? iconPaths.default}" fill="none" stroke="${color}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>`;
  return `<g transform="translate(${x} ${y}) scale(${size / 24})">${source}</g>`;
}

function wrap(value, limit) {
  const lines = [''];
  for (const word of value.split(/\s+/)) {
    const row = lines.length - 1;
    if (lines[row] && (lines[row] + ' ' + word).length > limit) lines.push(word);
    else lines[row] += (lines[row] ? ' ' : '') + word;
  }
  return lines;
}

function sampleData() {
  const length = 365;
  const end = Date.UTC(2026, 11, 29);
  const start = end - (length - 1) * 86_400_000;
  const weeks = [];
  for (let index = 0; index < length; index++) {
    const date = new Date(start + index * 86_400_000);
    const weekday = date.getUTCDay();
    if (weekday === 0 || index === 0) weeks.push({ contributionDays: [] });
    const contributionCount = index >= 268 && index <= 287 || index >= 360
      ? 1 + Math.floor(seed(index + 2000) * 9)
      : seed(index + 1000) > 0.61 ? Math.ceil(seed(index + 2000) * 11) : 0;
    const contributionLevel = ['NONE', 'FIRST_QUARTILE', 'SECOND_QUARTILE', 'THIRD_QUARTILE', 'FOURTH_QUARTILE'][
      Math.min(4, Math.ceil(contributionCount / 3))
    ];
    weeks.at(-1).contributionDays.push({ date: date.toISOString().slice(0, 10), weekday, contributionCount, contributionLevel });
  }
  const days = weeks.flatMap((week) => week.contributionDays);
  return {
    sample: true,
    period: { from: days[0].date, to: days.at(-1).date },
    stats: { commits: 428, prs: 54, issues: 12, stars: 27, repos: 8 },
    languages: [
      { name: 'TypeScript', bytes: 37 }, { name: 'JavaScript', bytes: 25 },
      { name: 'Python', bytes: 21 }, { name: 'CSS', bytes: 9 }, { name: 'HTML', bytes: 8 }
    ],
    calendar: { totalContributions: days.reduce((sum, day) => sum + day.contributionCount, 0), weeks }
  };
}

async function loadStats() {
  try {
    const data = JSON.parse(await readFile(new URL('data/github.json', import.meta.url)));
    if (data.username.toLowerCase() === config.username.toLowerCase()) return data;
    console.log('Cached GitHub data belongs to a different user. Rendering labeled sample data.');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  return sampleData();
}

const data = await loadStats();
const cards = [];
function card(id, w, h, alt, draw, url) {
  if (!/^[a-z0-9-]+$/.test(id) || cards.some((entry) => entry.id === id)) throw new Error(`Invalid or duplicate card ID: ${id}`);
  if (url && !['https:', 'http:', 'mailto:'].includes(new URL(url).protocol)) throw new Error(`Unsupported link: ${url}`);
  const entry = { id, w, h, alt, draw, url };
  cards.push(entry);
  return entry;
}

const header = card('header', 1280, 420, `${config.fullName} · ${config.role} · ${config.location}`, ({ p, text }) => {
  const pixels = portrait.map(({ x, y, shade, foreground }) =>
    square(40 + x * 9, 30 + y * 9, 7.4, foreground ? p.portrait[shade] : p.levels[0],
      foreground ? animated('pop', (x + y) * 0.015) : '', 1.45)).join('');
  const columns = 47;
  const left = 452;
  const top = 93;
  const step = 16;
  const glyphWidth = displayName.length * 6 - 1;
  const padding = Math.floor((columns - glyphWidth) / 2);
  const name = [];
  const noise = [];
  const background = [];
  for (let x = 0; x < columns; x++) {
    for (let y = 0; y < 9; y++) {
      const dx = x - padding;
      const char = displayName[Math.floor(dx / 6)];
      const on = char && glyphs[char][y - 1]?.[dx % 6] === '1';
      const px = left + x * step;
      const py = top + y * step;
      background.push(square(px, py, 13, p.levels[0]));
      const random = seed(x * 9 + y);
      if (random > 0.49) noise.push(square(px, py, 13, p.levels[1 + Math.floor(random * 3)]));
      if (on) {
        name.push(square(px, py, 13, p.levels[4], animated('pop', 0.53 + x * 0.034 + y * 0.014)));
        name.push(square(px, py, 13, p.card, `opacity="0" class="motion-only flash" style="--d:${(x * 0.031).toFixed(3)}s"`));
      }
    }
  }
  return pixels + text(left, 62, '@' + config.username, 22, 'code') +
    background.join('') + `<g class="motion-only noise" opacity="0">${noise.join('')}</g>` + name.join('') +
    group(wrap(config.role, 51).map((line, i) => text(left, 301 + i * 30, line, 24)).join(''), 'ink', 0.55) +
    group(text(left + 22, 374, config.location, 21, 'muted') + square(left, 359, 11, p.levels[3]), 'ink', 0.7);
});

const about = card('about', 1280, 115 + config.about.length * 68, 'Giới thiệu · Git log · ' + config.about.map((x) => x.message).join(' · '), ({ p, text, title }) => {
  const entries = [...config.about].sort((a, b) => b.date.localeCompare(a.date));
  const branch = entries.length > 1
    ? `<path d="M53 111 V${111 + (entries.length - 1) * 68}" pathLength="1" stroke="${p.levels[3]}" stroke-width="3" stroke-dasharray="1" class="trace"/>`
    : '';
  return title('git log --graph') + branch + entries.map(({ message, date }, i) => {
    const y = 112 + i * 68;
    const messageWidth = 70;
    const lines = wrap(message, messageWidth);
    return group(square(45, y - 8, 16, p.levels[i ? 2 : 4]) + text(80, y + 6, hash(message), 21, 'code') +
      (i === 0 ? text(192, y + 6, '(HEAD -> main)', 20, 'code') : '') +
      lines.slice(0, 2).map((line, row) => text(80, y + 31 + row * 21, line, 22)).join('') +
      text(1234, y + 6, date, 20, 'muted', 'end'), 'ink', i * 0.33);
  }).join('');
});

const stack = card('stack', 1280, 116 + 154 * Math.ceil(config.stack.length / 8), 'Công cụ · ' + config.stack.map((x) => x.name).join(', '), ({ p, text, title }) => (
  title('Công cụ') + config.stack.map(({ name, icon: slug }, i) => {
    const x = 41 + (i % 8) * 151;
    const y = 91 + Math.floor(i / 8) * 154;
    const lines = wrap(name, 12);
    return group(square(x, y, 140, p.levels[0], '', 7) +
      icon(slug, x + 49, y + 26, 42, p.code) +
      lines.map((line, row) => text(x + 70, y + 101 + row * 20, line, 18, 'text', 'middle')).join(''),
    'flip', i * 0.085);
  }).join('')
));

const stats = card('stats', 630, 460, 'Activity · ' + (data.sample ? sampleLabel + ' · ' : '') +
  Object.entries(data.stats).filter(([key]) => key !== 'followers').map(([key, value]) => `${key} ${number(value)}`).join(', '), ({ p, text, title, badge }) => {
  const metrics = [['Commits', 'commits'], ['PRs', 'prs'], ['Issues', 'issues'], ['Stars', 'stars'], ['Repos', 'repos']];
  const maximum = Math.max(1, ...metrics.map(([, key]) => data.stats[key]));
  const blocks = 10;
  const towers = metrics.map(([label, key], i) => {
    const value = data.stats[key];
    const height = value ? Math.max(1, Math.round(blocks * Math.log1p(value) / Math.log1p(maximum))) : 0;
    const x = 83 + i * 116;
    const top = 369 - height * 26;
    const bricks = Array.from({ length: blocks }, (_, j) => {
      const y = 343 - j * 26;
      const fill = p.levels[1 + Math.floor(3 * j / (blocks - 1))];
      return rect(x - 34, y, 68, 20, p.levels[0], 'rx="3"') +
        (j < height ? rect(x - 34, y, 68, 20, fill, `rx="3" ${animated('drop', i * 0.11 + j * 0.07)}`) : '');
    }).join('');
    return bricks + group(text(x, top - 13, number(value), 24, 'text', 'middle'), 'ink', 0.85 + i * 0.09) +
      text(x, 401, label, 20, 'muted', 'middle');
  }).join('');
  return title('Hoạt động') + badge() + towers +
    text(40, 437, 'Commit / PR / Issue · 365 ngày  |  Stars / Repos · tổng', 15, 'muted');
});

function languageShares(entries) {
  if (!entries.length) return [];
  const total = entries.reduce((sum, item) => sum + item.bytes, 0);
  if (!total) return [];
  const groups = [...entries].sort((a, b) => b.bytes - a.bytes || a.name.localeCompare(b.name));
  if (groups.length > 8) groups.splice(7, groups.length - 7, {
    name: 'Khác', bytes: groups.slice(7).reduce((sum, item) => sum + item.bytes, 0)
  });
  const shares = groups.map(({ name, bytes }, index) => {
    const share = 100 * bytes / total;
    return { name, share, percent: Math.floor(share), index };
  });
  const remaining = 100 - shares.reduce((sum, item) => sum + item.percent, 0);
  [...shares].sort((a, b) => (b.share - b.percent) - (a.share - a.percent) || a.index - b.index)
    .slice(0, remaining).forEach((item) => item.percent++);
  return shares;
}

const shares = languageShares(data.languages);
const languages = card('languages', 630, 460, 'Ngôn ngữ · ' + (data.sample ? sampleLabel + ' · ' : '') +
  (shares.map(({ name, percent }) => `${name} ${percent}%`).join(', ') || 'Chưa có dữ liệu ngôn ngữ'), ({ p, text, title, badge }) => {
  const fills = shares.flatMap(({ percent, index }) => Array(percent).fill(p.languages[index]));
  const grid = Array.from({ length: 100 }, (_, i) => {
    const x = 42 + (i % 10) * 27;
    const y = 109 + Math.floor(i / 10) * 27;
    return square(x, y, 22, p.levels[0]) + (fills[i] ? square(x, y, 22, fills[i], animated('pop', i * 0.015)) : '');
  }).join('');
  const legend = shares.map(({ name, percent, share, index }, i) => {
    const y = 130 + i * 32;
    const label = percent === 0 && share > 0 ? '<1%' : `${percent}%`;
    const display = name.length > 17 ? name.slice(0, 16) + '…' : name;
    return group(square(338, y - 14, 16, p.languages[index]) +
      text(368, y, display, 19) + text(589, y, label, 19, 'muted', 'end'), 'ink', 0.22 + i * 0.11);
  }).join('');
  return title('Ngôn ngữ') + badge() + grid + (legend || text(338, 136, 'Chưa có dữ liệu', 20, 'muted')) +
    text(42, 437, '1 ô = 1% · Mã trong repo công khai, trừ fork', 15, 'muted');
});

function streaks(days) {
  let run = [];
  let longest = [];
  let current = [];
  for (const [index, day] of days.entries()) {
    if (day.contributionCount > 0) {
      run.push(day);
      if (run.length > longest.length) longest = [...run];
    } else {
      if (index === days.length - 1) current = run;
      run = [];
    }
  }
  return { longest, current: run.length ? run : current };
}

const daySpan = (days) => !days.length ? '—' : days.length === 1 ? days[0].date :
  `${days[0].date} → ${days.at(-1).date}`;
const { weeks } = data.calendar;
const { longest, current } = streaks(weeks.flatMap((week) => week.contributionDays));
const rank = ['NONE', 'FIRST_QUARTILE', 'SECOND_QUARTILE', 'THIRD_QUARTILE', 'FOURTH_QUARTILE'];
const streak = card('streak', 1280, 350, `Chuỗi đóng góp · ${data.sample ? sampleLabel + ' · ' : ''}` +
  `${number(data.calendar.totalContributions)} lượt · hiện tại ${current.length} ngày · dài nhất ${longest.length} ngày`,
({ p, text, title, badge }) => {
  const marked = new Map(longest.map((day, index) => [day.date, index]));
  const cells = weeks.map((week, column) => week.contributionDays.map((day) => {
    const x = 40 + column * 15;
    const y = 114 + day.weekday * 20;
    const level = Math.max(0, rank.indexOf(day.contributionLevel));
    const highlight = marked.get(day.date);
    return square(x, y, 12, p.levels[0]) +
      (level ? square(x, y, 12, p.levels[level], animated('pop', (column + day.weekday) * 0.021)) : '') +
      (highlight === undefined ? '' : square(x - 0.5, y - 0.5, 13, p.levels[4],
        `stroke="${p.code}" stroke-width="1.5" ${animated('mark', 1.5 + highlight * Math.min(0.065, 1.8 / longest.length))}`));
  }).join('')).join('');
  const months = weeks.map((week, i) => {
    const first = week.contributionDays.find((day) => day.date.endsWith('-01'));
    if (!first || (i < 3 && i !== 0) || i > 49) return '';
    return text(40 + i * 15, 99, first.date.slice(5, 7), 14, 'muted');
  }).join('');
  const legend = text(40, 292, 'Ít', 16, 'muted') +
    p.levels.map((color, i) => square(78 + i * 18, 279, 13, color)).join('') +
    text(177, 292, 'Nhiều', 16, 'muted') +
    square(256, 279, 13, p.levels[4], `stroke="${p.code}" stroke-width="1.4"`) +
    text(281, 292, 'Chuỗi dài nhất', 16, 'muted');
  const values = [
    ['Tổng đóng góp', number(data.calendar.totalContributions), `${data.period.from} → ${data.period.to}`],
    ['Chuỗi hiện tại', `${number(current.length)} ngày`, daySpan(current)],
    ['Chuỗi dài nhất', `${number(longest.length)} ngày`, daySpan(longest)]
  ];
  return title('Lịch đóng góp') + badge() + months + cells + legend +
    rect(862, 87, 2, 201, p.border) + values.map(([label, value, dates], i) => {
      const y = 105 + i * 71;
      return group(text(899, y, label, 18, 'muted') + text(1239, y + 4, value, 23, 'code', 'end') +
        text(899, y + 28, dates, 17, 'muted'), 'ink', 0.38 + i * 0.23);
    }).join('') + text(40, 324, '365 ngày gần nhất · Lịch công khai trên GitHub', 17, 'muted');
});

const projectHeading = card('projects', 1280, 111, 'Dự án', ({ p, text, title }) => (
  title('Dự án', 70) + Array.from({ length: 9 }, (_, i) =>
    square(1031 + i * 22, 51, 16, p.levels[1 + i % 4], animated('pop', i * 0.075))).join('')
));
const projects = config.projects.map((project) => {
  const { id, name, description, language, tags, color, url } = project;
  return card(`project-${id}`, 630, 284, `${name} · ${description} · ${language} · ${tags.join(', ')}`,
    ({ p, text }) => {
      let tagX = 37;
      const tagMarkup = tags.map((tag, i) => {
        const width = 28 + [...tag].length * 10.8;
        const tagText = rect(tagX, 213, width, 37, p.levels[0], 'rx="5"') + text(tagX + 14, 237, tag, 17, 'muted');
        tagX += width + 10;
        return group(tagText, 'flip', 0.62 + i * 0.13);
      }).join('');
      const descriptionLines = wrap(description, 43);
      return group(icon('github', 38, 36, 31, p.code) + text(87, 61, name, 30), 'ink', 0.14) +
        square(548, 33, 45, p.levels[0], animated('pop', 0.3), 6) +
        group(`<path d="M561 65l18-18m-14 0h14v14" fill="none" stroke="${p.code}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`, 'ink', 0.41) +
        group(descriptionLines.map((line, i) => text(38, 109 + i * 28, line, 21, 'muted')).join(''), 'ink', 0.28) +
        group(square(38, 181, 12, safeColor(color, p.code), `stroke="${p.muted}" stroke-width="1"`, 2) +
          text(60, 193, language, 18), 'ink', 0.48) + tagMarkup;
    }, url);
});

const links = config.links.map(({ id, name, icon: slug, url }, i) => (
  card(`link-${id}`, 295, 101, name + (url ? '' : ' · Chưa có liên kết'), ({ p, text }) => {
    const label = square(17, 25, 50, p.levels[0], '', 6) +
      icon(slug, 29, 37, 26, url ? p.code : p.muted) +
      text(83, url ? 60 : 48, name, 25) +
      (url ? text(274, 59, '↗', 22, 'code', 'end') : text(83, 73, 'Chưa có liên kết', 15, 'muted'));
    return group(label, 'flip', i * 0.15);
  }, url)
));

const footer = card('footer', 1280, 146, 'git push origin main · Everything up-to-date', ({ p, text }) => {
  const squares = Array.from({ length: 44 }, (_, i) => {
    const x = 41 + i * 17;
    return square(x, 82, 13, p.levels[0]) +
      square(x, 82, 13, p.levels[1 + Math.floor(3 * i / 43)], animated('pop', i * 0.037));
  }).join('');
  return text(41, 58, 'git push origin main', 25, 'code') + squares +
    group(text(1239, 97, 'Everything up-to-date', 23, 'muted', 'end'), 'ink', 1.68);
});

async function svg(entry, theme) {
  const p = palettes[theme];
  const strings = [];
  const text = (x, y, value, size, color = 'text', anchor = 'start') => {
    strings.push(String(value));
    return `<text x="${x}" y="${y}" fill="${p[color]}" font-size="${size}" text-anchor="${anchor}">${escape(value)}</text>`;
  };
  const title = (value, y = 61) => square(40, y - 22, 17, p.levels[3]) + text(75, y, value, 32);
  const badge = () => data.sample
    ? rect(entry.w - 181, 32, 139, 32, p.levels[0], 'rx="4"') + text(entry.w - 111.5, 53, sampleLabel, 16, 'muted', 'middle')
    : '';
  const markup = entry.draw({ p, text, title, badge });
  const w = entry.w;
  const h = entry.h;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-labelledby="title">
<title id="title">${escape(entry.alt)}</title>
<style><![CDATA[
${await embeddedFont(strings)}
${motion}
]]></style>
${rect(1, 1, w - 2, h - 2, p.card, `rx="15" stroke="${p.border}" stroke-width="2"`)}
${markup}
</svg>
`;
}

const rows = [
  [[header, 100]], [[about, 100]], [[stack, 100]], [[stats, 49], [languages, 49]],
  [[streak, 100]], [[projectHeading, 100]],
  ...Array.from({ length: Math.ceil(projects.length / 2) }, (_, i) => projects.slice(i * 2, i * 2 + 2).map((project) => [project, 49])),
  links.map((link) => [link, 23]), [[footer, 100]]
];

const outputs = new Set();
const files = new Map();
await mkdir(cardsDir, { recursive: true });
for (const entry of cards) {
  for (const theme of Object.keys(palettes)) {
    const file = `${entry.id}-${theme}.svg`;
    const markup = await svg(entry, theme);
    outputs.add(file);
    files.set(file, markup);
    await writeFile(new URL(file, cardsDir), markup);
  }
}
for (const file of await readdir(cardsDir)) {
  if (/^[a-z0-9-]+-(?:light|dark)\.svg$/.test(file) && !outputs.has(file)) await unlink(new URL(file, cardsDir));
}

const pathFor = (entry, theme) => `profile/cards/${entry.id}-${theme}.svg`;
const anchor = (entry, element) => entry.url ? `<a href="${escape(entry.url)}">${element}</a>` : element;
const img = (entry, src, width) => `<img src="${src}" alt="${escape(entry.alt)}" width="${width}%">`;
const readme = rows.map((row) => '<p align="center">\n  ' + row.map(([entry, width]) => anchor(entry,
  `<picture><source media="(prefers-color-scheme: dark)" srcset="${pathFor(entry, 'dark')}"><source media="(prefers-color-scheme: light)" srcset="${pathFor(entry, 'light')}">${img(entry, pathFor(entry, 'light'), width)}</picture>`
)).join('\n  ') + '\n</p>').join('\n\n');
await writeFile(new URL('README.md', root), `<!-- Generated by npm run render. Edit profile/config.json. -->\n\n${readme}\n`);

function preview(standalone = false) {
  const getSrc = (entry, theme) => standalone
    ? 'data:image/svg+xml;base64,' + Buffer.from(files.get(`${entry.id}-${theme}.svg`)).toString('base64')
    : pathFor(entry, theme);
  const themePreview = (theme, name) => `<section class="theme ${theme}" aria-label="${name}">
<h2>${name}</h2>
<div class="readme">
${rows.map((row) => '<p>' + row.map(([entry, width]) => anchor(entry, img(entry, getSrc(entry, theme), width))).join(' ') + '</p>').join('\n')}
</div></section>`;
  return `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>GitHub README · ${escape(config.fullName)}</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;background:#f6f8fa;color:#1f2328;font:16px/1.5 system-ui,sans-serif}
  header{max-width:960px;margin:auto;padding:32px 24px 24px;display:flex;flex-wrap:wrap;gap:12px 32px;align-items:baseline;justify-content:space-between}
  h1{font-size:22px;margin:0}
  nav{display:flex;gap:18px}
  nav a{color:#0969da}
  .theme{padding:28px 16px 48px;background:#fff;border-top:1px solid #d0d7de}
  .theme.dark{background:#0d1117;color:#e6edf3;border-color:#30363d}
  h2{font-size:14px;max-width:896px;margin:0 auto 16px}
  .readme{max-width:896px;margin:auto}
  p{margin:0 0 16px;text-align:center}
  p:last-child{margin-bottom:0}
  img{display:inline-block;vertical-align:middle;height:auto}
</style>
</head>
<body>
<header><h1>GitHub README · ${escape(config.fullName)}</h1><nav aria-label="Giao diện"><a href="#light">Sáng</a><a href="#dark">Tối</a></nav></header>
<main><div id="light">${themePreview('light', 'Giao diện sáng')}</div>
<div id="dark">${themePreview('dark', 'Giao diện tối')}</div></main>
</body></html>
`;
}
await writeFile(new URL('preview.html', import.meta.url), preview());
if (process.argv[2] === '--standalone-preview') {
  if (!process.argv[3]) throw new Error('Pass a destination for the standalone preview.');
  await writeFile(process.argv[3], preview(true));
}
console.log(`Rendered ${outputs.size} SVGs and README.md${data.sample ? ' with labeled sample data' : ''}.`);
