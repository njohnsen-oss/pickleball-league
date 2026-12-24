// Reads a QR code back into its text, from the dark squares the site drew
// (an .qr-svg path: M<x> <y>h1v1h-1z for each one). Level M, versions 1 to
// 13, byte mode: what js/invite.js and js/live-render.js make. The squares
// are exact, so there's nothing to correct; it just undoes the encoding.
const BLOCKS = { 1: [[1, 16]], 2: [[1, 28]], 3: [[1, 44]], 4: [[2, 32]], 5: [[2, 43]], 6: [[4, 27]], 7: [[4, 31]], 8: [[2, 38], [2, 39]], 9: [[3, 36], [2, 37]], 10: [[4, 43], [1, 44]], 11: [[1, 50], [4, 51]], 12: [[6, 36], [2, 37]], 13: [[8, 37], [1, 38]] };
const ALIGN = { 1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50], 11: [6, 30, 54], 12: [6, 32, 58], 13: [6, 34, 62] };
const MASKS = [
  (r, c) => (r + c) % 2, (r) => r % 2, (r, c) => c % 3, (r, c) => (r + c) % 3,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2, (r, c) => ((r * c) % 2) + ((r * c) % 3),
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2, (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2,
];

function readQr(path) {
  const dark = [...path.matchAll(/M(\d+) (\d+)h1v1h-1z/g)].map((m) => [Number(m[1]), Number(m[2])]);
  const quiet = Math.min(...dark.map((d) => d[0]));
  const n = Math.max(...dark.map((d) => d[0])) - quiet + 1;
  const version = (n - 17) / 4;
  if (!BLOCKS[version]) throw new Error('not a QR code this reader knows: ' + n + ' squares');
  const on = Array.from({ length: n }, () => new Array(n).fill(0));
  dark.forEach(([x, y]) => { on[y - quiet][x - quiet] = 1; });

  // Everything that isn't data.
  const fixed = Array.from({ length: n }, () => new Array(n).fill(false));
  const mark = (r0, c0, h, w) => { for (let r = r0; r < r0 + h; r += 1) for (let c = c0; c < c0 + w; c += 1) fixed[r][c] = true; };
  mark(0, 0, 9, 9); mark(0, n - 8, 9, 8); mark(n - 8, 0, 8, 9);
  mark(6, 0, 1, n); mark(0, 6, n, 1);
  const a = ALIGN[version];
  a.forEach((r) => a.forEach((c) => {
    if ((r === 6 && c === 6) || (r === 6 && c === n - 7) || (r === n - 7 && c === 6)) return;
    mark(r - 2, c - 2, 5, 5);
  }));
  if (version >= 7) { mark(0, n - 11, 6, 3); mark(n - 11, 0, 3, 6); }

  const formatAt = [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8], [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]];
  const format = formatAt.reduce((v, [r, c]) => (v << 1) | on[r][c], 0) ^ 0x5412;
  if (format >> 13 !== 0) throw new Error('not error-correction level M');
  const mask = MASKS[(format >> 10) & 7];

  const bits = [];
  let up = true;
  for (let right = n - 1; right > 0; right -= 2) {
    if (right === 6) right -= 1;
    for (let i = 0; i < n; i += 1) {
      const r = up ? n - 1 - i : i;
      for (const c of [right, right - 1]) if (!fixed[r][c]) bits.push(on[r][c] ^ (mask(r, c) === 0 ? 1 : 0));
    }
    up = !up;
  }
  const words = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) words.push(parseInt(bits.slice(i, i + 8).join(''), 2));

  // The data words are dealt out across the blocks.
  const sizes = BLOCKS[version].flatMap(([count, size]) => new Array(count).fill(size));
  const blocks = sizes.map(() => []);
  let at = 0;
  for (let i = 0; i < Math.max(...sizes); i += 1) sizes.forEach((size, b) => { if (i < size) { blocks[b].push(words[at]); at += 1; } });
  const data = blocks.flat().map((w) => w.toString(2).padStart(8, '0')).join('');
  if (data.slice(0, 4) !== '0100') throw new Error('not byte mode');
  const countBits = version < 10 ? 8 : 16;
  const length = parseInt(data.slice(4, 4 + countBits), 2);
  const bytes = [];
  for (let i = 0; i < length; i += 1) bytes.push(parseInt(data.slice(4 + countBits + i * 8, 12 + countBits + i * 8), 2));
  return Buffer.from(bytes).toString('utf8');
}

module.exports = { readQr };
