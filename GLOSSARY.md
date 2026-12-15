# afk

afk runs a whole spec's tickets unattended: it plans a DAG from the spec's tickets, implements
tickets in parallel, merges each onto one branch, resolves conflicts, verifies the assembled result
after every merge, and opens one pull request at the end.

## Work

**Spec**:
The GitHub issue whose tickets are the work of one run. Its number is the `<spec>` in every
branch and path afk creates.
_Avoid_: epic, feature, spec document

**Ticket**:
An issue belonging to the spec. The unit of work one implementer takes.
_Avoid_: task, subtask, story

**Slate**:
The set of tickets whose every blocker is verified, ordered by transitive dependent count — most
first — and recomputed after each verification. Not `docs/agents/issue-tracker.md`'s *Frontier
query*, which keys on closed blockers and unassigned issues.
_Avoid_: frontier, ready queue, wave, batch

## Git

**Spec base**:
The local branch a spec branch is cut from, and the branch its pull request is opened against.
Decided once, when the spec is planned, and recorded in the manifest. afk reads it, compares it
against its remote, and never moves it (ADR-0018, ADR-0032).
_Avoid_: trunk, base branch, main, master

**Spec branch**:
`afk/<spec>/spec` — the single branch every ticket lands on, and the only branch a run writes to.
_Avoid_: integration branch, layer branch, base branch

**Ticket branch**:
`afk/<spec>/t<n>` — the branch one implementer commits on.
_Avoid_: feature branch, work branch

**baseSha**:
The commit a ticket's worktree was cut from, and the base its implementer asserts it built on.
_Avoid_: base commit, fork point, merge base

**Abort**:
Taking a ticket's own worktree back off a rebase that did not land, leaving its commits intact. The
prepare agent's backward move, and the script's alone — the conflict resolver never aborts
(ADR-0005, ADR-0012). It is local to the ticket and is **not** a revert: nothing on the spec branch
moves.
_Avoid_: revert, roll back, undo, reset

**afk-ticket trailer**:
`afk-ticket: <spec>/<n>`, carried by each squash commit on the spec branch. The git-side record of
which ticket landed, and the only witness in the one window where the log cannot say whether a
squash landed — a cross-check that guards, never one that dispatches (ADR-0011).
_Avoid_: marker, tag, annotation

**afk-reverted trailer**:
`afk-reverted: <spec>/<n>`, carried by the revert commit that takes a ticket back off the spec
branch. The last trailer naming a ticket is the one that says where it stands, which is what keeps
"ask git which tickets landed" answerable after a revert (ADR-0009).
_Avoid_: rollback marker, undo tag

**Spec PR**:
The one pull request a spec has — spec branch into the spec base, squash-merged. The first run to
reach it opens it and every later run updates it, draft while the spec is partial and ready once it
is whole. Whole is read off the manifest's tickets, never off the spec issue. A draft is a backup of
the spec branch and nothing more, so one the operator closed is not replaced by another draft — only
a whole spec opens a new one. Opening or updating it is the last thing a run does, and merging it is
the operator's (ADR-0007, ADR-0040).
_Avoid_: layer PR, ticket PR, stack

**The push**:
Publishing the spec branch to its remote, once per run, immediately before the spec PR is opened or
updated. It is what
makes the pull request possible, and it is the only write besides the tracker's two that leaves the
machine — ADR-0013 counts writes to the *tracker*, and this is not one. It moves no branch and no
working tree; the upstream it records for the spec branch is the only local mark it leaves.
_Avoid_: publish, upload, sync

## Commands

**Setup**:
The command that prepares a checkout for use — pinned in the afkonfig, or else planner-derived.
_Avoid_: install, bootstrap, prepare

**Verify**:
The command that proves a checkout's integrity — pinned in the afkonfig, or else planner-derived.
_Avoid_: test, check, CI

**Afkonfig**:
`afkonfig.mts` at the repository's top level, checked in, pinning setup, verify, or both — afk's
config file, and "config" is a fine word for it: `afk config` is its command. Read only by an
invocation that plans; one that does not match its shape refuses the invocation (ADR-0039).
_Avoid_: settings, afk.config

**Pinned**:
A command set in the afkonfig, so the planner is not asked for it. It is still shown on the
confirmation screen like a derived one, and an edit there reaches the manifest, never the afkonfig
(ADR-0014).
_Avoid_: fixed, overridden

**Self-verify**:
An implementer running verify on its own work, inside its own session, before it reports back.
Produces no status.
_Avoid_: pre-check, validation, smoke test

**The gate**:
Setup then verify, run on the spec branch after a ticket merges into it. It asserts the integrity of
everything merged so far, and it is the only thing that produces `verified`.
_Avoid_: verification step, integration test, CI run

**Proving the branch**:
Running setup then verify in the gate worktree with nothing written down. It is what the gate does
before it records a verdict, and what the revert asks about the tip it leaves behind — where a green
is a statement about the ticket that just failed rather than one that passed (ADR-0009).
_Avoid_: re-gating, checking, validating

**Base proof**:
Proving the branch once, after planning and before the first implementer, so that a red spec base
halts the run instead of reaching every ticket. A run-level step: it names no ticket, so a red one
leaves the run not started. Skipped once any ticket has merged onto the spec branch (ADR-0044).
_Avoid_: pre-gate, baseline check, smoke test

**Gate worktree**:
The single long-lived worktree holding the spec branch checked out, and the sole writer to it.
_Avoid_: main worktree, scratch worktree

## Tracks

**Implement track**:
The rolling pool of implementer slots drawing from the slate.
_Avoid_: pool, layer, batch

**Merge track**:
The serial, single-writer sequence taking one ticket at a time from skip-check through rebase, merge
and gate.
_Avoid_: merge queue, merge worker

**Drain**:
Stopping a run without stopping what it is already doing: nothing new starts, every in-flight step
finishes and records its event, and the process then exits. What the first interrupt asks for, and
what a halt does on its way out. A merge a drain has already made is still gated, because the gate
is that merge's own proof rather than new work (ADR-0008). A drained run is a partial one, and opens
or updates the spec PR as a draft.
_Avoid_: graceful shutdown, soft stop, quiesce

**Critical path**:
The chain of steps whose durations add up to a run's wall-clock — each one waiting on the one before
it, from the first setup to the pull request. What any claim about a run's speed is measured against:
a change that does not shorten this shortens no run, however much work it saves beside it (ADR-0038).
Read back off the log like everything else, and never recorded.
_Avoid_: bottleneck, longest path, hot path

## State

A ticket's life is a state machine. The statuses below are its states; the steps are the moves
between them. A status is not stored and is not a word of its own in the log — it is a reading of
the last lifecycle event, which is a step and an outcome together.

**Step**:
The named thing recovery keys on: one move a ticket makes, or one thing a run does. A phase that can
be killed on its own, or that carries a budget of its own, is a step of its own (ADR-0022). Most are
also actions the decision function can give (ADR-0026); the run-level ones name no ticket
(ADR-0028).
_Avoid_: phase, stage, state

**Setup step**:
Claiming the ticket, cutting its worktree, copying environment files in and running setup —
everything an implement attempt does before an agent exists. Named for its last act, it is more than
the setup command, and it is a step so that being killed part-way through it is visible. It is never
repaired: a broken one is thrown away and cut again, on its own budget (ADR-0024).
_Avoid_: bootstrap, provisioning, pre-flight

**Attempt**:
One pass at one step of one ticket, carrying its own session where an agent runs it and none where
the step runs commands. A ticket's second implementer attempt is a different attempt from its first.
Nothing an attempt does happens before its start event.
_Avoid_: try, run, invocation

**Started**:
A spec whose log names a ticket, and so a spec a run has begun for. A spec that has only been
planned is not started, its log notwithstanding (ADR-0028).
_Avoid_: in progress, live, under way, open

**Event log**:
`events.jsonl` in the run directory — the append-only record of every lifecycle event, one per line.
It is the record of what was attempted and how far it got.
_Avoid_: state file, journal, history

**Lifecycle event**:
One appended record of a step, its outcome and the attempt's session, for one ticket — or for the
run, where the step is a run-level one and the event names no ticket (ADR-0028). Appended when a
step starts — before the step's first act, not before its agent's — and again when it ends. Never
rewritten.
_Avoid_: log line, transition, history entry

**Budget**:
How many attempts a step gets, counted off the log. A budget exists to stop a *failure* repeating,
and an attempt a kill left `running` never reported back, so it is not one: the fix budget counts
**answered** attempts, its terminal events (ADR-0009). The others count start events, and
`repairFor` passes a step nothing ended without asking its budget; only a setup's recut spends one
on a kill (ADR-0024). Nothing stores a counter, so nothing can hold one
that disagrees; a budget no step can be counted for is asserted rather than derivable, which is what
made `fix` a step (ADR-0022). Each step counts its own, except a resolve, which spends its rebase's.
_Avoid_: retry limit, attempt counter, quota

**Run boundary**:
A record in the event log, beside the lifecycle events, of where one process's hold on a run ended
and the next began. It is neither a step nor an outcome and names no ticket, so every derivation of
the log skips it; only a replay reads it. Its one form is a **resumption**: written when a start
continues a run that had begun and was consented to with `--resume`, before anything is dispatched.
A start that needed no consent — a plan followed by an implement — is a change of phase, not a
resumption. It is never written when a run stops, because the stops that matter leave no chance to
write one (ADR-0016), so the instant the old process went is unknown and the log says only that it
had.
_Avoid_: pause, marker, lifecycle marker, resume event

**Status**:
A ticket's last lifecycle event. Derived on read, never stored. A ticket left `running` is one whose
step began and never reported back.
_Avoid_: state, phase, stage

**Implemented**:
A ticket whose implementer reported back and whose work has gone no further. What the merge track
draws from, exactly as the slate draws from verified blockers.
_Avoid_: done, finished, complete, ready

**Conflicted**:
A ticket whose rebase git stopped part-way. A state of its own rather than a failure, because git
draws the distinction and afk only reads it (ADR-0025). It is where the conflict resolver starts.
_Avoid_: stuck, unmergeable, broken

**Verified**:
A ticket whose gate went green — the only status the slate accepts as a satisfied blocker.
_Avoid_: done, passed, green, complete

**Merged**:
A ticket squashed onto the spec branch whose gate has not yet run.
_Avoid_: landed, integrated, shipped

**Unverified**:
A ticket a step got through that the gate has not proven — implemented, or merged. What a run
reports beside verified, so that a partial run never reads as a finished one.
_Avoid_: pending, unproven, in progress

**Reverted**:
A ticket whose merge was taken back off the spec branch by a revert commit, after the gate stayed
red through the one fix attempt. It is a failed ticket: nothing more happens to it, and its
dependents are skipped.
_Avoid_: rolled back, undone, backed out

**Blocked**:
A ticket not yet attempted that has a blocker whose gate has not gone green — a blocker not yet
verified. What its board row ends with, naming each such blocker, in place of an elapsed figure. A
ticket whose blocker failed is skipped, not blocked.
_Avoid_: waiting, pending, queued

**Skipped**:
A ticket that will not land, because a blocker failed or was reverted.
_Avoid_: cancelled, dropped, blocked

**Failed**:
A ticket that was attempted, could not land, and that a later resume may repair.
_Avoid_: errored, broken, stuck

**Conclusion**:
What a ticket came to: verified, unverified, failed or skipped. One classification, decided in the
domain and nowhere else, because the run's summary, its exit code and the pull request's draft flag
all read it and a second route would let them disagree. A ticket never attempted or mid-step has
come to none.
_Avoid_: result, final status, verdict

**Board**:
What a run shows while it runs: every ticket of the spec, one row each, then its notices and its
footer. Over the rows, while a run-level step the log left open or red is about the run rather than
a ticket — the proof of the spec base — one line says so: `prove | 1m12s`, only `prove` coloured,
as a row colours its step, and its reason in place of the figure once red; it is gone once that
step is green (ADR-0044). On a terminal too short for it and for what afk printed around it, the
operator scrolls the whole; only the footer stays put. It has the terminal's alternate screen to itself while it runs,
and once the run is over it is drawn once more, whole, on the main screen. A row is the ticket's
number, its trail, and — where a step is running — how long that
step has been going (`| 58s`); where its ticket is blocked, what it is blocked by; a row with
neither ends at its trail. Derived from the run directory and an instant handed in, never from the
driver's in-flight set: a step the log left `running` is one whose end event is not written rather
than one that is certainly happening, and the elapsed figure counts up either way (ADR-0030,
ADR-0034). Whether that step is still writing is carried by colour: a step gone *quiet* draws as a
warning. Nothing about it is written down, and `afk <spec> --board-only` and a replay draw the same
board from the same run directory.
_Avoid_: dashboard, monitor, progress view, TUI

**Footer**:
The board's last line, always in view however far it is scrolled: when the last event happened,
prefixed `Error` once afk has reported one while the board was showing, and `Draining` once the
operator has interrupted the run — in that order whichever came first, so its words never move. Both
prefixes stay for the rest of the run.
_Avoid_: status line, status bar

**Notice**:
A line the run says about itself while the board is showing — the drain notice, an error — shown
under the board's rows in the order it arrived.
_Avoid_: message, alert, toast

**Trail**:
The steps on a board's row: every step of the run, in the order a ticket takes them, and the same on
every row whatever track the ticket is on. Its words never change; colour carries what has happened,
what was begun and what is still ahead, and may carry whether a running step is still writing
(ADR-0031). How long a step has run is not part of it: that figure comes after it, at the row's end.
_Avoid_: progress bar, timeline, breadcrumb

**Quiet**:
A running step that has written nothing for a while — three minutes. Read from the step's own
records, an agent's transcript or a command's log, each of which stamps every line with when it was
written; never from a file's modification time. It is evidence, not a verdict: a quiet step may be
thinking and may be dead, and the board says which it looks like rather than which it is (ADR-0034).
_Avoid_: stalled, hung, idle, dead

**Interrupted**:
A step the log left `running` that is not happening: its process is gone, and a resumed run's log is
full of them. The driver tells one from a step that is happening by its live action set (ADR-0019),
because it has to decide what to dispatch. **The board draws it too** (ADR-0034), and from the run
directory rather than from that set: with nobody holding the run's lock, every step the log left
running was started by a process that went with the run, so the board says so instead of saying
`running`. The two readings are of different grain and neither is the other's — the lock says a run
is alive, never which of its steps is.
_Avoid_: stale, orphaned, hung, zombie

**`.afk/`**:
The run directory — the event log, worktrees, agent transcripts. Machine-local; nothing in it is
expected to exist on another machine.
_Avoid_: cache, workspace, scratch

**Run lock**:
The run directory's claim that one afk process is running this spec, naming that process. A second
start refuses while its holder is live; a lock whose holder no longer exists is absent. Drawing the
board takes none and reads it: whether anything holds the run is what tells a step that is happening
from an *Interrupted* one (ADR-0034, ADR-0036).
_Avoid_: mutex, pidfile, session

**Takeover**:
Getting a live holder off a run, on a terminal and only on the operator's yes: the holder is sent its
own interrupt twice, waited for, and killed outright if it will not go (ADR-0035).
_Avoid_: steal, force, override

**Starting over**:
Taking a spec back to nothing: its worktrees, its branches local and remote, its pull request and
its run directory, all away in one act and without a prompt. It takes nothing back off the tracker —
a claim is never released (ADR-0013).
_Avoid_: reset, clean, wipe, rollback

## Tracker

**Claim**:
Assigning a ticket to the invoking user — the operation `docs/agents/issue-tracker.md` names. It is
the setup step's first act, so a ticket that is claimed always has an event. afk claims every ticket
it starts and never releases one.
_Avoid_: assign, lock, reserve

## Agent roles

**Implementer**:
The agent that produces commits for one ticket, on that ticket's branch in its own worktree.
_Avoid_: worker, builder, coder

**Conflict resolver**:
The agent that resolves a rebase conflict, in the ticket's own worktree.
_Avoid_: merger, rebaser

**Fix agent**:
The gate's single attempt to repair a red verify, constrained to fix the cause and never the signal.
Its one attempt is a budget, counted off the log's `fix` start events rather than asserted by the
code that calls it.
_Avoid_: repair agent, doctor, healer

**Prepare agent**:
The agent that makes a wrecked ticket fit for the normal track to pick up, before a retry mid-run or
before anything else on a resume. It never lands work. Three steps are never sent to it: `setup`,
which is recut instead; `fix`, which goes back to the gate; and `revert`, which is not undone.
_Avoid_: recovery agent, triage agent

**PR writer**:
The agent that writes a ready spec PR's title and summary. A draft has none (ADR-0040).
_Avoid_: summariser, scribe

**Agent profile**:
What one role is invoked with: the model and effort of the agent afk starts, and the model of the
agents that one spawns. One per role, and the only thing distinguishing two invocations besides the
prompt and the schema (ADR-0027).
_Avoid_: tier, agent config, model settings

**Fan-out**:
The agents a role's skills spawn inside its own invocation. afk starts one agent per attempt and
never any of these, so a fan-out is reached only through the profile the attempt was given.
_Avoid_: subagents, sub-tasks, children

## Code

**Layer**:
One division of afk's own source tree — `docs/agents/layers.md`'s sense, and the only sense the word
has here. It never means a batch of tickets: the schedule is a flat DAG worked by the slate
(ADR-0001).
_Avoid_: tier, ring, level
