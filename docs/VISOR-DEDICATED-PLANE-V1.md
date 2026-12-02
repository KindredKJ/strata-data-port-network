# SDPN Visor — dedicated plane v1

Founder architecture: Visor occupies its own process/control plane, independent of Auxiliary, BRAINSTEM, SDPN services and external providers. Hyperouranios is its persistent logical world, not another workload co-hosted on the Visor plane. Ports install on their own hosts, enroll by proving possession of their native Ed25519 identity and become visible to every other enrolled port. Visibility is identity and enrollment presence, never payload contents.

This additive candidate implements a local dedicated daemon, a persistent world ID and membership, paginated self-excluding visibility, signed one-use challenges, automatic local enrollment, and destination-scoped collapse declarations. The daemon has no npm dependency or external service; the existing native identity module is bundled source. It uses loopback TCP for metadata, not data forwarding. A process boundary is not hardware virtualization or a hardened multi-tenant security boundary. Enrollment is open to local users able to reach the socket; do not expose the listener remotely. 'Enrolled' does not mean online/reachable. Persistent local storage and host Node/OS/power are required. One daemon per state directory; use the same configured port for restarts.

## Run on Termux/Linux (Node 22+)

```sh
node --test test/visor-dedicated-plane.test.mjs
node scripts/visor.mjs serve "$HOME/.sdpn-visor"
```

In another shell:

```sh
node scripts/visor.mjs install "$HOME/.sdpn-port-a"
node scripts/visor.mjs install "$HOME/.sdpn-port-b"
node scripts/visor.mjs observe "$HOME/.sdpn-port-a"
node scripts/visor.mjs health "$HOME/.sdpn-port-a"
node scripts/zero-point-isolation-proof.mjs
```

The existing Zero-Point harness remains unchanged. Collapse declarations are source assertions, not evidence of an executed collapse; they carry no payload or digest. No destination reconstruction adapter has been connected: the canonical engine that accepts an existing arbitrary source payload and reconstructs it from collapse observation alone was not found in the inspected main tree. Do not substitute deterministic generation or XOR controls for this operation. Next: locate and pin the actual engine, integrate it in isolated port processes, record exact reconstruction against source bytes, and account for every metadata/storage/IPC path. The virtual test does not require a second device. Remote onboarding and always-on host supervision remain later work; this candidate is not yet a continuously deployed service.

The test exercises 100 enrolled virtual identities, all-to-all observation, content exclusion, event scoping, world persistence and separate-process installation. It does not demonstrate isolation of all 100 OS processes, cryptographic server authentication, global connectivity or routing-free reconstruction.
