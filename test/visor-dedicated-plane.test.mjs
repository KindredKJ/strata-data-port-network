import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { startVisor, openIdentity, request } from '../src/visor/plane.mjs';

test('dedicated process, 100 installed identities, persistent world, metadata-only collapse declaration',async()=>{
  const root=await mkdtemp(join(tmpdir(),'sdpn-visor-'));
  let visor;
  try {
    visor=await startVisor({stateDir:join(root,'world'),port:0});
    const port=visor.port, worldId=visor.worldId;
    const identities=Array.from({length:100},(_,i)=>openIdentity(join(root,'port-'+i)));
    const [a,b,c]=identities;
    await assert.rejects(request(a,port,'observe',{after:0}),/install/);
    for(const identity of identities) await request(identity,port,'install');
    assert.equal(openIdentity(join(root,'port-0')).id,a.id);
    for(const identity of identities){
      const first=await request(identity,port,'observe',{after:0});
      const second=await request(identity,port,'observe',{after:first.next});
      const peers=[...first.peers,...second.peers];
      assert.equal(peers.length,99);
      assert.equal(new Set(peers.map(p=>p.portId)).size,99);
      assert.ok(!peers.some(p=>p.portId===identity.id));
      assert.ok(peers.every(p=>Object.keys(p).sort().join(',')==='portId,presence'));
    }
    await assert.rejects(request(a,port,'collapse-observed',{destination:b.id,payload:'forbidden'}),/fields/);
    const event=await request(a,port,'collapse-observed',{destination:b.id});
    assert.equal(event.classification,'COLLAPSE_DECLARATION_ONLY');
    assert.equal((await request(b,port,'events',{after:0})).events[0].eventId,event.eventId);
    assert.equal((await request(c,port,'events',{after:0})).events.length,0);
    assert.equal((await request(a,port,'health')).payloadStorage,false);
    const disk=JSON.parse(await readFile(join(root,'world','world.json'),'utf8'));
    assert.equal(disk.ports.length,100);
    assert.ok(disk.ports.every(p=>Object.keys(p).sort().join(',')==='id,publicKey'));
    await visor.close(); visor=undefined;
    visor=await startVisor({stateDir:join(root,'world'),port:0});
    assert.equal(visor.worldId,worldId);
    assert.equal((await request(b,visor.port,'events',{after:0})).events[0].eventId,event.eventId);
    // The installer is a separate OS process; only signed control metadata crosses loopback.
    const child=spawn(process.execPath,['scripts/visor.mjs','install',join(root,'external-process')],{env:{...process.env,SDPN_VISOR_PORT:String(visor.port)},stdio:['ignore','pipe','pipe']});
    const output=[]; child.stdout.on('data',x=>output.push(x));
    const status=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',resolve);});
    assert.equal(status,0); assert.equal(JSON.parse(Buffer.concat(output)).enrolled,true);
    assert.equal((await request(a,visor.port,'health')).enrolledPorts,101);
  } finally { if(visor) await visor.close(); await rm(root,{recursive:true,force:true}); }
});
