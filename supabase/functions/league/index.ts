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
import { createPushSender } from './push.js';

const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 4, idle_timeout: 20, connect_timeout: 10 });
const store = createPgStore(sql, Deno.env.get('LEAGUE_SLUG') || 'freightwise');
const auth = createSupabaseAuth({
  url: Deno.env.get('SUPABASE_URL'),
  anonKey: Deno.env.get('SUPABASE_ANON_KEY'),
  serviceKey: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),
});
// Phase 18d: push notices go out after the answer, in the background.
const sendPush = createPushSender({ store, env: (k: string) => Deno.env.get(k) });
const notify = (message: unknown) => {
  const job = sendPush(message).catch((err: unknown) => console.error(err instanceof Error ? err.message : 'push error'));
  // @ts-ignore EdgeRuntime is the Supabase Edge runtime's global
  if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(job);
};
const handle = createHandler({ store, env: (k: string) => Deno.env.get(k), auth, notify });

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'content-type, authorization, apikey, x-client-info',
  'Access-Control-Max-Age': '86400',
};

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  let result: unknown;
  try {
    if (req.method === 'GET') {
      const params = Object.fromEntries(new URL(req.url).searchParams.entries());
      result = await handle({ method: 'GET', params });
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
