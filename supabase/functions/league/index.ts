// FreightWise Pickleballers league backend on Supabase (Phase 10).
// Replaces the Apps Script web app with the same requests and answers:
//   GET  <function URL>?action=getLeaderboard
//   POST <function URL>  body {"action":"logGame","passcode":"...",...}
// No sign-in header is needed (verify_jwt is off): like Code.gs, reads are
// public and every write checks the admin or scorekeeper passcode, which live
// in this function's secrets (ADMIN_PASSCODE, SCORER_PASSCODE).
import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import postgres from 'npm:postgres@3.4.5';
import { createHandler } from './handler.js';
import { createPgStore } from './store-pg.js';

const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 4, idle_timeout: 20, connect_timeout: 10 });
const store = createPgStore(sql, Deno.env.get('LEAGUE_SLUG') || 'freightwise');
const handle = createHandler({ store, env: (k: string) => Deno.env.get(k) });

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
      result = await handle({ method: 'POST', body: await req.text() });
    } else {
      result = { error: 'Use GET or POST' };
    }
  } catch (err) {
    console.error(err);
    result = { error: 'The league server hit a problem. Try again in a moment.' };
  }
  return new Response(JSON.stringify(result), {
    headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
});
