import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { webcrypto } from 'node:crypto';
if (!globalThis.crypto) globalThis.crypto = webcrypto;
const bundle = await build({entryPoints:['server/tickLifecycle.ts'],bundle:true,write:false,platform:'node',format:'cjs',logLevel:'silent'});
const mod = {exports:{}};
new Function('module','exports',bundle.outputFiles[0].text)(mod,mod.exports);
const {createFplRequestCache,runLeagueLifecycle} = mod.exports;
const originalFetch = globalThis.fetch;
let calls, finished, fail;
const bootstrap = {teams:[{id:1,short_name:'AAA'},{id:2,short_name:'BBB'}],events:[{id:2,deadline_time:'2030-01-01T00:00:00Z'}]};
function database() {
  const writes=[]; const finalized=[];
  return {writes,finalized, async rpc(_,args){finalized.push(args);return {data:args.p_finalize?{survivors:2}:{locked:true},error:null};},
    from(table){let mode='', value, filters={}; const q={
      insert(v){mode='insert';value=v;return q;},update(v){mode='update';value=v;return q;},upsert(v){mode='upsert';value=v;return q;},
      select(){return q;},eq(k,v){filters[k]=v;return q;},single(){return q;},maybeSingle(){return q;},
      then(resolve){let data=null;
        if(mode==='insert'||mode==='update'||mode==='upsert') writes.push({table,mode,value,filters});
        if(table==='tick_runs'&&mode==='insert') data={id:'run'};
        if(table==='rounds'&&!mode) data=filters.round_number===1?{id:`round-${filters.league_id}`,status:'locked',round_number:1}:null;
        if(table==='teams') data=[{id:`${filters.league_id}-a`,code:'AAA'},{id:`${filters.league_id}-b`,code:'BBB'}];
        if(table==='fixtures'&&!mode) data=[{result:'home_win',winning_team_id:'a'}];
        if(table==='leagues'&&mode==='update') data=[{id:filters.id}];
        return Promise.resolve({data,error:null}).then(resolve);
      }};return q;}};
}
async function run(db,cache,id,actions=[]) {return runLeagueLifecycle({supabase:db,league:{id,status:'active',current_round:1,fpl_start_event:1},now:new Date('2029-01-01'),actions,fpl:cache});}
try {
 globalThis.fetch=async url=>{calls.push(url);if(fail) return {ok:false};return {ok:true,json:async()=>url.includes('bootstrap')?bootstrap:[{team_h:1,team_a:2,finished,team_h_score:1,team_a_score:0}]};};
 calls=[];finished=true;fail=false;let db=database(), cache=createFplRequestCache();
 await run(db,cache,'a');await run(db,cache,'b');
 assert.equal(calls.length,2,'one bootstrap and one event fetch for both leagues, including advancement');
 assert.equal(db.writes.filter(w=>w.table==='fixtures'&&w.mode==='upsert').length,2,'each league updates fixtures');
 assert.equal(db.writes.filter(w=>w.table==='rounds'&&w.mode==='insert').length,2,'both leagues create next round');
 assert.equal(db.writes.filter(w=>w.table==='leagues'&&w.mode==='update').length,2,'both leagues advance');
 calls=[];finished=false;db=database();const actions=[];await run(db,createFplRequestCache(),'a',actions);
 assert.ok(actions.some(a=>a.step==='fixture_results_pending'));
 assert.equal(db.finalized.filter(a=>a.p_finalize).length,0,'postponed fixture prevents finalisation');
 assert.equal(db.writes.filter(w=>w.table==='leagues'&&w.mode==='update').length,0);
 calls=[];fail=true;db=database();await assert.rejects(run(db,createFplRequestCache(),'a'),/FPL fixtures unavailable/);
 fail=false;finished=true;await run(db,createFplRequestCache(),'a');
 assert.equal(calls.length,4,'new invocation retries both failed requests');
 console.log('FPL tick sharing regression tests passed');
} finally {globalThis.fetch=originalFetch;}
