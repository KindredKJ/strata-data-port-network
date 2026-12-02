#!/usr/bin/env node
import { startVisor, openIdentity, request } from '../src/visor/plane.mjs';
import { resolve } from 'node:path';
const [command,dir,value]=process.argv.slice(2);
const port=Number(process.env.SDPN_VISOR_PORT??47831);
if(!dir || !Number.isInteger(port)||port<1||port>65535) throw Error('Usage: node scripts/visor.mjs serve|install|observe|health|collapse-observed|events DIRECTORY [DESTINATION_OR_CURSOR]');
if(command==='serve') {
  const plane=await startVisor({stateDir:resolve(dir),port});
  console.log(JSON.stringify({status:'online',plane:'SDPN Visor',world:'Hyperouranios',worldId:plane.worldId,port:plane.port}));
  for(const signal of ['SIGINT','SIGTERM']) process.once(signal,async()=>{await plane.close();});
} else {
  const identity=openIdentity(resolve(dir));
  let result;
  if(command==='observe'){
    const peers=[]; let after=0, revision;
    do { const page=await request(identity,port,'observe',{after}); if(revision!==undefined&&revision!==page.revision) throw Error('world changed during enumeration; retry'); revision=page.revision; peers.push(...page.peers); after=page.next; } while(after!==null);
    result={revision,peers};
  } else {
    const args=command==='collapse-observed'?{destination:value}:command==='events'?{after:Number(value??0)}:{};
    result=await request(identity,port,command,args);
  }
  console.log(JSON.stringify(result,null,2));
}
