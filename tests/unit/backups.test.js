// Backups hold everything (Phase 25). Reads the migrations: every table in
// the league schema is either in take_snapshot() or on the short list of
// tables left out on purpose, and whatever a snapshot holds for one league,
// restore_league() puts back. A new table that nobody thought about fails
// here, which is how polls and handover offers went missing before.
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const DIR = path.join(__dirname, '..', '..', 'supabase', 'migrations');
const sql = fs.readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort().map((f) => fs.readFileSync(path.join(DIR, f), 'utf8')).join('\n');
let checks = 0;
const ok = (cond, what) => { assert.ok(cond, what); checks += 1; };

// Gone in hours or days, made again by the migrations or the function, or
// the backups themselves.
const LEFT_OUT = ['live_games', 'request_results', 'passcode_tries', 'job_tokens', 'plan_limits', 'app_text', 'snapshots'];
// In the backup, but not one league's: accounts and app-wide things.
const NOT_ONE_LEAGUE = ['accounts', 'usernames', 'app_flags', 'profiles'];

const tables = [...new Set([...sql.matchAll(/create table (?:if not exists )?league\.(\w+)/g)].map((m) => m[1]))];
const dropped = [...sql.matchAll(/drop table (?:if exists )?league\.(\w+)/g)].map((m) => m[1]);
const now = tables.filter((t) => !dropped.includes(t));
ok(now.length > 20, 'found the tables: ' + now.length);

const lastOf = (name) => {
  const all = [...sql.matchAll(new RegExp('create (?:or replace )?function league\\.' + name + '\\([\\s\\S]*?\\n\\$\\$;', 'g'))];
  return all[all.length - 1][0];
};
const snapshot = lastOf('take_snapshot');
const saved = [...snapshot.matchAll(/'(\w+)',\s*\(select [\s\S]*?from (?:league|public)\.(\w+) t\)/g)];
ok(saved.length > 15 && saved.every((m) => m[1] === m[2]), 'each part of a backup is named for its table');
const inBackup = saved.map((m) => m[1]);

for (const t of now) ok(inBackup.includes(t) !== LEFT_OUT.includes(t), `league.${t} is either in the nightly backup or left out on purpose (LEFT_OUT here, and SUPABASE.txt part 13)`);
for (const t of LEFT_OUT) ok(now.includes(t), t + ' is still a table');
for (const t of ['polls', 'poll_votes', 'handovers']) ok(inBackup.includes(t), t + ' is backed up');
ok(!snapshot.includes('auth.'), 'no sign-in secrets in a backup');

const restore = lastOf('restore_league');
for (const t of inBackup.filter((x) => !NOT_ONE_LEAGUE.includes(x))) ok(new RegExp('insert into league\\.' + t + '\\b').test(restore), 'restore_league puts back ' + t);
ok(/There is a league at % already/.test(restore), 'and never writes over a league that’s there');

// The founding league can't be closed or removed by any path in the database.
ok(/check \(slug <> 'freightwise' or \(archived_at is null and deleted_at is null\)\)/.test(sql), 'the founding league stays open');
ok(/before delete on league\.leagues/.test(sql) && /old\.slug = 'freightwise' or old\.deleted_at is null/.test(lastOf('leagues_check_delete')), 'and no league row goes unless its owner deleted it');
ok(/slug <> 'freightwise'/.test(lastOf('tidy_up')), 'the nightly tidy-up skips it too');

console.log(`PASS backups: ${checks} checks`);
