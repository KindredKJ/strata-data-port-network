// SW06: event-triggered shared virtual-state control, NOT visibility-only transfer.
import assert from 'node:assert/strict';
import { randomBytes, createHash } from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { readFile, writeFile, mkdtemp, rename } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { openIdentity, request } from '../src/visor/plane.mjs';
import { verifyEnvelope, exactFields } from '../src/native-port-identity.mjs';

const script=fileURLToPath(import.meta.url);
const port=47831;
const home=process.env.HOME;
const ports=join(home,'.hyperouranios-ports');
const identity=n=>openIdentity(join(ports,'port-'+n));
const zps=resolve(process.env.ZPS_ROOT??join(home,'sdpn-zps-termux-v1'));
const engineCommit=execFileSync('git',['-C',zps,'rev-parse','HEAD'],{encoding:'utf8'}).trim();
assert.equal(engineCommit,'bb1185dd82b7491464a996d2472ba3dd0c7df923','Expected qualified Android ZPS commit');
assert.equal(execFileSync('git',['-C',zps,'status','--porcelain','--untracked-files=no'],{encoding:'utf8'}).trim(),'','Engine tracked files must be unchanged');
const load=p=>import(pathToFileURL(join(zps,p)).href);
const {DurablePortChunkStore}=await load('src/zps-durable-cas.mjs');
const {prepareCdcState}=await load('src/tesseract-cdc-delta.mjs');
const hash=b=>createHash('sha256').update(b).digest('hex');
const schema='kindred.sdpn.virtual-state-control.v1';
const [role,runArg,sourceArg]=process.argv.slice(2);
const json=async p=>JSON.parse(await readFile(p,'utf8'));
async function publish(path,value){
  const temp=path+'.tmp';
  await writeFile(temp,JSON.stringify(value),{flag:'wx',mode:0o600});
  await rename(temp,path);
}
async function maybeJson(p){
  try{return await json(p);}catch(e){if(e.code==='ENOENT')return undefined;throw e;}
}
const emit=x=>console.log(JSON.stringify(x));

if(role==='A'||role==='B'){
  const run=resolve(runArg);
  const key=Buffer.from(process.env.SW06_KEY??'','hex');
  assert.equal(key.length,32);
  delete process.env.SW06_KEY;
  const peer=JSON.parse(process.env.SW06_PEER);
  const mine=identity(role==='A'?1:2);
  const world=await request(mine,port,'health');
  assert.equal(world.worldId,process.env.SW06_WORLD);
  let store;
  try {
    if(role==='A'){
      const input=await readFile(sourceArg);
      assert.ok(input.length>0 && input.length<=4*1024*1024);
      const prepared=prepareCdcState(input);
      const start=performance.now();
      store=await DurablePortChunkStore.open({directory:join(run,'shared-vault'),portId:mine.id,encryptionKey:key});
      await store.importPrepared(prepared);
      assert.deepEqual(await store.readPublishedState(prepared.manifest.sha256),input);
      const event=await request(mine,port,'collapse-observed',{destination:peer.id});
      const body={schema,worldId:world.worldId,eventId:event.eventId,revision:event.revision,source:mine.id,destination:peer.id,objectId:prepared.manifest.sha256,bytes:input.length};
      await publish(join(run,'binding.json'),mine.sign(body));
      emit({role,pid:process.pid,eventId:event.eventId,sha256:body.objectId,bytes:input.length,collapseMs:performance.now()-start});
    }else{
      const after=Number(process.env.SW06_AFTER);
      await publish(join(run,'ready.json'),{pid:process.pid});
      const deadline=Date.now()+30000;
      let binding,event,cursor=after;
      const seen=new Map();
      while(Date.now()<deadline){
        const page=await request(mine,port,'events',{after:cursor});
        for(const e of page.events){if(e.source===peer.id && e.destination===mine.id)seen.set(e.eventId,e);cursor=Math.max(cursor,e.revision);}
        const signed=await maybeJson(join(run,'binding.json'));
        if(signed){
          binding=verifyEnvelope(signed,peer.id,peer.publicKey);
          exactFields(binding,['schema','worldId','eventId','revision','source','destination','objectId','bytes']);
          assert.equal(binding.schema,schema);assert.equal(binding.worldId,world.worldId);
          assert.equal(binding.source,peer.id);assert.equal(binding.destination,mine.id);
          assert.match(binding.objectId,/^[a-f0-9]{64}$/);
          event=seen.get(binding.eventId);
          if(event)break;
        }
        await delay(50);
      }
      assert.ok(event,'No matching observed collapse event');
      assert.equal(event.revision,binding.revision);
      // A truly empty destination store cannot reconstruct the new state.
      const coldKey=randomBytes(32);
      const cold=await DurablePortChunkStore.open({directory:join(run,'destination-vault'),portId:mine.id,encryptionKey:coldKey});
      try {assert.equal(await cold.readPublishedState(binding.objectId),undefined);}
      finally {cold.close();coldKey.fill(0);}
      // Explicitly authorized experiment: shared representation, source-bound AAD,
      // and a run-specific key passed to both processes by the test coordinator.
      const start=performance.now();
      store=await DurablePortChunkStore.open({directory:join(run,'shared-vault'),portId:peer.id,encryptionKey:key});
      const out=await store.readPublishedState(binding.objectId);
      assert.ok(out);assert.equal(out.length,binding.bytes);assert.equal(hash(out),binding.objectId);
      await writeFile(join(run,'destination.bin'),out,{flag:'wx',mode:0o600});
      emit({role,pid:process.pid,eventId:event.eventId,sha256:hash(out),bytes:out.length,observedCollapse:true,coldDestinationStateAbsent:true,reconstructionMs:performance.now()-start});
    }
  }finally{store?.close();key.fill(0);}
}else{
  const source=resolve(role??'README.md');
  const a=identity(1),b=identity(2);
  const health=await request(a,port,'health');
  const run=await mkdtemp(join(home,'.hyperouranios-sw06-'));
  const key=randomBytes(32);
  const common={...process.env,ZPS_ROOT:zps,SW06_KEY:key.toString('hex'),SW06_WORLD:health.worldId,SW06_AFTER:String(health.revision)};
  const children=[];
  function worker(which,peer,args=[]){
    const child=spawn(process.execPath,[script,which,run,...args],{env:{...common,SW06_PEER:JSON.stringify({id:peer.id,publicKey:peer.publicKey})},stdio:['ignore','pipe','pipe']});
    children.push(child);
    let stdout='',stderr='';
    child.stdout.on('data',x=>stdout+=x);child.stderr.on('data',x=>stderr+=x);
    return new Promise(resolve=>{child.once('error',error=>resolve({error:String(error)}));child.once('close',status=>resolve({status,stdout,stderr}));});
  }
  const parse=r=>{assert.equal(r.status,0,r.error??r.stderr);return JSON.parse(r.stdout.trim());};
  try{
    const destination=worker('B',a);
    const deadline=Date.now()+10000;
    while(!await maybeJson(join(run,'ready.json'))){assert.ok(Date.now()<deadline,'Destination startup timeout');await delay(50);}
    const origin=worker('A',b,[source]);
    delete common.SW06_KEY;
    key.fill(0);
    const [ar,br]=await Promise.all([origin,destination]);
    const A=parse(ar),B=parse(br);
    assert.notEqual(A.pid,B.pid);
    assert.equal(A.eventId,B.eventId);assert.equal(A.sha256,B.sha256);
    assert.deepEqual(await readFile(join(run,'destination.bin')),await readFile(source));
    const receipt={status:'EVENT_TRIGGERED_SHARED_STATE_CONTROL_VERIFIED',worldId:health.worldId,enrolledPorts:health.enrolledPorts,engineCommit,source:A,destination:B,exactByteComparison:true,distinctWorkerProcesses:true,prepositionedDestinationPayload:false,sharedPhysicalStorage:true,sharedRunKey:true,signedObjectReferenceOutsideVisor:true,applicationPayloadForwardedByVisor:false,visibilityOnlyReconstructionVerified:false,hardenedIsolationVerified:false,physicalTrafficMeasured:false};
    await publish(join(run,'receipt.json'),receipt);
    console.log(JSON.stringify(receipt,null,2));console.log('RECEIPT: '+join(run,'receipt.json'));
  }finally{delete common.SW06_KEY;key.fill(0);for(const child of children)if(child.exitCode===null&&child.signalCode===null)child.kill();}
}
