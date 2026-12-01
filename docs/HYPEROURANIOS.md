# Hyperouranios — SDPN integration charter

Kindred Labs · Founder: Kindred Jermaine Cox · 2026-11-29

## Mission
Hyperouranios is the proposed SDPN logical space in which each enrolled port sees the identity and presence of every other enrolled port, excluding itself and without exposing other ports' contents. SDPN Visor is the enhanced virtualization engine responsible for port identities, addressing, execution environments, resource isolation and data representations. Zero-Point collapse and reconstruction are integrated research operations within Visor. The objective is exact destination reconstruction using the existing visibility relationship alone, without a separate payload transfer connection.

## Architecture and ownership
- SDPN remains the canonical network and `port://` identity authority. Reuse its existing Ed25519 identity and native naming interfaces; do not create a competing identity root.
- Hyperouranios owns the logical observation graph, versioned presence snapshots and port lifecycle semantics. A logical complete graph does not require a physical full mesh; use indexed membership and lazy peer enumeration, excluding the observer.
- Visor owns isolated virtual port execution and the collapse/reconstruct interface. Keep conventional compute virtualization separate from the experimental reconstruction claim; do not require hardware virtualization on Android.
- The dedicated companion repository is planned as `KindredKJ/hyperouranios` (creation not yet verified). SDPN owns the integration adapter and pins the companion's reviewed commit or release. The companion README must link back to this document and the [SDPN repository](https://github.com/KindredKJ/strata-data-port-network).
- Consult existing SDPN [native naming](PORT-URI-AND-NATIVE-NAMES.md), [architecture reconciliation](MASTER-ARCHITECTURE-RECONCILIATION-2026-10-13.md) and [verification status](VERIFICATION.md). Locate the actual Zero-Point implementation in the canonical source; do not silently substitute a hash or shared-seed generator.

## Agent execution plan
1. **Identity/visibility agent:** implement signed, revisioned membership and `observe(observer_id)` returning other port IDs and presence only; test self exclusion, membership convergence, spoofing, expiry, and no payload exposure.
2. **Visor agent:** implement isolated virtual ports, lifecycle operations and a versioned engine interface for collapse and reconstruct; preserve existing SDPN transports and clients. Provide Android Termux and Linux execution paths.
3. **Zero-Point agent:** inventory and integrate the actual engine from its authoritative source. Record provenance, exact commit and all dependencies. If the engine is unavailable, record that gap rather than emulating success.
4. **Evidence agent:** run three isolated processes and then independently operated hosts. Freeze shared state, generate unpredictable random payload at the source after setup, and compare destination output byte-for-byte after its result is committed. Include positive shared-seed and ordinary transport controls; monitor all IPC, network, storage, timing and metadata channels. Report payload-dependent bytes, errors, timing and hashes in machine-readable receipts. Keep visibility-only results distinct from transport-assisted results.
5. **Integration agent:** create the companion repository, add reciprocal documentation, versioned contracts, CI and reproducible commands; open an additive SDPN integration PR with compatibility tests. Do not advertise demonstrated teleportation until the independent evidence supports that claim.

## Acceptance
Three ports each see exactly two peers, no self or content disclosure, signed identity continuity, no regressions in existing clients, reproducible evidence with exact commit identifiers, and clearly separated experimental outcomes. A successful unpredictable-payload result requires independent reproduction and accounting for every information path. Negative findings guide research without stopping unrelated engineering.

Status: charter and planned interfaces; not an implemented hypervisor, proven teleportation mechanism or production release.
