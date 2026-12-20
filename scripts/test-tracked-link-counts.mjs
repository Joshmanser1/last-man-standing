import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
try {
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create table public.leagues (join_code text, deleted_at timestamptz, status text);
    create table public.league_tracking_links (slug text primary key, active boolean not null, join_code text not null);`);
  await db.exec(await readFile('sql/2026-12-20-tracked-link-request-counts.sql', 'utf8'));
  await db.exec("insert into public.leagues values ('T44LMS',null,'upcoming'),('CLOSED',null,'completed'),('DELETED',now(),'active'),('DUPLICATE',null,'active'),('DUPLICATE',null,'active'); insert into public.league_tracking_links (slug,active,join_code) values ('the44v2',true,'T44LMS'),('the44v2-personal',true,'T44LMS'),('inactive',false,'T44LMS'),('closed',true,'CLOSED'),('deleted',true,'DELETED'),('missing',true,'MISSING'),('duplicate',true,'DUPLICATE')");
  for (const slug of ['the44v2', 'the44v2', 'the44v2-personal', 'inactive', 'unknown', 'closed', 'deleted', 'missing', 'duplicate']) {
    await db.query('select public.record_league_tracking_redirect($1)', [slug]);
  }
  const { rows } = await db.query('select slug, redirect_request_count::int as count from public.league_tracking_links order by slug');
  assert.deepEqual(rows, [{slug:'closed',count:1},{slug:'deleted',count:0},{slug:'duplicate',count:0},{slug:'inactive',count:0},{slug:'missing',count:0},{slug:'the44v2',count:2},{slug:'the44v2-personal',count:1}]);
  await Promise.all(Array.from({length: 20}, () => db.query('select public.record_league_tracking_redirect($1)', ['the44v2'])));
  assert.equal((await db.query("select redirect_request_count::int as count from public.league_tracking_links where slug='the44v2'")).rows[0].count, 22);
  await db.exec("update public.league_tracking_links set active=false where slug='the44v2'");
  await db.query('select public.record_league_tracking_redirect($1)', ['the44v2']);
  assert.equal((await db.query("select redirect_request_count::int as count from public.league_tracking_links where slug='the44v2'")).rows[0].count, 22, 'revocation prevents further counts');
  const permissions = await db.query("select has_function_privilege('anon', 'public.record_league_tracking_redirect(text)', 'execute') as anon, has_function_privilege('authenticated', 'public.record_league_tracking_redirect(text)', 'execute') as authenticated, has_function_privilege('service_role', 'public.record_league_tracking_redirect(text)', 'execute') as service");
  assert.deepEqual(permissions.rows[0], {anon:false, authenticated:false, service:true});
} finally { await db.close(); }

let counts = [], failCount = false, stallCount = false, lastSignal;
const client = {
  from() { let slug; const q = {select(){return q;},eq(k,v){if(k==='slug') slug=v;return q;},async maybeSingle(){return {data:slug==='the44v2'||slug==='the44v2-personal'?{join_code:'T44LMS'}:null,error:null};}};return q; },
  rpc(name,args) { assert.equal(name,'record_league_tracking_redirect'); counts.push(args); return { abortSignal(signal) { lastSignal = signal; return stallCount ? new Promise(() => {}) : Promise.resolve({error:failCount?{message:'unavailable'}:null}); } }; }
};
const result = await build({entryPoints:['api/join-league.ts'],bundle:true,write:false,platform:'node',format:'cjs',external:['@supabase/supabase-js'],logLevel:'silent'});
const module = {exports:{}};
new Function('require','module','exports',result.outputFiles[0].text)(()=>({createClient:()=>client}),module,module.exports);
Object.assign(process.env,{SUPABASE_URL:'https://unused.invalid',SUPABASE_SERVICE_ROLE_KEY:'test-only'});
async function redirect(slug) { let location; const res={statusCode:0,setHeader(k,v){if(k==='Location')location=v;},end(){}}; await module.exports.default({method:'GET',headers:{},query:{tracking_slug:slug}},res); return {status:res.statusCode,location}; }
for (const slug of ['the44v2','the44v2-personal']) assert.deepEqual(await redirect(slug),{status:302,location:'/private/join?code=T44LMS'});
assert.deepEqual(counts,[{p_slug:'the44v2'},{p_slug:'the44v2-personal'}]);
await redirect('invalid!'); await redirect('unknown'); assert.equal(counts.length,2);
failCount=true;assert.deepEqual(await redirect('the44v2'),{status:302,location:'/private/join?code=T44LMS'});
failCount=false;stallCount=true;
const before = counts.length, started = Date.now();
assert.deepEqual(await redirect('the44v2-personal'),{status:302,location:'/private/join?code=T44LMS'});
assert.ok(Date.now()-started < 2000, 'stalled RPC must not hold the redirect');
assert.equal(counts.length, before + 1, 'timeout must not retry an uncertain count');
assert.equal(lastSignal.aborted, true);
console.log('PASS: aggregate request counts, permissions, both redirects and fail-open handling');
