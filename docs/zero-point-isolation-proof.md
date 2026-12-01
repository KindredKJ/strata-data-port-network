# Zero-Point Isolation Proof v1

Research harness for the proposed SDPN collapse/reconstruction architecture.

## Run

Requires Node.js 22 or later. No packages or network connections are used.

```bash
node scripts/zero-point-isolation-proof.mjs
node --test test/zero-point-isolation-proof.test.mjs
```

## Three falsifiable experiments

1. **Preknown:** two independent local processes reconstruct the same deterministic 1 MiB state from preinstalled identical instructions and seed. Runtime port-to-port data transfer: **0 bytes**. This is predictable local generation, not evidence that fresh information moved.
2. **Blind:** Port A privately replaces 32 bytes with cryptographically random bytes after initialization; Port B uses only the preinstalled state. The resulting SHA-256 digests should **not** match. No new information was provided to Port B.
3. **XOR positive control:** Port A makes a private 32-byte change and calculates a 32-byte XOR delta; the harness explicitly supplies that delta to Port B. Result is bit-for-bit exact, but 32 delta bytes were transferred through the harness. The reported byte count excludes protocol/process overhead.

## Interpretation and limitations

- The two processes execute locally and are not two independent physical devices. There is no evidence of physically route-free transmission.
- The preinstalled code, fixed seed and future deterministic rule already specify the "preknown" answer before ports run.
- The parent harness launches each port and compares digests *after* completion. For the XOR control it deliberately relays the delta. There is no port-to-port network socket.
- A zero-byte runtime payload for pre-known output must not be misrepresented as zero information cost, since distributing/installing the shared state has a cost.
- This is a control experiment for further SDPN work, **not** proof of a new communications substrate or a workaround to information-theoretic limits.

Next: reproduce with independent, disconnected physical devices, independently seeded after disconnection, controlled blind trials and independently signed measurements. Preserve the preknown, blind and explicitly communicated XOR controls.
