---
status: accepted
---

# A failed merge gets one prepare pass and one more attempt

Spec #44's run died at `merge:failed` on #130: a gate's autofixing linter had left the gate worktree
dirty, and the squash refused to overwrite it. Another session landed #130 by hand, with the
`afk-ticket` trailer. The resume then read `merge:failed` as terminal, which `repairFor` had made
it: only a failed implement, rebase or resolve earned a pass. So #130 counted as failed, the spec as
partial, and the run's last act was updating the draft. The PR writer never ran on a branch that
held every ticket.

**Decision: a failed `merge` is repaired like a failed rebase. It gets one prepare pass and one more
attempt, and the budget is counted off its own start events.** The retried merge opens with the
trailer cross-check, the same one that already covers a killed squash (ADR-0011). If the work is on
the spec branch, the merge records `ok` and the gate proves it. If it is not, the merge squashes
again. If that fails too, the ticket is failed for good.

The trailer still dispatches nothing. The log decides to retry the merge, and the cross-check only
says whether this ticket's squash has to happen.

## Considered options

- **A repair command, or a hand-written event.** Rejected. It is a second path for recovery,
  which ADR-0019 exists to rule out, and it asks the operator to write the log.
- **Read the trailer in the decision function.** Rejected. That would make the trailer a
  dispatcher, which ADR-0011 forbids, and it would need git inside a pure function.
- **Retry without a prepare pass.** Rejected for consistency with ADR-0012. The prepare pass is
  what makes one attempt different from the next, and its merge instruction already exists.

## Consequences

- A ticket at `merge:failed` costs up to one more agent invocation and one more squash.
- Mid-run, a retry does not help when the cause is outside the ticket, like a dirty gate worktree.
  It fails again and the ticket ends as it did before. A resume can still recover it: the start
  resets and cleans the gate worktree before anything is dispatched.
