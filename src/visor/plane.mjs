// SDPN Visor: dedicated local control-plane process; no payload store or forwarding.
import { createServer, createConnection } from 'node:net';
import { randomBytes, generateKeyPairSync, createPublicKey, createPrivateKey, sign } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, renameSync, openSync, fsyncSync, closeSync } from 'node:fs';
import { join } from 'node:path';
import { canonicalBytes, exactFields, portId, verifyEnvelope } from '../native-port-identity.mjs';

const VERSION = 'kindred.sdpn.visor.v1';
const MAX_FRAME = 16384, MAX_PORTS = 4096, MAX_EVENTS = 4096;
const nonce = () => randomBytes(32).toString('hex');
const empty = () => ({ schema: VERSION, world: 'Hyperouranios', worldId: nonce(), revision: 0, ports: [], events: [] });

function durable(path, data) {
  const tmp = path + '.' + nonce() + '.tmp';
  const fd = openSync(tmp, 'wx', 0o600);
  try { writeFileSync(fd, JSON.stringify(data)); fsyncSync(fd); } finally { closeSync(fd); }
  renameSync(tmp, path);
  const dir = openSync(join(path, '..'), 'r');
  try { fsyncSync(dir); } finally { closeSync(dir); }
}

function readOrCreate(path, make) {
  try { return JSON.parse(readFileSync(path, 'utf8')); }
  catch (e) { if (e.code !== 'ENOENT') throw e; const value = make(); durable(path, value); return value; }
}

export function openIdentity(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, 'port-key.json');
  // Exclusive creation keeps one stable identity if installs race.
  try {
    const key = generateKeyPairSync('ed25519').privateKey;
    writeFileSync(path, JSON.stringify({ privateKey: key.export({ type:'pkcs8', format:'pem' }) }), { flag:'wx', mode:0o600 });
  } catch (e) { if (e.code !== 'EEXIST') throw e; }
  const key = createPrivateKey(JSON.parse(readFileSync(path,'utf8')).privateKey);
  if (key.asymmetricKeyType !== 'ed25519') throw Error('invalid port key');
  const publicKey = createPublicKey(key).export({ type:'spki', format:'der' }).toString('base64');
  return { id: portId(publicKey), publicKey, sign(body) { return { body, signature: sign(null, canonicalBytes(body), key).toString('base64') }; } };
}

function wire(socket, onFrame, onFailure) {
  let buffer = Buffer.alloc(0);
  socket.on('data', chunk => {
    if (buffer.length + chunk.length > MAX_FRAME) { onFailure(Error('frame too large')); socket.destroy(); return; }
    buffer = Buffer.concat([buffer, chunk]);
    const end = buffer.indexOf(10);
    if (end < 0) return;
    if (end !== buffer.length-1) { onFailure(Error('one frame per phase')); socket.destroy(); return; }
    const line = buffer; buffer = Buffer.alloc(0);
    try { onFrame(JSON.parse(line.toString('utf8'))); }
    catch(e) { onFailure(e); socket.destroy(); }
  });
  socket.setTimeout(5000, () => { onFailure(Error('timeout')); socket.destroy(); });
  socket.on('error', onFailure);
}
function send(socket, object) { const frame = JSON.stringify(object) + '\n'; if(Buffer.byteLength(frame)>MAX_FRAME) throw Error('frame too large'); socket.write(frame); }

export async function startVisor({ stateDir, port = 47831 }) {
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const path = join(stateDir, 'world.json');
  let state;
  const server = createServer(socket => {
    const challenge = nonce();
    let used = false;
    wire(socket, envelope => {
      if (used) throw Error('challenge consumed');
      used = true;
      try {
        const body = envelope?.body;
        if (!body) throw Error('signed request required');
        const req = verifyEnvelope(envelope, body.portId, body.publicKey);
        exactFields(req, ['schema','challenge','op','portId','publicKey','args']);
        if(req.schema!==VERSION || req.challenge!==challenge) throw Error('challenge mismatch');
        const member = state.ports.find(p=>p.id===req.portId);
        let result;
        const commit = next => { durable(path,next); state=next; };
        switch(req.op) {
          case 'install': {
            exactFields(req.args, []);
            if(!member) {
              if(state.ports.length>=MAX_PORTS) throw Error('membership capacity reached');
              commit({...state, revision:state.revision+1, ports:[...state.ports,{id:req.portId,publicKey:req.publicKey}]});
            }
            result={worldId:state.worldId,portId:req.portId,enrolled:true,revision:state.revision}; break;
          }
          case 'observe': {
            if(!member) throw Error('install port first');
            exactFields(req.args,['after']);
            const after=req.args.after;
            if(!Number.isSafeInteger(after)||after<0||after>MAX_PORTS) throw Error('invalid cursor');
            const peers=state.ports.filter(p=>p.id!==req.portId).map(p=>({portId:p.id,presence:'enrolled'}));
            result={worldId:state.worldId,revision:state.revision,peers:peers.slice(after,after+64),next:after+64<peers.length?after+64:null}; break;
          }
          case 'collapse-observed': {
            if(!member) throw Error('install port first');
            exactFields(req.args,['destination']);
            const destination=req.args.destination;
            if(destination===req.portId||!state.ports.some(p=>p.id===destination)) throw Error('unknown destination');
            const event={eventId:nonce(),source:req.portId,destination,revision:state.revision+1};
            commit({...state,revision:event.revision,events:[...state.events,event].slice(-MAX_EVENTS)});
            result={eventId:event.eventId,revision:event.revision,classification:'COLLAPSE_DECLARATION_ONLY'}; break;
          }
          case 'events': {
            if(!member) throw Error('install port first');
            exactFields(req.args,['after']);
            if(!Number.isSafeInteger(req.args.after)||req.args.after<0) throw Error('invalid cursor');
            const events=state.events.filter(e=>e.destination===req.portId&&e.revision>req.args.after).slice(0,32);
            result={events,revision:state.revision,historyFloor:state.events[0]?.revision??0}; break;
          }
          case 'health': {
            exactFields(req.args, []);
            result={world:'Hyperouranios',worldId:state.worldId,revision:state.revision,enrolledPorts:state.ports.length,externalServiceDependencies:0,payloadStorage:false}; break;
          }
          default: throw Error('unknown operation');
        }
        send(socket,{ok:true,result}); socket.end();
      } catch(e) { send(socket,{ok:false,error:e.message}); socket.end(); }
    },()=>{});
    send(socket,{schema:VERSION,challenge});
  });
  server.maxConnections=128;
  await new Promise((resolve,reject)=>{server.once('error',reject); server.listen({host:'127.0.0.1',port},resolve);});
  try { state=readOrCreate(path,empty); if(state.schema!==VERSION||state.world!=='Hyperouranios'||!Array.isArray(state.ports)||!Array.isArray(state.events)) throw Error('invalid persisted world'); }
  catch(e) { server.close(); throw e; }
  return { port:server.address().port, worldId:state.worldId, close:()=>new Promise((resolve,reject)=>server.close(e=>e?reject(e):resolve())) };
}

export function request(identity, port, op, args={}) {
  return new Promise((resolve,reject)=>{
    const socket=createConnection({host:'127.0.0.1',port});
    let phase=0;
    wire(socket, frame=>{
      if(phase++===0) {
        exactFields(frame,['schema','challenge']);
        if(frame.schema!==VERSION||! /^[a-f0-9]{64}$/.test(frame.challenge)) throw Error('invalid visor challenge');
        send(socket,identity.sign({schema:VERSION,challenge:frame.challenge,op,portId:identity.id,publicKey:identity.publicKey,args}));
      } else {
        if(frame.ok) resolve(frame.result); else reject(Error(frame.error));
        socket.end();
      }
    },reject);
    socket.on('end',()=>{if(phase<2) reject(Error('visor closed before response'));});
  });
}
