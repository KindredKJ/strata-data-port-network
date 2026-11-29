#!/usr/bin/env node
import { createHash, randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

// SDPN research: ports share instructions/state before isolation, not messages
// during reconstruction. The harness observes outputs after each port exits.
const SCHEMA = "kindred.sdpn.zero-point-isolation.v1";
const SEED = "kindred-sdpn-zp-proof-shared-state-v1";
const PAYLOAD_BYTES = 1024 * 1024;

function sha256(data) {
  return createHash("sha256").update(data).digest("hex");
}

function preknownState() {
  const output = Buffer.allocUnsafe(PAYLOAD_BYTES);
  for (let offset = 0, counter = 0; offset < output.length; counter++) {
    const block = createHash("sha256").update(SEED + ":" + counter).digest();
    const length = Math.min(block.length, output.length - offset);
    block.copy(output, offset, 0, length);
    offset += length;
  }
  return output;
}

function xor(left, right) {
  if (left.length !== right.length) throw new Error("XOR operands must be equal length");
  const result = Buffer.allocUnsafe(left.length);
  for (let i = 0; i < left.length; i++) result[i] = left[i] ^ right[i];
  return result;
}

export function portState(role, mode, deltaHex) {
  if (!["A", "B"].includes(role) || !["preknown", "blind", "xor"].includes(mode)) {
    throw new Error("invalid port role or mode");
  }
  const state = preknownState();
  if (mode === "preknown") {
    return { role, mode, sha256: sha256(state), bytes: state.length };
  }
  if (mode === "blind") {
    if (role === "A") randomBytes(32).copy(state, 0);
    return { role, mode, sha256: sha256(state), bytes: state.length };
  }
  if (role === "A") {
    const changed = Buffer.from(state);
    randomBytes(32).copy(changed, 0);
    const delta = xor(state.subarray(0, 32), changed.subarray(0, 32));
    return {
      role, mode, sha256: sha256(changed), bytes: changed.length,
      deltaHex: delta.toString("hex")
    };
  }
  if (typeof deltaHex !== "string" || !/^[a-f0-9]{64}$/.test(deltaHex)) {
    throw new Error("Port B needs the 32-byte XOR delta to reconstruct the private change");
  }
  xor(state.subarray(0, 32), Buffer.from(deltaHex, "hex")).copy(state, 0);
  return { role, mode, sha256: sha256(state), bytes: state.length };
}

function isolatedPort(role, mode, deltaHex) {
  const args = [fileURLToPath(import.meta.url), "--port", role, mode];
  if (deltaHex !== undefined) args.push(deltaHex);
  const result = spawnSync(process.execPath, args, {
    stdio: ["ignore", "pipe", "pipe"],
    encoding: "utf8",
    timeout: 20000,
    maxBuffer: 1024 * 1024,
    env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", NODE_OPTIONS: "" }
  });
  if (result.status !== 0 || result.error) {
    throw new Error("Port " + role + " failed: " + (result.error?.message ?? result.stderr));
  }
  return JSON.parse(result.stdout.trim());
}

export function runExperiment() {
  const a = isolatedPort("A", "preknown");
  const b = isolatedPort("B", "preknown");
  const blindA = isolatedPort("A", "blind");
  const blindB = isolatedPort("B", "blind");
  const xorA = isolatedPort("A", "xor");
  // Positive control: this 32-byte delta is DELIBERATELY provided to B.
  const xorB = isolatedPort("B", "xor", xorA.deltaHex);
  const report = {
    schema: SCHEMA,
    execution: "independent-local-processes",
    limitations: "Not a two-device test or evidence of novel physics. Processes share preinstalled code and initial state; the parent harness observes outputs afterward.",
    preknown: {
      exact: a.sha256 === b.sha256,
      reconstructedBytes: a.bytes,
      runtimePortToPortBytes: 0,
      portAsha256: a.sha256,
      portBsha256: b.sha256
    },
    blind: {
      exact: blindA.sha256 === blindB.sha256,
      reconstructedBytes: blindA.bytes,
      runtimePortToPortBytes: 0,
      portAsha256: blindA.sha256,
      portBsha256: blindB.sha256
    },
    xorControl: {
      exact: xorA.sha256 === xorB.sha256,
      reconstructedBytes: xorA.bytes,
      runtimePortToPortBytes: Buffer.from(xorA.deltaHex, "hex").length,
      portAsha256: xorA.sha256,
      portBsha256: xorB.sha256,
      accounting: "Only delta payload bytes counted. Process arguments and harness overhead excluded; NOT zero communication."
    }
  };
  if (!report.preknown.exact || report.blind.exact || !report.xorControl.exact) {
    throw new Error("Unexpected isolation result: " + JSON.stringify(report));
  }
  return report;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args[0] === "--port") {
    process.stdout.write(JSON.stringify(portState(args[1], args[2], args[3])) + "\n");
  } else if (args.length === 0) {
    process.stdout.write(JSON.stringify(runExperiment(), null, 2) + "\n");
  } else {
    process.stderr.write("Usage: node scripts/zero-point-isolation-proof.mjs [--port A|B preknown|blind|xor [deltaHex]]\n");
    process.exitCode = 2;
  }
}
