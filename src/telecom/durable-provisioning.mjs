import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdir, open, readFile, rename } from 'node:fs/promises';
import { dirname } from 'node:path';
import { SubscriberProvisioning } from './subscriber-provisioning.mjs';

const safe = (s) => typeof s === 'string' && /^[a-zA-Z0-9:_-]{1,128}$/.test(s);
const canonical = (value) => JSON.stringify(value);
// Schema 1 logs did not persist event timestamps or randomized request IDs.
// These legacy values cannot be recovered; normalize deterministically so
// reopening the same historical log yields the same reconstructed identity.
const LEGACY_TIME = '1970-01-01T00:00:00.000Z';
function normalizeOperation(op) {
  if (!op || (op.type !== 'request' && op.type !== 'transition') || !op.args || typeof op.args !== 'object' || Array.isArray(op.args)) throw new Error('invalid operation');
  const args = {...op.args};
  if (args.recordedAt === undefined) args.recordedAt = LEGACY_TIME;
  if (op.type === 'request' && args.requestId === undefined) {
    const hex=createHash('sha256').update(canonical({type:op.type,args:op.args})).digest('hex');
    args.requestId=[hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20,32)].join('-');
  }
  return {...op,args};
}
function replay(operations) {
  const engine = new SubscriberProvisioning();
  for (const operation of operations) engine[operation.type](operation.args);
  if (!engine.verifyAudit()) throw new Error('audit replay failure');
  return engine;
}

export function verifyWebhook({ body, signature, secret }) {
  if (typeof body !== 'string' || typeof signature !== 'string' || typeof secret !== 'string' || secret.length < 32) return false;
  if (!/^sha256=[a-f0-9]{64}$/.test(signature)) return false;
  const actual = Buffer.from(signature.slice(7),'hex');
  const expected = createHmac('sha256',secret).update(body).digest();
  return actual.length === expected.length && timingSafeEqual(actual,expected);
}
export class DurableProvisioning {
  #engine;
  #path;
  #seen = new Set();
  #operations = [];
  #chain = Promise.resolve();
  constructor(path, engine, seen) { this.#path=path; this.#engine=engine; this.#seen=seen; }
  static async open(path) {
    if (typeof path !== 'string' || !path) throw new TypeError('path required');
    let snapshot;
    try { snapshot=JSON.parse(await readFile(path,'utf8')); }
    catch(e) { if(e.code !== 'ENOENT') throw e; }
    if (snapshot && (snapshot.schema !== 1 || !Array.isArray(snapshot.operations))) throw new Error('invalid snapshot');
    const operations = (snapshot?.operations ?? []).map(normalizeOperation);
    const engine = replay(operations);
    const seen = new Set();
    for (const operation of operations) {
      if (operation.webhookId) {
        if (!safe(operation.webhookId) || seen.has(operation.webhookId)) throw new Error('duplicate or invalid persisted webhook');
        seen.add(operation.webhookId);
      }
    }
    const store = new DurableProvisioning(path,engine,seen);
    store.#operations = operations;
    return store;
  }
  #queue(fn) {
    const pending=this.#chain.then(fn);
    this.#chain=pending.catch(()=>{});
    return pending;
  }
  async #persist(operations) {
    await mkdir(dirname(this.#path),{recursive:true});
    const temp=this.#path+'.tmp';
    const handle=await open(temp,'w',0o600);
    try { await handle.writeFile(canonical({schema:1,operations})); await handle.sync(); }
    finally { await handle.close(); }
    await rename(temp,this.#path);
  }
  request(args) { return this.#queue(async()=>{
    const op={type:'request',args:{subscriberId:args.subscriberId,provider:args.provider,idempotencyKey:args.idempotencyKey,requestId:randomUUID(),recordedAt:new Date().toISOString()}};
    const candidate=replay(this.#operations);
    const old=candidate.get(args.subscriberId);
    const result=candidate.request(op.args);
    if(old) return result;
    const next=[...this.#operations,op];
    await this.#persist(next);
    this.#operations=next;
    this.#engine=candidate;
    return result;
  }); }
  transition(args) { return this.#queue(async()=>{
    const record=this.#engine.get(args.subscriberId);
    if(!record) throw new Error('subscriber not found');
    // Validate using a replayed candidate before committing to disk.
    const op={type:'transition',args:{subscriberId:args.subscriberId,nextState:args.nextState,expectedVersion:args.expectedVersion,evidenceId:args.evidenceId,recordedAt:new Date().toISOString()}};
    const candidate=replay(this.#operations);
    const result=candidate.transition(op.args);
    const next=[...this.#operations,op];
    await this.#persist(next);
    this.#operations=next;
    this.#engine=candidate;
    return result;
  }); }
  acceptWebhook({body,signature,secret}) { return this.#queue(async()=>{
    if(!verifyWebhook({body,signature,secret})) throw new Error('invalid webhook signature');
    const message=JSON.parse(body);
    if(!safe(message.id) || !safe(message.subscriberId) || !safe(message.evidenceId)) throw new Error('invalid webhook identifiers');
    if(this.#seen.has(message.id)) return {duplicate:true};
    const args={subscriberId:message.subscriberId,nextState:message.nextState,expectedVersion:message.expectedVersion,evidenceId:message.evidenceId};
    const op={type:'transition',args:{...args,recordedAt:new Date().toISOString()},webhookId:message.id};
    const candidate=replay(this.#operations);
    const result=candidate.transition(op.args);
    const next=[...this.#operations,op];
    await this.#persist(next);
    this.#operations=next; this.#engine=candidate; this.#seen.add(message.id);
    return {duplicate:false,record:result};
  }); }
  get(id) { return this.#engine.get(id); }
  audit() { return this.#engine.audit(); }
  verifyAudit() { return this.#engine.verifyAudit(); }
}
