# SW06 — automatic event-triggered virtual-state control

Run from the Visor checkout while the existing local daemon is online and ports 1 and 2 are enrolled:

    ZPS_ROOT="$HOME/sdpn-zps-termux-v1" node scripts/visor-sw06.mjs README.md

The script pins the qualified Android ZPS commit bb1185dd82b7491464a996d2472ba3dd0c7df923 and runs separate A and B processes. B starts observing before A collapses the actual file. A publishes an authenticated ZPS representation to a fresh shared test vault, declares the collapse to Visor, then writes a signed binding between the event and the stored object. B observes the matching event and verifies the binding, verifies the empty destination vault cannot reconstruct, then reads the shared vault and reconstructs. The coordinator verifies exact bytes after both processes finish.

This is a positive shared-state control. The binding is a separate metadata channel and the encrypted vault and ephemeral run key are shared by explicit test design. No payload is preloaded in B, but B reads data from shared physical storage after collapse. Visor itself only handles its original metadata protocol and is neither restarted nor modified. The same Android UID is not an isolation boundary; no physical traffic capture or visibility-only reconstruction is claimed. The key is not written to disk; the test output file and receipt are retained privately, but the test vault cannot be decrypted after the run key is lost. No production keys or source vaults are reused.
