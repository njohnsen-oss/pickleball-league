// FreightWise Pickleballers league backend on Supabase (Phase 10).
// Replaces the Apps Script web app with the same requests and answers:
//   GET  <function URL>?action=getLeaderboard
//   POST <function URL>  body {"action":"logGame","passcode":"...",...}
// No sign-in header is needed (verify_jwt is off): like Code.gs, reads are
// public and every write checks the admin or scorekeeper passcode, which live
// in this function's secrets (ADMIN_PASSCODE, SCORER_PASSCODE).
// Phase 17: players can also sign in with an emailed code; their sign-in
// rides in the request body as `session` (see auth-supabase.js).
import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import postgres from 'npm:postgres@3.4.5';
import { createHandler } from './handler.js';
import { createPgStore } from './store-pg.js';
import { createSupabaseAuth } from './auth-supabase.js';
import { createPersonSender, createPushSender } from './push.js';
import { createPlatform } from './platform.js';
import { createPgPlatformStore } from './platform-pg.js';

const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 4, idle_timeout: 20, connect_timeout: 10 });
// Phase 19: many leagues. A request with no league goes to this one.
const DEFAULT_SLUG = Deno.env.get('LEAGUE_SLUG') || 'freightwise';
const auth = createSupabaseAuth({
  url: Deno.env.get('SUPABASE_URL'),
  anonKey: Deno.env.get('SUPABASE_ANON_KEY'),
  serviceKey: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),
});
// One handler per league, made on first use (each one's store and push
// notices are that league's). Phase 18d: push notices go out after the
// answer, in the background.
const handlers = new Map();
const pushSenders = new Map();
function pushSenderFor(slug: string) {
  if (!pushSenders.has(slug)) pushSenders.set(slug, createPushSender({ store: createPgStore(sql, slug), env: (k: string) => Deno.env.get(k), slug }));
  return pushSenders.get(slug);
}
function leagueHandler(slug: string) {
  if (!handlers.has(slug)) {
    const store = createPgStore(sql, slug);
    const sendPush = pushSenderFor(slug);
    const notify = (message: unknown) => {
      const job = sendPush(message).catch((err: unknown) => console.error(err instanceof Error ? err.message : 'push error'));
      // @ts-ignore EdgeRuntime is the Supabase Edge runtime's global
      if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(job);
    };
    handlers.set(slug, createHandler({ store, env: (k: string) => Deno.env.get(k), auth, notify }));
  }
  return handlers.get(slug);
}
const platformStore = createPgPlatformStore(sql);
const handle = createPlatform({
  store: platformStore,
  leagueHandler,
  auth,
  defaultSlug: DEFAULT_SLUG,
  env: (k: string) => Deno.env.get(k),
  // Phase 20: a new "Who's playing?" poll waits for its notices, so the
  // owner sees how many phones were reached.
  notifyLeague: (slug: string, message: unknown) => pushSenderFor(slug)(message),
  // Phase 25: news for one person (a trial ending, a league offered to them).
  notifyPerson: createPersonSender({ phones: platformStore, env: (k: string) => Deno.env.get(k) }),
});
// Phase 25: the database's hourly job calls this function, so it needs to
// know where it is. Saved once; TEST and live each have their own.
const ownUrl = Deno.env.get('SUPABASE_URL');
if (ownUrl) {
  const saving = platformStore.rememberAddress(ownUrl + '/functions/v1/league').catch((err: unknown) => console.error(err instanceof Error ? err.message : 'address not saved'));
  // @ts-ignore EdgeRuntime is the Supabase Edge runtime's global
  if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(saving);
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'content-type, authorization, apikey, x-client-info, x-league-session',
  'Access-Control-Max-Age': '86400',
};

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  let result: unknown;
  try {
    if (req.method === 'GET') {
      const params = Object.fromEntries(new URL(req.url).searchParams.entries());
      // Phase 19: private leagues' reads carry the reader's sign-in in a
      // header (never in the address, which ends up in logs).
      const session = req.headers.get('x-league-session') || '';
      result = await handle({ method: 'GET', params, session });
    } else if (req.method === 'POST') {
      // The caller's network address, for the passcode try limit. Supabase
      // puts the real one first in x-forwarded-for.
      const forwarded = req.headers.get('x-forwarded-for') || '';
      const client = forwarded.split(',')[0].trim() || req.headers.get('x-real-ip') || 'unknown';
      result = await handle({ method: 'POST', body: await req.text(), client });
    } else {
      result = { error: 'Use GET or POST' };
    }
  } catch (err) {
    // Log only the message: an error object could carry request details.
    console.error(err instanceof Error ? err.message : 'league error');
    result = { error: 'The league server hit a problem. Try again in a moment.' };
  }
  return new Response(JSON.stringify(result), {
    headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
});
