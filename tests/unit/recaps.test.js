// Phase 27: weekly and monthly recaps. Which week and month come out when,
// every card of every story (numbers, no punctuation), and the league
// function around them: plans, the notice, private leagues, games fixed later
// and downgrades. The database side (the hourly check, the table, backups) is
// proven on a real Postgres before shipping (SUPABASE.txt part 14).
// Every name, email and passcode is made up.
const assert = require('assert');
const path = require('path');
const C = require('../../js/wrapped-cards.js');
const W = require('../../js/wrapped-core.js');
const all = require('../fixtures/games-all.json');

const ROOT = path.join(__dirname, '../../supabase/functions/league');
const TZ = 'America/Chicago';
let checks = 0;
const ok = (cond, label, seen) => { assert.ok(cond, label + (seen === undefined ? '' : ': ' + JSON.stringify(seen))); checks += 1; };
const err = (res) => (res && res.error) || '';

const G = (id, date, a, b, sa, sb, more = {}) => ({
  GameId: id, Date: date, Format: a.length === 2 ? 'Doubles' : 'Singles',
  SideA_Player1: a[0], SideA_Player2: a[1] || '', SideB_Player1: b[0], SideB_Player2: b[1] || '',
  ScoreA: sa, ScoreB: sb, Winner: sa > sb ? 'A' : 'B', ...more,
});

(async () => {
  const R = await import(path.join(ROOT, 'recaps.js'));
  const { liveReplay } = await import(path.join(ROOT, 'core.js'));

  // ---- Which week and month, by the league's clock ----
  const at = (iso, tz = TZ) => R.latestRecaps(Date.parse(iso), tz).map((r) => `${r.kind} ${r.key}${r.outToday ? ' today' : ''}`).join();
  ok(at('2026-12-28T15:00:00Z') === 'week 2026-12-21 today,month 2026-11', 'Monday morning: last week comes out', at('2026-12-28T15:00:00Z'));
  ok(at('2026-12-28T05:30:00Z') === 'week 2026-12-14,month 2026-11', 'Sunday 11:30 PM in Nashville is still last week', at('2026-12-28T05:30:00Z'));
  ok(at('2027-01-01T15:00:00Z') === 'week 2026-12-21,month 2026-12 today', 'New Year’s Day: December comes out');
  ok(at('2027-02-01T15:00:00Z') === 'week 2027-01-25 today,month 2027-01 today', 'a Monday that is the 1st: both');
  ok(at('2027-02-01T06:30:00Z', 'America/Los_Angeles') === 'week 2027-01-18,month 2026-12', 'still January in Los Angeles');
  ok(at('2027-03-15T15:00:00Z') === 'week 2027-03-08 today,month 2027-02' && at('2026-11-02T15:00:00Z') === 'week 2026-10-26 today,month 2026-10', 'the weeks the clocks change');
  ok(R.recapSpan('week', '2026-12-22') === null && R.recapSpan('month', '2026-13') === null && R.recapSpan('year', '2026') === null, 'only real weeks and months');
  ok(R.recapSpan('week', '2026-12-14').title === 'Dec 14 to 20' && R.recapSpan('week', '2026-11-30').title === 'Nov 30 to Dec 6' && R.recapSpan('month', '2026-12').title === 'December 2026', 'their names');

  // Late Sunday belongs to the week, just after midnight doesn't.
  const edge = [G('a', '2026-12-28T05:50:00Z', ['Pat'], ['Lee'], 11, 3), G('b', '2026-12-28T06:10:00Z', ['Pat'], ['Lee'], 11, 3), G('c', '2026-12-20T18:00:00Z', ['Pat'], ['Lee'], 11, 3)];
  const cut = R.recapGames(edge, 'week', '2026-12-21', TZ);
  ok(cut.now.map((g) => g.GameId).join() === 'a' && cut.was.map((g) => g.GameId).join() === 'c', 'cut at the league’s midnight');

  // ---- One player's week, by hand ----
  const mon = (d, h) => `2026-12-${d}T${h}:00:00Z`;
  const few = [
    G('w0', mon(15, 23), ['Pat', 'Kim'], ['Lee', 'Sam'], 5, 11), G('w1', mon(16, 23), ['Pat', 'Kim'], ['Lee', 'Sam'], 11, 9), G('w2', mon(17, 23), ['Pat', 'Kim'], ['Lee', 'Sam'], 4, 11),
    G('w3', mon(21, 23), ['Pat', 'Kim'], ['Lee', 'Sam'], 11, 4), G('w4', mon(23, 20), ['Pat', 'Lee'], ['Kim', 'Sam'], 11, 6), G('w5', mon(23, 21), ['Pat', 'Sam'], ['Kim', 'Lee'], 9, 11), G('w6', mon(23, 22), ['Pat', 'Kim'], ['Lee', 'Sam'], 11, 8),
  ];
  const week = R.buildRecap(R.recapGames(few, 'week', '2026-12-21', TZ), {}, 'Tiny');
  const card = (cards, key) => cards.find((c) => c.key === key);
  const pat = week.stories.Pat;
  ok(week.games === 4 && week.players.length === 4 && week.players.find((p) => p.name === 'Pat').wins === 3, 'who played');
  ok(card(pat, 'games').head === '4 games\n3–1 and +13' && card(pat, 'games').days.map((d) => d.results.join('')).join('|') === 'W||WLW||||', 'a ball per game on its day', card(pat, 'games'));
  ok(card(pat, 'change').head === '75% won\nUp from 33%', 'next to the week before', card(pat, 'change').head);
  ok(card(week.stories.Lee, 'change').rows.map((r) => `${r.wasText}>${r.nowText}`).join() === '3>4,2>2,67%>50%,31>34', 'the numbers behind it', card(week.stories.Lee, 'change').rows);
  ok(card(week.league, 'title').name === 'Dec 21–27' && card(week.league, 'busiest').head === '3 games on Wednesday' && card(week.league, 'change').head === '1 more game\nthan the week before', 'the league’s week');
  ok(pat[pat.length - 1].kicker === 'That was your week', 'the end');
  const first = R.buildRecap(R.recapGames(few.slice(3), 'week', '2026-12-21', TZ), {}, 'Tiny');
  ok(!card(first.stories.Pat, 'change') && !card(first.league, 'change'), 'nothing to compare with: no such card');
  ok(R.buildRecap(R.recapGames(few, 'month', '2026-10', TZ), {}, 'Tiny') === null, 'no games: no recap');

  // ---- Every card of every week and month of the made-up league ----
  let seed = 11;
  const random = () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const logs = {};
  const games = all.map((g, i) => {
    const out = { ...g, Date: new Date(Date.parse(g.Date + 'Z') + 5 * 3600000).toISOString() };
    ['A1', 'A2', 'B1', 'B2'].forEach((k) => { out['EloDelta' + k] = Math.round((random() - 0.5) * 24); });
    if (i % 2) { // scored live
      const sideA = [g.SideA_Player1, g.SideA_Player2].filter(Boolean);
      const sideB = [g.SideB_Player1, g.SideB_Player2].filter(Boolean);
      const setup = { format: g.Format, sideA, sideB, firstServingSide: 'A', target: 11, startedAt: 0 };
      const events = [];
      let s = liveReplay(setup, events);
      while (!s.over) { events.push({ at: events.length * 12000, result: random() < 0.46 ? 'Point' : 'Fault' }); s = liveReplay(setup, events); }
      Object.assign(out, { ScoreA: s.scores.A, ScoreB: s.scores.B, Winner: s.winner, RallyCount: s.rallies.length, DurationSec: s.elapsedSec });
      logs[g.GameId] = s.rallies.map((r) => ({ ServingSide: r.servingSide, Server: r.server, Result: r.result, ElapsedSec: r.elapsedSec }));
    }
    return out;
  });
  const words = (html) => html.replace(/<[^>]*>/g, '\n').replace(/&amp;/g, '&').replace(/&#39;/g, '’').replace(/&(lt|gt|quot);/g, '');
  const punctuated = (text) => /[.,:;!?…—]/.test(text.replace(/(\d)[.,:](?=\d)/g, '$1'));
  const kinds = {};
  let drawn = 0;
  const spans = [['month', '2026-08'], ['month', '2026-09'], ['month', '2026-10'], ['month', '2026-11']];
  for (let d = Date.parse('2026-08-17T00:00:00Z'); d < Date.parse('2026-11-16T00:00:00Z'); d += 7 * 86400000) spans.push(['week', new Date(d).toISOString().slice(0, 10)]);
  for (const [kind, key] of spans) {
    const recap = R.buildRecap(R.recapGames(games, kind, key, TZ), logs, 'Tiny');
    if (!recap) continue;
    ok(JSON.stringify(recap).length < 200000, `${kind} ${key} stays small`, JSON.stringify(recap).length);
    ok(Object.keys(recap.stories).length === recap.players.length && recap.players.every((p) => p.games === p.wins + p.losses && C.WR_ICONS[p.nick.icon]), `${kind} ${key}: a story and a nickname for everyone`);
    [null, ...recap.players.map((p) => p.name)].forEach((who) => {
      // Through JSON, the way it's kept and sent.
      const cards = JSON.parse(JSON.stringify(who ? recap.stories[who] : recap.league));
      ok(new Set(cards.map((c) => c.key)).size === cards.length && cards[0].kind === 'title' && cards[cards.length - 1].kind === 'end' && cards.length >= 5 && cards.length <= 15, `${kind} ${key} ${who}: cards in order`, cards.map((c) => c.key));
      cards.forEach((c, i) => {
        const html = C.wrCard(c, i, cards.length, C.WR_LEAGUE_TONE, '');
        assert.ok(!/undefined|NaN|null|Infinity|Invalid/.test(html), `${who || 'league'} ${key} ${c.key}: ${html.slice(0, 200)}`);
        assert.ok(!punctuated(words(html)), `${who || 'league'} ${key} ${c.key} has punctuation: ${words(html).replace(/\n+/g, ' | ')}`);
        kinds[c.kind] = (kinds[c.kind] || 0) + 1;
        drawn += 1;
      });
    });
  }
  ok(drawn > 800 && ['days', 'calendar', 'change', 'tape', 'net', 'path', 'shift', 'rings', 'columns'].every((k) => kinds[k] > 0), 'every picture turned up', { drawn, kinds });
  // The numbers agree with the engine: a month is its games, no more, no fewer.
  const oct = R.buildRecap(R.recapGames(games, 'month', '2026-10', TZ), {}, 'Tiny');
  ok(oct.games === games.filter((g) => W.wrappedWallClock([g])[0].Date.startsWith('2026-10')).length && oct.players.reduce((n, p) => n + p.games, 0) === games.filter((g) => W.wrappedWallClock([g])[0].Date.startsWith('2026-10')).reduce((n, g) => n + [g.SideA_Player1, g.SideA_Player2, g.SideB_Player1, g.SideB_Player2].filter(Boolean).length, 0), 'October adds up');
  // Names are text, never HTML.
  const evil = R.buildRecap(R.recapGames(['x', 'y', 'z'].map((id) => G(id, mon(22, 20), ['<img src=x onerror=1>'], ['Pat'], 11, 9)), 'week', '2026-12-21', TZ), {}, '<b>');
  Object.values(evil.stories).concat([evil.league]).forEach((cards) => cards.forEach((c, i) => assert.ok(!/<img|<b>T/.test(C.wrCard(c, i, 9, C.WR_LEAGUE_TONE, '')))));

  // ---- The mark: only the games count, not the small rating nudges ----
  const mark = (list) => R.recapMark(R.recapGames(list, 'week', '2026-12-21', TZ));
  ok(mark(few) === mark(few.map((g) => ({ ...g, EloDeltaA1: 9 }))), 'a rating nudge changes nothing');
  ok(new Set([mark(few), mark(few.slice(0, 6)), mark(few.map((g) => (g.GameId === 'w4' ? { ...g, ScoreB: 7 } : g))), mark(few.slice(1))]).size === 4, 'a fixed, removed or added game does');

  // ---- The notice ----
  const said = [R.recapMessage([{ kind: 'week', key: '2026-12-21', games: 24 }]), R.recapMessage([{ kind: 'month', key: '2026-12', games: 1 }]), R.recapMessage([{ kind: 'week', key: '2027-01-25', games: 9 }, { kind: 'month', key: '2027-01', games: 31 }])];
  ok(said.map((m) => m.title).join('|') === 'Your week is wrapped|December is wrapped|January is wrapped', 'titles');
  ok(said.map((m) => m.body).join('|') === 'The league played 24 games last week and your recap is ready|The league played 1 game in December and your recap is ready|The league played 31 games in January and your recaps of the month and last week are ready', 'they read like a sentence', said.map((m) => m.body));
  ok(said.every((m) => m.kind === 'recaps' && !/[.!:\n]/.test(m.title + m.body)) && said.map((m) => m.url).join() === 'wrapped.html?week=2026-12-21,wrapped.html?month=2026-12,wrapped.html?month=2027-01', 'and open the recap');

  // ---- The league function: plans, privacy, once only ----
  const { createHandler } = await import(path.join(ROOT, 'handler.js'));
  const { createMemoryStore } = await import(path.join(ROOT, 'store-memory.js'));
  const { createPlatform } = await import(path.join(ROOT, 'platform.js'));
  const { createMemoryPlatformStore } = await import(path.join(ROOT, 'platform-memory.js'));
  let clock = Date.parse('2026-12-28T15:02:00Z'); // Monday, 9:02 AM Central
  const now = () => new Date(clock);
  const users = [];
  const auth = { async getUser(token) { const u = users.find((x) => x.token === token); return u ? { id: u.id, email: u.email } : null; } };
  const stores = {};
  const handlers = {};
  const env = { ADMIN_PASSCODE: 'admin-test-only', SCORER_PASSCODE: 'scorer-test-only' };
  const storeFor = (slug) => stores[slug] || (stores[slug] = createMemoryStore({ now: () => clock }));
  const leagueHandler = (slug) => handlers[slug] || (handlers[slug] = createHandler({ store: storeFor(slug), env, now, sleep: async () => {}, auth }));
  const store = createMemoryPlatformStore({ storeFor, users: () => users, now });
  const told = [];
  let pushDown = false;
  const handle = createPlatform({ store, leagueHandler, auth, now, notifyLeague: async (slug, m) => { told.push({ slug, ...m }); if (pushDown) throw new Error('push is down'); return { sent: 2 }; } });
  const post = (body) => handle({ method: 'POST', body: JSON.stringify(body), client: '203.0.113.9' });
  const get = (params, session) => handle({ method: 'GET', params, session });
  const run = (league) => { store.db.jobTokens.t = 'recaps'; return post({ action: 'runJob', token: 't', league }); };
  async function person(name, plan) {
    const u = { id: '00000000-0000-4000-8000-' + String(users.length + 1).padStart(12, '0'), email: name.toLowerCase().replace(' ', '.') + '@example.com', token: 'tok-' + users.length };
    users.push(u);
    await store.saveAccount(u.id, { label: name, compPlan: plan, settledPlan: plan, trialStartedAt: '2026-01-01T00:00:00Z', trialEndsAt: '2026-01-15T00:00:00Z' });
    return u;
  }
  const opal = await person('Opal Operator', 'club');
  const pia = await person('Pia Pro', 'pro');
  const lee = await person('Lee Lite', 'lite');
  const fw = store.seedLeague({ slug: 'freightwise', name: 'Test Founders', isPublic: true, compPlan: 'club', ownerUserId: opal.id });
  await store.addMembership(fw.id, opal.id, 'owner');
  const names = ['Avery Test', 'Blake Test', 'Casey Test', 'Drew Test'];
  async function league(who, name, slug) {
    ok(!err(await post({ action: 'createLeague', session: who.token, name, slug })), 'make ' + slug);
    for (const n of names) await post({ action: 'addPlayer', league: slug, session: who.token, name: n });
  }
  await league(pia, 'Pro Test', 'pro-test');
  await league(lee, 'Lite Test', 'lite-test');
  for (const n of names) await post({ action: 'addPlayer', passcode: env.ADMIN_PASSCODE, name: n });
  let id = 0;
  const log = async (cred, date, b) => {
    id += 1;
    const res = await post({ action: 'logGame', ...cred, date, requestId: 'req-' + id, format: 'Doubles', sideAPlayers: names.slice(0, 2), sideBPlayers: names.slice(2), scoreA: 11, scoreB: b });
    ok(!err(res), 'log', err(res));
    return res.game.GameId;
  };
  const pro = { league: 'pro-test', session: pia.token };
  const lite = { league: 'lite-test', session: lee.token };
  const founders = { passcode: env.ADMIN_PASSCODE };
  for (const cred of [pro, lite]) for (const h of [22, 23]) await log(cred, `2026-12-22T${h}:00:00Z`, h - 15);
  ok((await run('pro-test')).built.length === 0 && told.length === 0, 'two games are too few');
  const third = await log(pro, '2026-12-28T05:30:00Z', 9); // Sunday 11:30 PM
  await log(lite, '2026-12-23T22:00:00Z', 9);
  let res = await run('pro-test');
  ok(res.built.join() === 'week 2026-12-21' && res.sent === 2 && told.length === 1 && told[0].slug === 'pro-test' && told[0].url === 'wrapped.html?week=2026-12-21', 'three: built, and everyone told', res);
  ok((await run('pro-test')).built.length === 0 && told.length === 1, 'the next hour: nothing more');
  ok((await run('lite-test')).built.length === 0 && (await get({ action: 'getRecaps', league: 'lite-test' }, lee.token)).on === false, 'Lite has none');
  ok(/isn’t open/.test(err(await post({ action: 'runJob', token: 'guess', league: 'pro-test' }))), 'nobody else can run the job');
  ok(/doesn’t exist/.test(err(await run('no-such-league'))), 'or for a league that isn’t there');

  ok(/private/.test(err(await get({ action: 'getRecaps', league: 'pro-test' }))) && /private/.test(err(await get({ action: 'getRecap', league: 'pro-test', kind: 'week', key: '2026-12-21' }))), 'a private league’s recaps stay private');
  const list = await get({ action: 'getRecaps', league: 'pro-test' }, pia.token);
  ok(list.on && list.recaps.length === 1 && list.recaps[0].games === 3 && !('data' in list.recaps[0]), 'the list is light');
  const read = async (who = pia, L = 'pro-test') => (await get({ action: 'getRecap', league: L, kind: 'week', key: '2026-12-21' }, who.token)).recap;
  ok((await read()).games === 3, 'the recap');
  for (const q of [{ kind: 'week', key: '2026-12-14' }, { kind: 'week', key: 'nope' }, { kind: 'year', key: '2026' }, {}]) ok((await get({ action: 'getRecap', league: 'pro-test', ...q }, pia.token)).recap === null, 'nothing there', q);

  await post({ action: 'editGame', ...pro, gameId: third, date: '2026-12-28T05:30:00Z', format: 'Doubles', sideAPlayers: names.slice(0, 2), sideBPlayers: names.slice(2), scoreA: 3, scoreB: 11 });
  ok((await read()).players.find((p) => p.name === 'Casey Test').wins === 1, 'a score fixed later is in the recap');
  await post({ action: 'deleteGame', ...pro, gameId: third });
  ok((await read()).games === 2 && told.length === 1, 'and so is a removed game, with no second notice');

  // Built late: it shows, but nobody is told.
  await store.saveAccount(lee.id, { compPlan: 'pro' });
  clock = Date.parse('2026-12-30T17:00:00Z');
  res = await run('lite-test');
  ok(res.built.join() === 'week 2026-12-21' && res.sent === 0 && told.length === 1, 'an upgrade on Wednesday: last week is there, quietly', res);
  // A downgrade keeps what's built and stops the rest.
  await store.saveAccount(lee.id, { compPlan: 'lite' });
  clock = Date.parse('2027-01-01T15:02:00Z');
  ok((await run('lite-test')).built.length === 0 && (await read(lee, 'lite-test')).games === 3, 'back on Lite: the old one opens, no new one');

  // The 1st of the month, and a push service that's down.
  for (const h of [20, 21, 22]) await log(founders, `2026-12-08T${h}:00:00Z`, h - 14);
  pushDown = true;
  res = await run('freightwise');
  ok(res.ok && res.built.join() === 'month 2026-12' && told[1].title === 'December is wrapped', 'December comes out on the 1st, even when notices fail', res);
  ok((await get({ action: 'getRecap', kind: 'month', key: '2026-12' })).recap.games === 3, 'FreightWise is public: anyone can open it');
  pushDown = false;
  for (const h of [20, 21, 22]) await log(founders, `2026-12-22T${h}:00:00Z`, h - 14);
  res = await run('freightwise');
  ok(res.built.join() === 'week 2026-12-21' && res.sent === 0 && (await get({ action: 'getRecaps' })).recaps.map((r) => r.kind + ' ' + r.key).join() === 'month 2026-12,week 2026-12-21', 'newest first: December ended after that week', res);
  // An archived league gets no new ones.
  for (const h of [20, 21, 22]) await log(pro, `2027-01-05T${h}:00:00Z`, h - 14);
  await post({ action: 'archiveLeague', ...pro });
  clock = Date.parse('2027-01-11T15:02:00Z');
  ok((await run('pro-test')).built.length === 0 && (await read()).games === 2, 'archived: the old ones stay, new ones stop');

  console.log(`PASS recaps: ${checks} checks, ${drawn} cards drawn`);
})().catch((e) => { console.error(e); process.exit(1); });
