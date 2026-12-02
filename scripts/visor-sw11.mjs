#!/usr/bin/env node
// SW11: one-way encrypted MORPH control on local child stdio streams.
// Experimental adapter, not a production session replacement or physical isolation proof.
import assert from 'node:assert/strict';
import {createHash, randomBytes, generateKeyPairSync, createPrivateKey, createPublicKey, diffieHellman, hkdfSync, createCipheriv, createDecipheriv} from 'node:crypto';
import {spawn} from 'node:child_process';
import {writeFileSync} from 'node:fs';
import {mkdtemp, mkdir, readFile, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {canonicalBytes, digest, exactFields, verifyEnvelope} from '../src/native-port-identity.mjs';
import {startVisor, openIdentity, request} from '../src/visor/plane.mjs';
import {prepareMorphDelta, reconstructMorphLocally} from '../src/tesseract-state-morph.mjs';
import {prepareCdcState} from '../src/tesseract-cdc-delta.mjs';
import {DurablePortChunkStore} from '../src/zps-durable-cas.mjs';

const SCRIPT=fileURLToPath(import.meta.url), SIZE=1048576, LIMIT=16384;
const MODES=['deletion','mutation','no-frame','tampered'];
const SCHEMA='kindred.sdpn.sw11.one-shot.v1';
const pub=k=>k.export({type:'spki',format:'der'}).toString('base64');
const privatePem=k=>k.export({type:'pkcs8',format:'pem'});
const baseFor=n=>createHash('shake256',{outputLength:SIZE}).update('SW11 public test rule:'+n).digest();
const b64=b=>b.toString('base64');
function decode(value,max) {
  assert.equal(typeof value,'string');
  assert.ok(value.length<=Math.ceil(max/3)*4);
  const b=Buffer.from(value,'base64');
  assert.equal(b64(b),value); assert.ok(b.length<=max); return b;
}
function xpub(value) {
  const k=createPublicKey({key:decode(value,128),type:'spki',format:'der'});
  assert.equal(k.asymmetricKeyType,'x25519');return k;
}
function derive(priv,peer,meta) {
  const secret=diffieHellman({privateKey:priv,publicKey:peer});
  try{return Buffer.from(hkdfSync('sha256',secret,Buffer.from(meta.eventId,'hex'),canonicalBytes(meta),32));}
  finally{secret.fill(0);}
}
function seal(identity,peerKey,meta,insert) {
  const ephemeral=generateKeyPairSync('x25519');
  meta={...meta,ephemeral:pub(ephemeral.publicKey)};
  const key=derive(ephemeral.privateKey,xpub(peerKey),meta);
  try {
    const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);
    cipher.setAAD(canonicalBytes(meta));
    const ciphertext=Buffer.concat([cipher.update(insert),cipher.final()]);
    return identity.sign({meta,iv:b64(iv),ciphertext:b64(ciphertext),tag:b64(cipher.getAuthTag())});
  } finally {key.fill(0);}
}
function unseal(frame,sourceId,sourcePublic,destId,event,privateKey) {
  const body=verifyEnvelope(frame,sourceId,sourcePublic);
  exactFields(body,['meta','iv','ciphertext','tag']);
  const m=body.meta;
  exactFields(m,['schema','source','destination','eventId','revision','manifest','ephemeral']);
  assert.equal(m.schema,SCHEMA);assert.equal(m.source,sourceId);assert.equal(m.destination,destId);
  assert.equal(m.eventId,event.eventId);assert.equal(m.revision,event.revision);
  const iv=decode(body.iv,12),tag=decode(body.tag,16),ct=decode(body.ciphertext,256*1024);
  assert.equal(iv.length,12);assert.equal(tag.length,16);
  const key=derive(privateKey,xpub(m.ephemeral),m);
  try {
    const decipher=createDecipheriv('aes-256-gcm',key,iv);
    decipher.setAAD(canonicalBytes(m));decipher.setAuthTag(tag);
    return {manifest:m.manifest,insert:Buffer.concat([decipher.update(ct),decipher.final()])};
  } finally {key.fill(0);}
}
async function readFrame() {
  const chunks=[];let bytes=0;
  for await(const chunk of process.stdin) {
    bytes+=chunk.length;assert.ok(bytes<=LIMIT,'frame exceeds bound');chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
async function observed(identity,port,source,after) {
  const deadline=Date.now()+60000;
  while(Date.now()<deadline) {
    const page=await request(identity,port,'events',{after});
    const event=page.events.find(e=>e.source===source&&e.destination===identity.id);
    if(event)return event;
    await delay(25);
  }
  throw Error('collapse event missing');
}
async function worker([role,root,p,peer,peerPublic,afterArg,mode,nArg]) {
  assert.ok(MODES.includes(mode));const port=Number(p),after=Number(afterArg),n=Number(nArg);
  const id=openIdentity(join(root,'identity')),key=randomBytes(32);
  const directory=join(root,'vault-'+n),base=baseFor(n);
  let store;
  try {
    store=await DurablePortChunkStore.open({directory,portId:id.id,encryptionKey:key});
    if(role==='A') {
      const target=mode==='deletion'?Buffer.concat([base.subarray(0,SIZE/2),base.subarray(SIZE/2+32)]):Buffer.from(base);
      if(mode!=='deletion') {
        const fresh=randomBytes(32);
        // Force both boundary bytes to differ so MORPH reports exactly 32 bytes.
        for(const i of [0,31])if(fresh[i]===base[SIZE/2+i])fresh[i]^=1;
        fresh.copy(target,SIZE/2);
      }
      const plan=prepareMorphDelta(base,target);
      const start=performance.now();
      await store.importPrepared(prepareCdcState(target));
      assert.deepEqual(await store.readPublishedState(plan.manifest.targetSha256),target);
      const collapseMs=performance.now()-start;
      const event=await request(id,port,'collapse-observed',{destination:peer});
      let frame=Buffer.alloc(0);
      if(mode!=='no-frame') {
        const env=seal(id,peerPublic,{schema:SCHEMA,source:id.id,destination:peer,eventId:event.eventId,revision:event.revision,manifest:plan.manifest},plan.insertedBytes);
        if(mode==='tampered') {
          const bytes=Buffer.from(env.body.ciphertext,'base64');bytes[0]^=1;
          env.body.ciphertext=b64(bytes);
        }
        frame=canonicalBytes(env);assert.ok(frame.length<=LIMIT);
        process.stdout.write(frame);
      }
      return {pid:process.pid,eventId:event.eventId,revision:event.revision,sha256:digest(target),bytes:target.length,sourceLocalExact:true,collapseMs,frameBytes:frame.length,manifestBytes:canonicalBytes(plan.manifest).length,novelBytes:plan.insertedBytes.length};
    }
    assert.equal(role,'B');
    await store.importPrepared(prepareCdcState(base));
    const raw=await readFrame();
    const event=await observed(id,port,peer,after);
    const start=performance.now();
    const local=await store.readPublishedState(digest(base));
    assert.deepEqual(local,base);
    const common={pid:process.pid,eventId:event.eventId,revision:event.revision,frameBytes:raw.length,baseLocalExact:true};
    if(!raw.length) {
      assert.equal(mode,'no-frame');
      return {...common,status:'EVENT_ONLY_BASE_CANDIDATE',sha256:digest(local),bytes:local.length,targetPublished:false};
    }
    const privateKey=createPrivateKey(await readFile(join(root,'receive.pem')));
    let decoded;
    try {decoded=unseal(JSON.parse(raw.toString('utf8')),peer,peerPublic,id.id,event,privateKey);}
    catch(e) {
      if(mode!=='tampered')throw e;
      assert.match(e.message,/signature/i);
      return {...common,status:'TAMPER_REJECTED',sha256:null,bytes:0,targetPublished:false};
    }
    assert.notEqual(mode,'tampered','tampered frame accepted');
    const out=reconstructMorphLocally(decoded.manifest,local,decoded.insert);
    await store.importPrepared(prepareCdcState(out));
    store.close();store=undefined;
    store=await DurablePortChunkStore.open({directory,portId:id.id,encryptionKey:key});
    assert.deepEqual(await store.readPublishedState(decoded.manifest.targetSha256),out);
    return {...common,status:'EXACT_PERSISTED',sha256:digest(out),bytes:out.length,targetPublished:true,reconstructionMs:performance.now()-start};
  } finally {store?.close();key.fill(0);}
}
function launch(args,root,role) {
  const child=spawn(process.execPath,[SCRIPT,'--worker',...args.map(String)],{cwd:root,env:{...process.env,HOME:root,TMPDIR:root,NODE_OPTIONS:''},stdio:[role==='A'?'ignore':'pipe','pipe','pipe','pipe']});
  const result=new Promise((resolve,reject)=>{
    let stdout='',stderr='';
    const timer=setTimeout(()=>child.kill('SIGKILL'),120000);
    const output=role==='A'?child.stdio[3]:child.stdout;
    output.on('data',b=>stdout+=b);child.stderr.on('data',b=>stderr+=b);
    child.once('error',e=>{clearTimeout(timer);reject(e);});
    child.once('close',code=>{clearTimeout(timer);if(code!==0)return reject(Error(role+' exit '+code+': '+stderr));try{resolve(JSON.parse(stdout));}catch(e){reject(e);}});
  });
  return {child,result};
}
async function run(rounds) {
  assert.ok(Number.isInteger(rounds)&&rounds>=1&&rounds<=10);
  const root=await mkdtemp(join(tmpdir(),'sdpn-sw11-'));
  const ar=join(root,'a'),br=join(root,'b');let visor;
  try {
    for(const d of [ar,br])await mkdir(d,{mode:0o700});
    const A=openIdentity(join(ar,'identity')),B=openIdentity(join(br,'identity'));
    const receiver=generateKeyPairSync('x25519');
    await writeFile(join(br,'receive.pem'),privatePem(receiver.privateKey),{mode:0o600,flag:'wx'});
    visor=await startVisor({stateDir:join(root,'world'),port:0});
    const port=visor.port;
    await request(A,port,'install');await request(B,port,'install');
    assert.ok((await request(A,port,'observe',{after:0})).peers.some(x=>x.portId===B.id));
    assert.ok((await request(B,port,'observe',{after:0})).peers.some(x=>x.portId===A.id));
    const results=[];let n=0;
    for(const mode of MODES)for(let i=0;i<rounds;i++) {
      n++;const {revision}=await request(A,port,'health');
      const b=launch(['B',br,port,A.id,A.publicKey,revision,mode,n],br,'B');
      const a=launch(['A',ar,port,B.id,pub(receiver.publicKey),revision,mode,n],ar,'A');
      let forwarded=0;
      a.child.stdout.on('data',chunk=>forwarded+=chunk.length);
      b.child.stdin.on('error',()=>{a.child.kill();});
      a.child.stdout.pipe(b.child.stdin);
      const settled=await Promise.allSettled([a.result,b.result]);
      for(const s of settled)if(s.status==='rejected')throw s.reason;
      const [source,destination]=settled.map(s=>s.value);
      assert.notEqual(source.pid,destination.pid);
      assert.equal(source.eventId,destination.eventId);assert.equal(source.revision,destination.revision);
      assert.equal(forwarded,source.frameBytes);assert.equal(forwarded,destination.frameBytes);
      const exact=source.sha256===destination.sha256&&source.bytes===destination.bytes;
      assert.equal(exact,mode==='deletion'||mode==='mutation');
      assert.equal(destination.targetPublished,exact);
      if(mode==='no-frame')assert.equal(forwarded,0);
      if(mode==='tampered')assert.equal(destination.status,'TAMPER_REJECTED');
      results.push({trial:n,mode,exact,forwardedFrameBytes:forwarded,source,destination});
      console.error('SW11 '+mode+' '+(i+1)+'/'+rounds+' exact='+exact+' frame='+forwarded);
    }
    return {schema:SCHEMA,classification:'SAME_HOST_ONE_WAY_TRANSFORMATION_CONTROL',roundsPerMode:rounds,summary:Object.fromEntries(MODES.map(mode=>[mode,{trials:rounds,exact:results.filter(r=>r.mode===mode&&r.exact).length}])),carrier:'PARENT_RELAYED_CHILD_STDIO_STREAMS',perOperationPeerOfferAccept:false,receiverPublicKeyPreprovisioned:true,sourceSigningPublicKeyPreprovisioned:true,baseRulePreinstalled:true,sharedVault:false,sharedVaultKey:false,controlMetadataCommunication:true,applicationPayloadForwardedByVisor:false,frameBytesMeasured:true,physicalTrafficMeasured:false,hardenedIsolationVerified:false,visibilityOnlyNovelStateVerified:false,auxiliaryIntegrated:false,canonicalCSharpEngineIntegrated:false,results};
  } finally {if(visor)await visor.close();await rm(root,{recursive:true,force:true});}
}
if(process.argv[2]==='--worker') {
  const result=await worker(process.argv.slice(3));
  if(process.argv[3]==='A')writeFileSync(3,JSON.stringify(result));
  else console.log(JSON.stringify(result));
} else console.log(JSON.stringify(await run(Number(process.argv[2]??3)),null,2));
