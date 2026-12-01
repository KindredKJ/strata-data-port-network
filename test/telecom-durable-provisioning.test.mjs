import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHmac } from 'node:crypto';
import { DurableProvisioning, verifyWebhook } from '../src/telecom/durable-provisioning.mjs';

test('reopen restores subscriber state and idempotency',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'kindred-telecom-'));
 try {
  const path=join(dir,'state.json');
  let store=await DurableProvisioning.open(path);
  await store.request({subscriberId:'s1',provider:'mock',idempotencyKey:'k1'});
  await store.transition({subscriberId:'s1',nextState:'carrier_accepted',expectedVersion:1,evidenceId:'e1'});
  const before=store.get('s1'), auditBefore=store.audit();
  store=await DurableProvisioning.open(path);
  assert.deepEqual(store.get('s1'),before,'request ID must remain stable across restart');
  assert.deepEqual(store.audit(),auditBefore,'audit timestamps and hashes must be stable across restart');
  assert.equal(store.get('s1').state,'carrier_accepted');
  assert.equal(store.verifyAudit(),true);
  const same=await store.request({subscriberId:'s1',provider:'mock',idempotencyKey:'k1'});
  assert.equal(same.version,2);
  assert.deepEqual(same,before,'idempotent retry must preserve request ID');
 } finally { await rm(dir,{recursive:true,force:true}); }
});
test('authenticated webhook replay is rejected across restart',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'kindred-telecom-'));
 try {
  const path=join(dir,'state.json'),secret='test-secret-with-at-least-32-characters';
  let store=await DurableProvisioning.open(path);
  await store.request({subscriberId:'s2',provider:'mock',idempotencyKey:'k2'});
  const body=JSON.stringify({id:'w1',subscriberId:'s2',nextState:'carrier_accepted',expectedVersion:1,evidenceId:'e2'});
  const signature='sha256='+createHmac('sha256',secret).update(body).digest('hex');
  assert.equal(verifyWebhook({body,signature,secret}),true);
  assert.equal((await store.acceptWebhook({body,signature,secret})).duplicate,false);
  store=await DurableProvisioning.open(path);
  assert.equal((await store.acceptWebhook({body,signature,secret})).duplicate,true);
  await assert.rejects(store.acceptWebhook({body,signature:'sha256='+'0'.repeat(64),secret}),/signature/);
 } finally { await rm(dir,{recursive:true,force:true}); }
});

test('schema-1 snapshots without metadata replay deterministically across reopens',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'kindred-telecom-legacy-'));
 try {
  const path=join(dir,'state.json');
  await writeFile(path,JSON.stringify({schema:1,operations:[
   {type:'request',args:{subscriberId:'legacy',provider:'mock',idempotencyKey:'old'}},
   {type:'transition',args:{subscriberId:'legacy',nextState:'carrier_accepted',expectedVersion:1,evidenceId:'legacy-e1'}}
  ]}));
  const first=await DurableProvisioning.open(path);
  const id=first.get('legacy').requestId, audit=first.audit();
  const second=await DurableProvisioning.open(path);
  assert.equal(second.get('legacy').requestId,id);
  assert.deepEqual(second.audit(),audit);
  await second.transition({subscriberId:'legacy',nextState:'profile_available',expectedVersion:2,evidenceId:'legacy-e2'});
  assert.equal((await DurableProvisioning.open(path)).get('legacy').requestId,id);
 } finally { await rm(dir,{recursive:true,force:true}); }
});
