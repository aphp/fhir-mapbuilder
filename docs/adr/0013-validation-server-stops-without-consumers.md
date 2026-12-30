# 13. The validation server stops when nobody uses it

Date: 2026-12-30

## Status

Accepted.

Comes from a grilling session on when the server starts.

## Context

The extension starts the validation server when an FML file is first opened, and the
user waits for it: 21 s and 31 s in two measurements, without an IG package. We want to
start it as soon as a folder that contains FML files is opened.

Every VS Code window shares one server, on one port. Today each window where the
extension is active calls `/shutdown` when it closes, even if other windows use the
server. Starting earlier activates the extension in more windows, so this would happen
more often. A window that crashes, on the other hand, leaves the server running, with
1.7 to 2.2 GB of memory.

## Decision

- **A window declares itself.** Once the server is ready, each window declares itself as
  a **server consumer** with an identifier of its own, and renews the declaration every
  20 s. A renewal is the same call as a declaration, so a restarted server learns its
  consumers again by itself. A renewal never starts a server.
- **A window withdraws** when it closes. If it crashes, its declaration expires after 60 s.
- **The server stops by itself** once it has had no consumer for 30 s. The delay also
  runs from the moment it is ready, for a window closed during the start. It lets a
  window reload without a new start.
- **Only a server started by the extension** does so. The extension says so when it
  launches it. A jar started by hand never stops for lack of consumers.
- **External agents are not consumers** (ADR 0011). A call in progress ends before the
  server stops, but does not keep it running afterwards.
- **Restarting is explicit.** A reload no longer restarts the server, so a command does.
  The extension offers it when the running server does not have its version, or was
  started with other values of `javaVmArgs` or `javaExecutablePath`. It never restarts
  the server on its own: another window may be in the middle of a validation run. When
  there are other consumers, the command says how many and asks to confirm.
- **The IG package is not compared**: it depends on the folder of each window, so two
  projects open at once would always differ.
- The declarations need the API token (ADR 0004). They stay out of the core, like
  `/health` and `/shutdown` (ADR 0012).

A server older than this decision does not know consumers. The window offers to restart
it and, when it closes, calls `/shutdown` as before.

## Considered options

- **Only the window that started the server stops it.** Rejected: if it closes first, it
  cuts the others off, and they wait for a new start.
- **Every window stops it**, as today. Rejected for the same reason, more often.
- **Nobody stops it.** Rejected: about 2 GB stay in use after VS Code is closed.
- **A connection kept open by each window**, whose end tells the server. Rejected: it
  sees a crash at once, but a cut has to be told apart from a closed window, and the
  server keeps a connection per window. 60 s is soon enough.
- **A file per window, with its process id.** Rejected: process ids are used again, and
  the server would have to look at the processes of the machine.
- **No delay before the stop.** Rejected: each reload of the only window would start the
  server again.

## Consequences

- The contract between the extension and the server grows: a change to it is tested on
  both sides.
- After the last window closes, the server stays for 30 s, or up to 90 s after a crash.
- A change to `javaVmArgs` or `javaExecutablePath` needs the restart command, no longer
  only a reload.
- An external agent loses the server when the last window closes, as today. It can use a
  jar started by hand.
