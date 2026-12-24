// Small rules about a league itself (Phase 25), with no storage: its web
// address, its time zone, and the words for a trial that's about to end or a
// league offered to someone. platform.js uses them.

import { PLAN_LIMITS } from './plans.js';
import { zonedToUtcMs } from './polls.js';

export const DEFAULT_TIME_ZONE = 'America/Chicago';
export const CLOSED_DAYS = 30; // how long a deleted league can be brought back
const DAY_MS = 24 * 60 * 60 * 1000;

function fail(message) {
  throw new Error(message);
}

// ---- Web address: index.html?league=<address> ----

const RESERVED = ['admin', 'api', 'app', 'demo', 'help', 'league', 'leagues', 'live', 'login', 'new', 'official', 'operator', 'pickleballers', 'privacy', 'settings', 'signin', 'support', 'test', 'www'];

// "Tuesday Dinkers!" -> "tuesday-dinkers"
export function addressFrom(name) {
  const base = String(name || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').slice(0, 30).replace(/^-+|-+$/g, '');
  return base.length >= 3 && RESERVED.indexOf(base) === -1 ? base : 'league' + (base ? '-' + base : '');
}

export function cleanAddress(v) {
  const slug = String(v || '').trim().toLowerCase();
  if (slug.length < 3 || slug.length > 30) fail('Make the web address 3 to 30 characters.');
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) fail('The web address can use letters, numbers and single dashes.');
  if (RESERVED.indexOf(slug) !== -1) fail('That web address is kept for the app. Pick another.');
  return slug;
}

// ---- Time zone ----

export function cleanTimeZone(v) {
  const tz = String(v || '').trim();
  if (/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+)*$/.test(tz) && tz.length <= 64) {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: tz });
      return tz;
    } catch (err) { /* not a time zone */ }
  }
  return fail('Pick a time zone from the list.');
}

// ---- End dates the operator picks ----

// "2027-01-31" -> the last minute of that day, or null for no end date.
export function endOfDay(date, nowMs, timeZone = DEFAULT_TIME_ZONE) {
  if (date === null || date === undefined || date === '') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date));
  const day = m && new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (!day || day.getUTCMonth() !== Number(m[2]) - 1) fail('Pick the end date again.');
  const at = zonedToUtcMs(String(date), '23:59', timeZone);
  if (at <= nowMs) fail('Pick an end date that’s still to come.');
  return new Date(at).toISOString();
}

// ---- Words ----

function dayKey(ms, timeZone) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
}

// "today", "tomorrow" or "Sunday", by the league's clock.
export function whenWord(iso, nowMs, timeZone) {
  const at = Date.parse(iso);
  const key = dayKey(at, timeZone);
  if (key === dayKey(nowMs, timeZone)) return 'today';
  if (key === dayKey(nowMs + DAY_MS, timeZone)) return 'tomorrow';
  return new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'long' }).format(new Date(at));
}

export function hourIn(nowMs, timeZone) {
  return Number(new Intl.DateTimeFormat('en-US', { timeZone, hour: '2-digit', hourCycle: 'h23' }).format(new Date(nowMs))) % 24;
}

// Notices read like a sentence, with no periods (Phase 22b, Noah's pick).
export function trialMessage({ endsAt, plan }, nowMs, timeZone) {
  const label = PLAN_LIMITS[plan].label;
  return {
    kind: 'mine',
    title: 'Your Pro trial ends ' + whenWord(endsAt, nowMs, timeZone),
    body: 'After that your leagues are on ' + label + ', and nothing you’ve added is deleted',
    url: 'leagues.html',
    tag: 'trial',
    ttl: Math.max(60, Math.min(DAY_MS / 1000, Math.floor((Date.parse(endsAt) - nowMs) / 1000))),
  };
}

export function offerMessage(from, league, expiresAt, nowMs) {
  return {
    kind: 'mine',
    title: 'A league for you',
    body: from + ' wants to hand you ' + league.name + ', and it’s yours if you accept',
    url: 'leagues.html',
    tag: 'offer-' + league.slug,
    ttl: Math.max(60, Math.floor((Date.parse(expiresAt) - nowMs) / 1000)),
  };
}
