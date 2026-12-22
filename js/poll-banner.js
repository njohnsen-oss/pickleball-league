// Leaderboard (Phase 20): a "Who's playing?" strip when the league has an
// open poll (with your answer, or a nudge to answer), or, for the owner and
// admins, a link to ask. Quietly shows nothing on an older backend, offline,
// or when there's nothing to show.
(function () {
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  async function showPollBanner() {
    const el = document.getElementById('poll-banner');
    if (!el || typeof APPS_SCRIPT_URL === 'undefined' || !APPS_SCRIPT_URL) return;
    let data;
    try { data = await apiPost('getPolls', {}); } catch (err) { return; }
    const next = (data.polls || []).find((p) => p.open);
    if (next) {
      const ask = !data.canAnswer ? 'Tap to see who’s in.'
        : next.myAnswer === 'yes' ? 'You’re in.'
          : next.myAnswer === 'no' ? 'You said you can’t make it.' : 'Are you in?';
      el.href = 'polls.html#poll-' + encodeURIComponent(next.id);
      el.innerHTML = '<span><strong>Who’s playing ' + esc(next.dayLabel) + '?</strong><span>'
        + esc(next.timeLabel) + '. ' + next.yesCount + ' in so far. ' + ask + '</span></span><span class="poll-banner-go">'
        + (data.canAnswer && !next.myAnswer ? 'Answer' : 'Open') + '</span>';
      el.hidden = false;
    } else if (data.canCreate) {
      el.href = 'polls.html';
      el.innerHTML = '<span><strong>Who’s playing?</strong><span>Ask the league who can play on a day and time.</span></span><span class="poll-banner-go">Ask</span>';
      el.hidden = false;
    } else {
      el.hidden = true;
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', showPollBanner);
  else showPollBanner();
  document.addEventListener('signinchange', () => { showPollBanner(); });
})();
