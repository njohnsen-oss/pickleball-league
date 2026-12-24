// A league's invite (Phase 25): the join link behind its code, the QR code
// for that link, a picture of it to save or share, and remembering a code
// someone opened before they signed in.
//
// Used by the Leagues page (owner's invite, and people arriving with a
// code), the sign-in page (goes back to the league they were joining) and
// the TV board (its own code, beside "Follow on your phone").
// Needs js/config.js; the QR code needs js/vendor/qrcode.min.js.

const PENDING_JOIN_PREFIX = 'pickleballPendingJoin:';
const PENDING_JOIN_MS = 24 * 60 * 60 * 1000; // a code opened yesterday isn't followed up

function cleanInviteCode(code) {
  return String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
}

// leagues.html?join=ABC234, plus where the league lives when that isn't the
// live backend (a TEST or practice link).
function inviteLink(code) {
  const url = new URL('leagues.html', window.location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('join', cleanInviteCode(code));
  if (APPS_SCRIPT_URL && APPS_SCRIPT_URL !== DEFAULT_API_URL) url.searchParams.set('api', APPS_SCRIPT_URL);
  return url.toString();
}

// Which squares of the QR code are dark, or null if it can't be made.
function inviteQrGrid(text) {
  if (typeof qrcode !== 'function') return null;
  try {
    const qr = qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    const n = qr.getModuleCount();
    return { n, dark: (x, y) => qr.isDark(y, x) };
  } catch (err) {
    return null;
  }
}

const INVITE_QUIET = 3; // white edge around the code, in squares

function inviteQrSvg(code, label) {
  const grid = inviteQrGrid(inviteLink(code));
  if (!grid) return '';
  let d = '';
  for (let y = 0; y < grid.n; y += 1) {
    for (let x = 0; x < grid.n; x += 1) if (grid.dark(x, y)) d += `M${x + INVITE_QUIET} ${y + INVITE_QUIET}h1v1h-1z`;
  }
  const size = grid.n + INVITE_QUIET * 2;
  const words = String(label || 'QR code to join this league').replace(/[&<>"]/g, '');
  return `<svg class="qr-svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" role="img" aria-label="${words}">`
    + `<rect width="${size}" height="${size}" fill="#FFFFFF"></rect><path d="${d}" fill="#0A0A0C"></path></svg>`;
}

// ---------- A picture to print, post or text ----------

function fitFont(ctx, text, weight, family, start, room) {
  let px = start;
  do { ctx.font = `${weight} ${px}px ${family}`; px -= 4; } while (px > 28 && ctx.measureText(text).width > room);
}

// 1080 x 1350: the league's name, the QR code and the code in letters.
async function invitePicture(code, leagueName) {
  const grid = inviteQrGrid(inviteLink(code));
  if (!grid) return null;
  try { await document.fonts.load('400 80px Graduate'); } catch (err) { /* the picture uses another font */ }
  const W = 1080, H = 1350;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#0A0A0C';
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#FFFFFF';
  fitFont(ctx, leagueName, 400, 'Graduate, Georgia, serif', 84, W - 120);
  ctx.fillText(leagueName, W / 2, 150);
  ctx.fillStyle = '#D9E03C';
  ctx.font = '700 46px Inter, Arial, sans-serif';
  ctx.fillText('Scan to join the league', W / 2, 226);
  const box = 800, left = (W - box) / 2, top = 280;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(left, top, box, box);
  const size = grid.n + INVITE_QUIET * 2;
  const step = Math.floor(box / size);
  const edge = Math.floor((box - step * size) / 2) + step * INVITE_QUIET;
  ctx.fillStyle = '#0A0A0C';
  for (let y = 0; y < grid.n; y += 1) {
    for (let x = 0; x < grid.n; x += 1) if (grid.dark(x, y)) ctx.fillRect(left + edge + x * step, top + edge + y * step, step, step);
  }
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '500 38px Inter, Arial, sans-serif';
  ctx.fillText('or type this code on the Leagues page', W / 2, 1160);
  ctx.fillStyle = '#D9E03C';
  ctx.font = '700 96px Inter, Arial, sans-serif';
  ctx.fillText(cleanInviteCode(code).split('').join(' '), W / 2, 1272);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
}

// ---------- A code opened before signing in ----------

function pendingJoinKey() {
  return PENDING_JOIN_PREFIX + (APPS_SCRIPT_URL || '');
}

function savePendingJoin(code) {
  try {
    if (code) localStorage.setItem(pendingJoinKey(), JSON.stringify({ code: cleanInviteCode(code), at: Date.now() }));
    else localStorage.removeItem(pendingJoinKey());
  } catch (err) { /* private browsing: they open the link again */ }
}

function pendingJoin() {
  try {
    const p = JSON.parse(localStorage.getItem(pendingJoinKey()) || 'null');
    return p && p.code && Date.now() - p.at < PENDING_JOIN_MS ? p.code : '';
  } catch (err) {
    return '';
  }
}
