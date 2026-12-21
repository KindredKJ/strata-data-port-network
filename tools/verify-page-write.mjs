// Run with node tools/verify-page-write.mjs before.json edit.json after.json run-id
// Supply private editing-view snapshots and the edit receipt via local files only.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const [beforePath, receiptPath, afterPath, runId] = process.argv.slice(2);
assert(runId?.trim(), 'Run ID required');
const [before, receipt, after] = [beforePath, receiptPath, afterPath].map(path =>
  JSON.parse(readFileSync(path, 'utf8')));
const blocks = page => page.content.blocks;
function revision(page) {
  const { current_sequence: seq, projection_through_sequence: projection } = page.metadata;
  assert(Number.isSafeInteger(seq) && seq >= 0 && seq === projection, 'Stale projection');
  assert.equal(new Set(blocks(page).map(b => b.id)).size, blocks(page).length);
  return seq;
}
assert(before.metadata.page_id && before.metadata.page_id === after.metadata.page_id);
assert(receipt.new_sequence > revision(before) && receipt.new_sequence <= revision(after));
assert.equal(receipt.new_sequence, receipt.through_sequence);
const saved = new Map(blocks(after).map(b => [b.id, b]));
const edits = receipt.operation_results.flatMap(op => op.affected_blocks);
const created = new Set(receipt.operation_results.flatMap(op => op.created_block_ids));
assert(created.size && edits.some(b => !created.has(b.block_id)), 'Expected dashboard and history');
for (const {block_id, hash} of edits) {
  assert(hash && saved.get(block_id)?.hash === hash, 'Missing or changed saved block');
}
const old = new Set(blocks(before).map(b => b.id));
assert(edits.some(b => old.has(b.block_id) && before.content.blocks.find(x => x.id === b.block_id).hash !== b.hash));
for (const id of created) assert(!old.has(id) && saved.has(id));
const count = page => blocks(page).reduce((n,b) => n + (b.markdown ?? '').split(runId).length - 1, 0);
assert.equal(count(before), 0, 'Run already recorded');
assert.equal(count(after), 1, 'Missing or duplicate run');
assert([...created].some(id => saved.get(id).markdown?.includes(runId)));
console.log(JSON.stringify({ verified: true, revision: receipt.new_sequence, blocks: edits.length }));
