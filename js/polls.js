// polls.html (Phase 20): "Who's playing?" polls for the league on screen.
// The owner or an admin picks a day, a start time and how long they'll play,
// and sends it; everyone in the league gets a push notice (if they turned
// notices on) and answers here: "I'll be there" or "Can't make it". The
// counts refresh by themselves while the page is open. A poll closes when
// play starts. The league function checks every request again.

(function () {
  const $ = (id) => document.getElementById(id);
  const REFRESH_MS = 20000;
  let state = null; // the last getPolls answer
  let busy = false;
  let timer = null;

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function showStatus(text, kind) {
    const el = $('polls-status');
    el.style.display = text ? 'block' : 'none';
    el.className = 'status' + (kind ? ' ' + kind : '');
    el.textContent = text || '';
  }

  function showError(err) {
    const card = typeof upgradeCardForError === 'function' ? upgradeCardForError(err) : null;
    showStatus(err.message, 'error');
    if (card) $('polls-status').insertAdjacentHTML('beforeend', card);
  }

  // ---------- Drawing ----------

  function names(list) {
    return list.length ? list.map(esc).join(', ') : 'Nobody yet';
  }

  function closesText(poll) {
    if (poll.cancelled) return 'Cancelled';
    if (!poll.open) return 'Closed';
    return 'Open until play starts';
  }

  function pollCard(poll) {
    const canAnswer = state.canAnswer && poll.open;
    const yesOn = poll.myAnswer === 'yes';
    const noOn = poll.myAnswer === 'no';
    const answerBtn = (answer, label, count, on) => '<button type="button" class="btn ' + (on ? '' : 'secondary ') + 'poll-answer poll-' + answer + '"'
      + ' data-poll="' + esc(poll.id) + '" data-answer="' + answer + '" aria-pressed="' + on + '"' + (canAnswer ? '' : ' disabled') + '>'
      + '<span>' + label + '</span><span class="poll-count">' + count + '</span></button>';
    let mine = '';
    if (poll.myAnswer && poll.open) mine = '<p class="field-help poll-mine">You said ' + (yesOn ? 'you’ll be there' : 'you can’t make it') + '. Tap the other answer to change it.</p>';
    else if (poll.open && state.canAnswer) mine = '<p class="field-help poll-mine">Are you in?</p>';
    const cancel = state.canCreate && poll.open
      ? '<button type="button" class="btn secondary danger-text poll-cancel" data-cancel="' + esc(poll.id) + '">Cancel this poll</button>' : '';
    return '<article class="signin-card poll-card' + (poll.open ? '' : ' poll-closed') + '" id="poll-' + esc(poll.id) + '">'
      + '<div class="modal-kicker">' + closesText(poll) + '</div>'
      + '<h2>' + esc(poll.dayLabel) + '</h2>'
      + '<p class="poll-time">' + esc(poll.timeLabel) + '</p>'
      + (poll.note ? '<p class="poll-note">' + esc(poll.note) + '</p>' : '')
      + '<div class="poll-answers">'
      + answerBtn('yes', 'I’ll be there', poll.yesCount, yesOn)
      + answerBtn('no', 'Can’t make it', poll.noCount, noOn)
      + '</div>'
      + mine
      + '<div class="poll-who">'
      + '<p><strong>In (' + poll.yesCount + '):</strong> ' + names(poll.yes) + '</p>'
      + '<p><strong>Out (' + poll.noCount + '):</strong> ' + names(poll.no) + '</p>'
      + '</div>'
      + '<p class="field-help">Asked by ' + esc(poll.createdBy) + '</p>'
      + cancel
      + '</article>';
  }

  function render() {
    if (!state) return;
    const signedIn = state.signedIn;
    $('polls-signin').style.display = !state.canAnswer ? 'block' : 'none';
    $('polls-signin-help').textContent = signedIn
      ? (typeof isDefaultLeague === 'function' && isDefaultLeague() ? 'Pick which player you are on the Sign in page to answer polls.' : 'Join this league to answer its polls.')
      : 'Sign in to tell the league whether you’ll be there.';
    $('polls-signin').querySelector('a').style.display = signedIn ? 'none' : '';
    $('new-poll').style.display = state.canCreate ? 'block' : 'none';
    if (state.canCreate && state.today) {
      const day = $('poll-date');
      day.min = state.today;
      if (!day.value) day.value = state.today;
      updatePreview();
    }
    const list = state.polls || [];
    $('poll-list').innerHTML = list.map(pollCard).join('');
    $('polls-empty').style.display = list.length ? 'none' : 'block';
    $('polls-empty').textContent = state.canCreate ? 'No polls right now. Ask who can play above.' : 'No polls right now. The league’s owner or an admin can start one.';
  }

  function scrollToLinked() {
    const id = window.location.hash.replace(/^#/, '');
    if (!/^poll-/.test(id)) return;
    const el = document.getElementById(id);
    if (el) {
      el.classList.add('poll-linked');
      el.scrollIntoView({ block: 'start' });
    }
  }

  // ---------- Loading ----------

  async function load(quiet) {
    try {
      const data = await apiPost('getPolls', {});
      state = data;
      if (!quiet) showStatus('');
      render();
      return true;
    } catch (err) {
      if (!quiet) {
        if (/Unknown action/.test(err.message)) showStatus('Polls aren’t on this league’s server yet.', 'error');
        else showError(err);
      }
      return false;
    }
  }

  function schedule() {
    clearTimeout(timer);
    const anyOpen = state && (state.polls || []).some((p) => p.open);
    if (!anyOpen) return;
    timer = setTimeout(async () => {
      if (document.visibilityState === 'visible' && !busy) await load(true);
      schedule();
    }, REFRESH_MS);
  }

  // ---------- Starting a poll ----------

  const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function clock(totalMin) {
    const t = ((totalMin % 1440) + 1440) % 1440;
    const h = Math.floor(t / 60);
    return (h % 12 || 12) + ':' + String(t % 60).padStart(2, '0') + ' ' + (h < 12 ? 'AM' : 'PM');
  }
  function updatePreview() {
    const date = $('poll-date').value;
    const start = $('poll-start').value;
    const minutes = Number($('poll-window').value);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}/.test(start)) { $('poll-preview').textContent = ''; return; }
    const [y, m, d] = date.split('-').map(Number);
    const [hh, mm] = start.split(':').map(Number);
    const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    $('poll-preview').textContent = 'Asks: ' + WEEKDAYS[wd] + ', ' + MONTHS[m - 1] + ' ' + d + ', ' + clock(hh * 60 + mm) + ' to ' + clock(hh * 60 + mm + minutes) + '.';
  }

  async function sendPoll() {
    const btn = $('send-poll-btn');
    btn.disabled = true;
    busy = true;
    $('send-poll-result').textContent = 'Sending…';
    try {
      const res = await apiPost('createPoll', {
        date: $('poll-date').value,
        startTime: ($('poll-start').value || '').slice(0, 5),
        minutes: Number($('poll-window').value),
        note: $('poll-note').value,
      });
      const push = res.push || {};
      let text;
      if (push.sent > 0) text = 'Sent. ' + push.sent + (push.sent === 1 ? ' phone' : ' phones') + ' got a notice, and everyone can answer here.';
      else if (push.skipped === 'not set up') text = 'Saved. Phone notices aren’t turned on for this league’s server yet, so players will see it here in the app.';
      else if (push.skipped === 'failed' || push.failed > 0) text = 'Saved, but the phone notices didn’t go out. Players can still answer here.';
      else text = 'Saved. No phones have turned on notices yet, so players will see it here in the app.';
      $('send-poll-result').textContent = text;
      $('poll-note').value = '';
      await load(true);
      const card = document.getElementById('poll-' + res.poll.id);
      if (card) card.classList.add('poll-linked');
      schedule();
    } catch (err) {
      $('send-poll-result').textContent = '';
      showError(err);
    } finally {
      btn.disabled = false;
      busy = false;
    }
  }

  // ---------- Answering and cancelling ----------

  function replacePoll(poll) {
    if (!state) return;
    state.polls = (state.polls || []).map((p) => (p.id === poll.id ? poll : p));
    render();
  }

  async function answer(pollId, value, btn) {
    busy = true;
    btn.closest('.poll-answers').querySelectorAll('button').forEach((b) => { b.disabled = true; });
    try {
      const res = await apiPost('answerPoll', { pollId, answer: value });
      showStatus('');
      replacePoll(res.poll);
    } catch (err) {
      showError(err);
      await load(true);
    } finally {
      busy = false;
    }
  }

  async function cancel(pollId, btn) {
    if (!window.confirm('Cancel this poll? Nobody will be able to answer it.')) return;
    busy = true;
    btn.disabled = true;
    try {
      const res = await apiPost('cancelPoll', { pollId });
      replacePoll(res.poll);
    } catch (err) {
      showError(err);
    } finally {
      busy = false;
    }
  }

  // ---------- Start ----------

  async function start() {
    if (!APPS_SCRIPT_URL) { showStatus('No data source is set.', 'error'); return; }
    ['poll-date', 'poll-start', 'poll-window'].forEach((id) => $(id).addEventListener('input', updatePreview));
    $('send-poll-btn').addEventListener('click', sendPoll);
    $('poll-list').addEventListener('click', (e) => {
      const a = e.target.closest('[data-answer]');
      if (a && !a.disabled) { answer(a.getAttribute('data-poll'), a.getAttribute('data-answer'), a); return; }
      const c = e.target.closest('[data-cancel]');
      if (c) cancel(c.getAttribute('data-cancel'), c);
    });
    showStatus('Loading polls…');
    await load(false);
    scrollToLinked();
    schedule();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && !busy) load(true).then(schedule);
    });
    document.addEventListener('signinchange', () => { if (!busy) load(true).then(schedule); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
