#!/usr/bin/env node
// SW07: actual Visor + CDC/1 + independent Port-owned ZPS stores.
// This is a controlled research experiment, not a global or physical isolation proof.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { startVisor, openIdentity, request } from '../src/visor/plane.mjs';
import { prepareCdcState } from '../src/tesseract-cdc-delta.mjs';
import { DurablePortChunkStore } from '../src/zps-durable-cas.mjs';

const script = fileURLToPath(import.meta.url);
const bytes = 1024 * 1024;
const modes = ['preknown','blind','cold'];
const digest = b => createHash('sha256').update(b).digest('hex');
function baseState(trial) {
  const out = Buffer.alloc(bytes);
  for(let i=0;i<bytes;i+=32) createHash('sha256').update('SW07 shared rule v1:'+trial+':'+i).digest().copy(out,i);
  return out;
}
async function worker([role, root, portText, peer, afterText, mode, trialText]) {
  assert.ok(['A','B'].includes(role) && modes.includes(mode));
  const port=Number(portText), after=Number(afterText), trial=Number(trialText);
  const identity=openIdentity(join(root,'identity'));
  const key=randomBytes(32);
  let store;
  try {
    store=await DurablePortChunkStore.open({directory:join(root,'vault-'+trial),portId:identity.id,encryptionKey:key});
    const base=baseState(trial);
    const known=prepareCdcState(base);
    if(role==='A') {
      let input=Buffer.from(base);
      if(mode==='blind') randomBytes(32).copy(input,0);
      if(mode==='cold') input=randomBytes(bytes);
      const prepared=prepareCdcState(input);
      await store.importPrepared(prepared);
      const restored=await store.readPublishedState(prepared.manifest.sha256);
      assert.ok(restored && restored.equals(input));
      const event=await request(identity,port,'collapse-observed',{destination:peer});
      return {pid:process.pid,eventId:event.eventId,revision:event.revision,sha256:digest(restored),bytes:restored.length,sourceLocalExact:true};
    }
    if(mode!=='cold') await store.importPrepared(known);
    const before=await store.usage();
    const deadline=Date.now()+30000;
    let cursor=after,event;
    while(Date.now()<deadline && !event) {
      const page=await request(identity,port,'events',{after:cursor});
      for(const item of page.events) {
        assert.deepEqual(Object.keys(item).sort(),['destination','eventId','revision','source']);
        cursor=Math.max(cursor,item.revision);
        if(item.source===peer && item.destination===identity.id) {event=item;break;}
      }
      if(!event) await delay(25);
    }
    assert.ok(event,'No scoped collapse event received');
    // This identifier is derived locally from the preinstalled rule, NOT received
    // from A, Visor, the coordinator, or any shared vault.
    const out=await store.readPublishedState(known.manifest.sha256);
    return {pid:process.pid,eventId:event.eventId,revision:event.revision,sha256:out?digest(out):null,bytes:out?.length??0,localChunksBefore:before.chunks,targetHashReceived:false};
  } finally {store?.close();key.fill(0);}
}
function launch(args,root) {
  const child=spawn(process.execPath,[script,'--worker',...args.map(String)],{
    cwd:root,env:{PATH:process.env.PATH??'',HOME:root,TMPDIR:root,NODE_OPTIONS:''},
    stdio:['ignore','pipe','pipe']
  });
  return new Promise((resolve,reject)=>{
    let stdout='',stderr='';
    const timer=setTimeout(()=>child.kill('SIGKILL'),45000);
    child.stdout.on('data',x=>stdout+=x);
    child.stderr.on('data',x=>stderr+=x);
    child.once('error',e=>{clearTimeout(timer);reject(e);});
    child.once('close',code=>{
      clearTimeout(timer);
      if(code!==0) return reject(new Error('Worker exit '+code+': '+stderr));
      try{resolve(JSON.parse(stdout));}catch(e){reject(e);}
    });
  });
}
async function experiment(rounds) {
  assert.ok(Number.isInteger(rounds)&&rounds>=1&&rounds<=20,'Rounds must be 1..20');
  const root=await mkdtemp(join(tmpdir(),'sdpn-sw07-'));
  const aRoot=join(root,'a'),bRoot=join(root,'b'),cRoot=join(root,'observer');
  let visor;
  try {
    for(const p of [aRoot,bRoot,cRoot]) await mkdir(p,{mode:0o700});
    visor=await startVisor({stateDir:join(root,'world'),port:0});
    const port=visor.port;
    const [a,b,c]=[aRoot,bRoot,cRoot].map(p=>openIdentity(join(p,'identity')));
    for(const identity of [a,b,c]) await request(identity,port,'install');
    for(const identity of [a,b,c]) {
      const view=await request(identity,port,'observe',{after:0});
      assert.equal(view.peers.length,2);
      assert.ok(view.peers.every(p=>Object.keys(p).sort().join(',')==='portId,presence'));
    }
    const results=[];
    let trial=0;
    for(const mode of modes) for(let i=0;i<rounds;i++) {
      trial++;
      const {revision}=await request(c,port,'health');
      const pair=await Promise.allSettled([
        launch(['B',bRoot,port,a.id,revision,mode,trial],bRoot),
        launch(['A',aRoot,port,b.id,revision,mode,trial],aRoot)
      ]);
      for(const p of pair) if(p.status==='rejected') throw p.reason;
      const [B,A]=pair.map(p=>p.value);
      assert.notEqual(A.pid,B.pid);
      assert.equal(A.eventId,B.eventId);
      assert.equal(A.revision,B.revision);
      assert.equal((await request(c,port,'events',{after:revision})).events.length,0);
      const exact=A.sha256===B.sha256&&A.bytes===B.bytes;
      assert.equal(exact,mode==='preknown');
      if(mode==='cold') assert.equal(B.sha256,null);
      results.push({trial,mode,exact,source:A,destination:B,unaddressedObserverReceivedEvent:false});
    }
    return {schema:'kindred.sdpn.visor.sw07.v1',classification:'SAME_HOST_EVENT_TRIGGERED_INDEPENDENT_LOCAL_STATE_CONTROL',roundsPerMode:rounds,summary:Object.fromEntries(modes.map(mode=>[mode,{trials:rounds,exact:results.filter(r=>r.mode===mode&&r.exact).length}])),separateWorkerProcesses:true,separatePortVaults:true,independentEphemeralVaultKeys:true,sharedVault:false,sourceObjectReferenceSuppliedToDestination:false,applicationPayloadForwardedByVisor:false,controlMetadataCommunication:true,physicalTrafficMeasured:false,hardenedIsolationVerified:false,canonicalCSharpEngineIntegrated:false,auxiliaryIntegrated:false,visibilityOnlyNovelStateVerified:false,comparison:'SHA-256 and byte length; source local reconstruction also byte-compared',results};
  } finally {if(visor) await visor.close();await rm(root,{recursive:true,force:true});}
}
if(process.argv[2]==='--worker') console.log(JSON.stringify(await worker(process.argv.slice(3))));
else console.log(JSON.stringify(await experiment(Number(process.argv[2]??3)),null,2));
