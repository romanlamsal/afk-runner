---
status: accepted
---

# The spec base is proved before the first implementer

A run started on a red spec base: a broken test had landed on it directly. Every implementer was cut
from it and noticed the failure during self-verify. Each fixed it its own way, and the fixes
conflicted on rebase. One red test cost one fix and two resolve attempts. Nothing proved the base
before implementers started, because the gate only runs after the first merge (ADR-0008).

**Decision: `prove` is a run-level step and an action. It runs setup then verify in the gate
worktree once, after planning and before any `implement`.** Green lets the implement track start.
Red halts the run, names the spec base rather than a ticket as broken, and reports the failing log.

It is skipped once any ticket has merged onto the spec branch: every gate since has proved the
branch. An earlier green `prove` is not trusted on resume. The base is cut from local trunk
(ADR-0018) and may have moved, so a run with no merge re-proves. That makes "proved this process" a
parameter of `nextActions` (`proved`), held by the driver, and not something read from the log.
It is the one input besides `inFlight` and `draining` that the log cannot supply.

Like `plan`, it names no ticket (ADR-0028). `started` counts only events that name a ticket, so a
red proof leaves the run not started: the operator fixes the base and runs `--implement-only`
without `--resume`, as after `--plan-only`. No ticket is failed or skipped, and `finish` opens no PR
where nothing is verified.

## Considered options

- **An unlogged check in `start.ts`.** Rejected. It is invisible on the board, and it breaks
  ADR-0026: a step the decision function cannot see. The logged proof is visible: see the board
  line under *Consequences*.
- **Trust a recorded green on resume.** Rejected. The base may have moved since.

## Consequences

- Every run with no merge pays one extra setup and verify.
- A red base costs no agent invocation.
- The board shows the proof. Rows read only events naming their ticket, so `boardOf` derives a
  run-level line from the last ticketless event: drawn above the rows while the proof runs, is
  interrupted or is red (`proving spec base · 1m12s`, red with its reason), and gone once green.
  Read off the log, it is the same line in the runner, `--board-only` and a replay (ADR-0030,
  ADR-0034). It is the one line over the rows that comes and goes, so the block shifts by it once,
  when the proof goes green — before any row has anything to say. ADR-0031's height claim holds
  from then on.
