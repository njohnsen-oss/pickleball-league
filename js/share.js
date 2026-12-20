// share.html (Phase 18g): what happens when someone shares into the installed
// app on Android (the manifest's share_target sends title, text and url here).
//   - A Pickleballers link (a bracket, the live score, a player): opens that
//     page in the app. A data-source switch in the link (?api=) is dropped,
//     so a shared link can never point the app at another backend.
//   - A score in the text ("we won 11-7"): offers Log Game with the score
//     filled in.
//   - Anything else: says so, with a way to the leaderboard.

const SITE_ORIGIN = 'https://njohnsen-oss.github.io';
const SITE_PATH = '/pickleball-league/';

function sharedFields() {
  const p = new URLSearchParams(window.location.search);
  return { title: p.get('title') || '', text: p.get('text') || '', url: p.get('url') || '' };
}

// A link to one of this site's pages, as a path relative to this page, or ''.
function siteLink(raw) {
  let u;
  try { u = new URL(raw); } catch (err) { return ''; }
  const here = new URL('.', window.location.href);
  let rest = '';
  if (u.origin === SITE_ORIGIN && u.pathname.startsWith(SITE_PATH)) rest = u.pathname.slice(SITE_PATH.length);
  else if (u.origin === here.origin && u.pathname.startsWith(here.pathname)) rest = u.pathname.slice(here.pathname.length);
  else return '';
  if (rest === '') rest = 'index.html';
  if (!/^[a-z0-9-]+\.html$/.test(rest) || rest === 'share.html') return '';
  u.searchParams.delete('api');
  return rest + (u.searchParams.toString() ? '?' + u.searchParams.toString() : '') + u.hash;
}

function firstUrl(text) {
  const m = /https?:\/\/[^\s<>"']+/.exec(text || '');
  return m ? m[0].replace(/[).,!?]+$/, '') : '';
}

// "11-7", "11–7", "11 to 7": the first pair of game scores in the text.
function sharedScore(text) {
  const m = /\b(\d{1,2})\s*(?:-|–|—|to)\s*(\d{1,2})\b/i.exec(text || '');
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (a === b || Math.max(a, b) < 5) return null;
  return { a, b };
}

function showShared(fields) {
  const shown = [fields.title, fields.text, fields.url].filter(Boolean).join(' ').trim();
  document.getElementById('share-text').textContent = shown || 'Nothing came through with the share.';
  document.getElementById('share-card').hidden = false;
  const actions = document.getElementById('share-actions');
  const score = sharedScore(fields.text || fields.title);
  if (score) {
    document.getElementById('share-lead').textContent = 'That looks like a score.';
    actions.innerHTML = `<a class="btn" href="log-game.html?sa=${score.a}&sb=${score.b}">Log a game with ${score.a}–${score.b}</a> <a class="btn secondary" href="index.html">Leaderboard</a>`;
  } else {
    document.getElementById('share-lead').textContent = 'That isn’t a Pickleballers link or a score.';
    actions.innerHTML = '<a class="btn" href="index.html">Leaderboard</a>';
  }
}

(function handleShare() {
  const fields = sharedFields();
  const target = siteLink(fields.url) || siteLink(firstUrl(fields.text)) || siteLink(firstUrl(fields.title));
  if (target) {
    window.location.replace(target);
    return;
  }
  showShared(fields);
}());
