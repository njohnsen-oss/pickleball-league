// "Who's playing?" polls (Phase 20): a league's owner or an admin picks a
// day, a start time and how long they'll play; everyone in the league gets
// a notice and answers "I'll be there" or "Can't make it". The poll closes
// when play starts. These are the plain rules and words, with no storage,
// so the function, the practice copy and the tests share them.

export const POLL_ANSWERS = ['yes', 'no'];
export const MIN_MINUTES = 30;
export const MAX_MINUTES = 360;
export const MAX_DAYS_AHEAD = 60;
export const MAX_OPEN_POLLS = 10;
export const MAX_NOTE = 120;
// How long a closed or cancelled poll stays on the list.
export const KEEP_CLOSED_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function fail(message) {
  throw new Error(message);
}

// How far `tz` is ahead of UTC at the moment `utcMs`, in ms.
function zoneOffsetMs(utcMs, tz) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(utcMs));
  const get = (t) => Number((parts.find((p) => p.type === t) || {}).value);
  return Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'), get('second')) - utcMs;
}

// The moment a wall-clock date and time in `tz` happens, in ms since 1970.
export function zonedToUtcMs(date, time, tz) {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  const wall = Date.UTC(y, m - 1, d, hh, mm);
  let at = wall - zoneOffsetMs(wall, tz);
  const again = zoneOffsetMs(at, tz);
  if (wall - again !== at) at = wall - again; // across a clock change
  return at;
}

// Today's date in `tz`, as YYYY-MM-DD.
export function todayIn(nowMs, tz) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(nowMs));
}

function validDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

// Checks what the owner or admin sent and works out when the poll closes.
export function cleanPoll(body, { nowMs, timeZone }) {
  const date = String(body.date || '').trim();
  const startTime = String(body.startTime || '').trim();
  if (!validDate(date)) fail('Pick the day you’ll play.');
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(startTime)) fail('Pick the start time.');
  const minutes = Number(body.minutes);
  if (!Number.isInteger(minutes) || minutes < MIN_MINUTES || minutes > MAX_MINUTES || minutes % 15 !== 0) {
    fail('Pick how long you’ll play: 30 minutes to 6 hours.');
  }
  const note = String(body.note || '').replace(/\s+/g, ' ').trim();
  if (note.length > MAX_NOTE) fail('Keep the note to ' + MAX_NOTE + ' characters or fewer.');
  const closesAt = zonedToUtcMs(date, startTime, timeZone);
  if (closesAt <= nowMs) fail('That start time has already passed. Pick a later one.');
  if (closesAt > nowMs + MAX_DAYS_AHEAD * DAY_MS) fail('Polls can be up to ' + MAX_DAYS_AHEAD + ' days ahead.');
  return { date, startTime, minutes, note, closesAt: new Date(closesAt).toISOString() };
}

export function cleanAnswer(v) {
  const a = String(v || '');
  if (POLL_ANSWERS.indexOf(a) === -1) fail('Answer “I’ll be there” or “Can’t make it”.');
  return a;
}

// "Thu, Dec 24"
export function dayLabel(date) {
  const [y, m, d] = date.split('-').map(Number);
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return WEEKDAYS[wd] + ', ' + MONTHS[m - 1] + ' ' + d;
}

function clock(totalMin) {
  const t = ((totalMin % 1440) + 1440) % 1440;
  const h = Math.floor(t / 60);
  const m = t % 60;
  return (h % 12 || 12) + ':' + String(m).padStart(2, '0') + ' ' + (h < 12 ? 'AM' : 'PM');
}

// "5:30 PM to 7:00 PM"
export function timeLabel(startTime, minutes) {
  const [hh, mm] = startTime.split(':').map(Number);
  const start = hh * 60 + mm;
  return clock(start) + ' to ' + clock(start + minutes);
}

// The same, shorter for a phone notice: "2 to 4 PM",
// "5:30 to 7 PM", "11 AM to 1 PM".
export function shortTimeLabel(startTime, minutes) {
  const [start, end] = timeLabel(startTime, minutes).replace(/:00/g, '').split(' to ');
  const sameHalf = start.slice(-2) === end.slice(-2);
  return (sameHalf ? start.slice(0, -3) : start) + ' to ' + end;
}

const LONG_WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// The push notice for a new poll. It opens the poll in that league.
// Phase 22b (Noah's pick): it reads like a sentence, with no line breaks:
// "Can you play Sunday, Dec 27 from 2 to 4 PM?", then the owner's note. An
// iPhone always puts "from Pickleballers" between the title and this.
export function pollMessage(poll, slug, nowMs) {
  const [y, m, d] = poll.date.split('-').map(Number);
  const day = LONG_WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()] + ', ' + MONTHS[m - 1] + ' ' + d;
  const ask = 'Can you play ' + day + ' from ' + shortTimeLabel(poll.startTime, poll.minutes) + '?';
  const secsLeft = Math.floor((Date.parse(poll.closesAt) - nowMs) / 1000);
  return {
    kind: 'polls',
    title: 'Who’s playing?',
    body: ask + (poll.note ? ' ' + poll.note : ''),
    url: 'polls.html?league=' + encodeURIComponent(slug) + '#poll-' + poll.id,
    tag: 'poll-' + poll.id,
    // The notice is no use after play starts; push services keep it 4 weeks at most.
    ttl: Math.max(60, Math.min(secsLeft, 28 * 24 * 3600)),
  };
}

// What a poll looks like to one person: counts, who answered, their answer.
export function pollView(poll, votes, names, { nowMs, userId }) {
  const mine = votes.find((v) => v.userId === userId);
  const nameOf = (v) => names[v.userId] || 'A member';
  const byTime = (a, b) => (a.answeredAt === b.answeredAt ? 0 : a.answeredAt < b.answeredAt ? -1 : 1);
  const yes = votes.filter((v) => v.answer === 'yes').sort(byTime).map(nameOf);
  const no = votes.filter((v) => v.answer === 'no').sort(byTime).map(nameOf);
  const cancelled = Boolean(poll.cancelledAt);
  return {
    id: poll.id,
    date: poll.date,
    startTime: poll.startTime,
    minutes: poll.minutes,
    note: poll.note || '',
    dayLabel: dayLabel(poll.date),
    timeLabel: timeLabel(poll.startTime, poll.minutes),
    closesAt: poll.closesAt,
    createdBy: poll.createdBy ? names[poll.createdBy] || 'A league admin' : 'A league admin',
    cancelled,
    open: !cancelled && Date.parse(poll.closesAt) > nowMs,
    yesCount: yes.length,
    noCount: no.length,
    yes,
    no,
    myAnswer: mine ? mine.answer : null,
  };
}
