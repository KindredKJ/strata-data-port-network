import assert from "node:assert/strict";
import test from "node:test";
import { portState } from "../scripts/zero-point-isolation-proof.mjs";

test("preinstalled state independently reconstructs exactly", () => {
  const a = portState("A", "preknown");
  const b = portState("B", "preknown");
  assert.equal(a.sha256, b.sha256);
  assert.equal(a.bytes, 1_048_576);
});

test("private changes are not predicted without exchanged information", () => {
  const a = portState("A", "blind");
  const b = portState("B", "blind");
  assert.notEqual(a.sha256, b.sha256);
});

test("XOR yields exact output when an explicit 32-byte delta is supplied", () => {
  const a = portState("A", "xor");
  const b = portState("B", "xor", a.deltaHex);
  assert.equal(a.sha256, b.sha256);
  assert.equal(Buffer.from(a.deltaHex, "hex").length, 32);
});

test("destination rejects missing or malformed XOR delta", () => {
  assert.throws(() => portState("B", "xor"), /needs the 32-byte XOR delta/);
  assert.throws(() => portState("B", "xor", "ff"), /needs the 32-byte XOR delta/);
});
