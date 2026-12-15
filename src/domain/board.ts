import {
    brokenStep,
    type Conclusion,
    cameTo,
    implemented,
    type LifecycleEvent,
    MERGE_SIDE_STEPS,
    mergeSideStep,
    type Outcome,
    running,
    type Step,
    statusOf,
    unattempted,
    verified,
} from "./events.ts"
import type { Manifest, Ticket } from "./manifest.ts"

/**
 * The board: the view of a run, derived from what the run directory holds — the manifest, the event
 * log, when each running step last wrote, and whether the run's lock has a live holder — and an
 * instant handed in (ADR-0034). Every one of those is a file under `.afk/`, which is what lets the
 * view be drawn by anything that can read the run directory rather than only by the process running
 * it.
 *
 * Liveness is therefore the run's and never a step's: the lock says a run is alive, not which of its
 * steps is. Nothing here is written down, and what the driver holds and the run directory does not —
 * which of its steps has a process behind it — stays the driver's, because scheduling needs that and
 * a view does not.
 */

/**
 * The two tracks a run is made of (GLOSSARY.md). The view still says which one a ticket is on,
 * because the waiting derivation needs it; nothing in the layout reads it any more, since a row
 * spans every step whatever track it sits on (ADR-0031).
 */
export const TRACKS = ["implement", "merge"] as const

export type Track = (typeof TRACKS)[number]

/**
 * The steps a row carries, in the order a ticket takes them, and the same list on every row. A
 * ticket reaching the merge track therefore changes what its trail says rather than where its row
 * is, which is what lets one block hold the whole run (ADR-0031).
 *
 * The merge-side tail is read from where the schedule reads it, so that the board and the seriality
 * rule can never disagree about what the merge track is.
 *
 * `prepare` is not on the list, and that is the domain's existing rule rather than a new one: a pass
 * is never a step of its own on a row — it is read at the step it was sent to repair, which is the
 * step `onMergeTrack` already routes it by.
 */
export const TRAIL_STEPS: readonly Step[] = ["setup", "implement", ...MERGE_SIDE_STEPS]

/**
 * The weights a step is carried at, which is what makes a row answer three questions at once: what
 * has happened to this ticket, what is happening to it now, and what is still ahead of it.
 *
 * There are four of them, and the fourth is *Interrupted* (GLOSSARY.md): a step the log left running
 * that nothing is behind any more. ADR-0030 refused it because telling it from a step that is
 * happening took the driver's live action set, which is knowledge no reader of the run directory
 * has. The run lock is that knowledge written down (ADR-0034): with no live holder of the run, every
 * trailing `running` event was written by a process that is gone, and a board saying `running` about
 * one is stating something it can see is not so.
 *
 * It stays a reading of the run directory rather than of the driver: the lock is a file under
 * `.afk/`, so `--board-only` draws the same weights the runner does.
 */
export const STEP_STATES = ["settled", "running", "interrupted", "ahead"] as const

export type StepState = (typeof STEP_STATES)[number]

/**
 * What a step ended as. `running` is not one of them, and that is the distinction the board rests
 * on: a step that began is not a step that ended.
 */
export type SettledOutcome = Exclude<Outcome, "running">

/**
 * One step of a row's trail, at the weight that step is read at. A settled step carries what it
 * came to, so that a green step and a red one are different things on the row rather than the same
 * thing with a different word beside it.
 */
export type BoardStep =
    | { step: Step; state: "settled"; outcome: SettledOutcome }
    | { step: Step; state: "running" | "interrupted" | "ahead" }

/** One ticket's line. Every ticket of the spec has exactly one, from the first frame to the last. */
export type BoardRow = {
    ticket: number
    /**
     * The issue title as the manifest carries it. Nothing draws it: a fixed trail leaves a title
     * twenty-one columns on an eighty-column terminal, and the number identifies the row already
     * (ADR-0031). It stays on the view because the view is what the run knows about a ticket.
     */
    title: string
    track: Track
    /** The trail across every step, in the order a ticket takes them, whatever track it is on. */
    steps: readonly BoardStep[]
    /**
     * A ticket whose implementer reported back, with the merge track yet to take it. It carries no
     * position and the view carries no order, because there is no queue: the run computes only the
     * next one and computes it again every pass, so an order here would assert a sequence the run
     * has not committed to.
     */
    waiting: boolean
    /**
     * What the ticket came to, or nothing where the run has not brought it to anything yet. Read
     * from `cameTo` and never decided again here: the exit code and the pull request's draft flag
     * are read from that same classification, so a second one would let the board say verified
     * while the process said draft (`layers.md`, question 3).
     *
     * It is also where a ticket no repair would help arrives: the driver asks `repairFor` and
     * settles the ticket, and the row reads the conclusion the log then carries (ADR-0030).
     */
    conclusion: Conclusion | undefined
    /**
     * Why the ticket's last settled step came to what it did, where the event carried a reason at
     * all. It is free text and nothing branches on it (ADR-0011): it is here because off a terminal
     * a row is one line and that line is all the operator gets, so a step that failed has to be
     * able to say why on it.
     */
    detail: string | undefined
    /**
     * How long the step the log left running has been going, in milliseconds: from its start event
     * to the instant the view was derived at. Nothing where no step is running, so that a settled
     * row does not look busy — and nothing where the start event carried no instant a clock reads.
     *
     * It is read off the log and a clock handed in, never off a process, so a replay handed the
     * replayed instant reproduces it exactly. It says how long, not whether: within a live run a
     * step whose own process is gone counts up like one that is working (ADR-0034). What it never
     * does is count for a run nothing holds — that step is interrupted, and a figure counting up
     * beside it would say it is going.
     */
    elapsed: number | undefined
    /**
     * Whether the step the log left running has gone quiet: nothing written for longer than
     * `QUIET_AFTER_MS`. Silence is counted from the step's last write, as its own records carry it,
     * and from its start where it has written nothing yet — a step that has only just begun has not
     * gone quiet. Never quiet where no step is running, where the start carried no instant, or where
     * the run itself is not live — an interrupted step is not a step being waited on.
     *
     * It is the one weight the log alone cannot give, and it is still read off the run directory
     * rather than off a process: a step whose process is gone stops writing, so it goes quiet, which
     * is the thing an operator watching the elapsed figure count up could not tell (ADR-0034).
     */
    quiet: boolean
    /**
     * What a ticket not yet attempted is blocked by: each ticket of the spec it is blocked
     * by whose gate has not gone green, in the order the manifest lists them (GLOSSARY.md, *Blocked*).
     * Empty for a ticket the run has attempted, a skipped one included — its step is what the row
     * ends with, or its death — and for one whose every blocker is verified.
     *
     * It is read off the manifest and the log alone, so it says the same thing whether or not the
     * run is live: what a ticket waits on is not a question about a process.
     */
    blockedBy: readonly number[]
}

/**
 * A ticket nothing more will happen to, and that will not land. It is the row's marking and not a
 * block of its own: a dead ticket stays at the step it died at — a failed implementer on the
 * implement track, a reverted ticket on the merge track, a skipped ticket on the implement track —
 * which is what keeps the height the ticket count for the whole run.
 *
 * A verified ticket is settled too and is not dead: it stays listed, and that is what makes the
 * last frame the run's summary as well as its last state.
 */
export const dead = (row: BoardRow): boolean => row.conclusion === "failed" || row.conclusion === "skipped"

/**
 * The run-level step the log left unfinished or red: a step about the run rather than a ticket, so
 * no row reads it (ADR-0028). It is the proof of the spec base in practice — the one run-level step
 * that runs while the board owns the terminal (ADR-0044) — but nothing here is about `prove` by name.
 *
 * Its weights are a row step's, less *ahead*: a run-level step the log has not reached is no news,
 * and one that went green is no news either, so neither is carried at all.
 */
export type BoardRunStep =
    | {
          step: Step
          state: "settled"
          outcome: Exclude<SettledOutcome, "ok">
          /** Why it came to what it did, where the event gave a reason. */
          detail: string | undefined
      }
    | {
          step: Step
          state: "running"
          /**
           * How long it has been going, counted as a row's elapsed figure is: from its start event
           * to the instant handed in. Nothing where the start carried no instant a clock reads.
           */
          elapsed: number | undefined
      }
    | { step: Step; state: "interrupted" }

/**
 * What a run shows while it runs. The row set is the manifest's tickets, so it never grows, never
 * shrinks and never reorders. The run-level line over it is the one exception to a fixed height: it
 * is there while the proof runs or is red and gone once it is green, which happens before any row
 * has anything to say (ADR-0044).
 */
export type BoardView = {
    rows: readonly BoardRow[]
    /**
     * When the last thing happened, as the log's most recent event carries it, or nothing where the
     * log holds no event at all — a run that has not started has no last thing, and a placeholder
     * for one would be the board claiming something the log does not say.
     *
     * It is read off the event rather than from the instant the view is derived at, which is what
     * makes it the log's time and not the time now (ADR-0030). A row's elapsed figure is the only
     * thing the instant is used for (ADR-0034).
     */
    at: string | undefined
    /**
     * The run-level step the log's last ticketless event leaves running, interrupted or red, and
     * nothing where that event went green or there is none.
     */
    run: BoardRunStep | undefined
}

/**
 * What a notice is about, and so what it makes the footer say: a drain notice sets `Draining`, and
 * an error sets `Error` (ADR-0041). The kind is the notice's, never the adapter's guess from its text.
 */
export type BoardNoticeKind = "draining" | "error"

/** A line about the run itself rather than about a ticket, and what kind of line it is. */
export type BoardNotice = {
    kind: BoardNoticeKind
    line: string
}

/**
 * Where a view is shown. A driven port: the domain says what it needs, never how — a terminal
 * redraws a block, and off one there is nothing to draw on.
 *
 * Both calls are synchronous, return void and never throw. A terminal write must not be able to
 * fail a run, so an adapter that cannot write swallows it rather than raising through the driver's
 * loop.
 */
export type Board = {
    show: (view: BoardView) => void
    /**
     * A line about the run itself rather than about a ticket — the drain notice, or an error. The
     * board owns the terminal for the drive's duration, so whatever has something to say to the
     * operator while a run is going says it through here: two writers to one terminal is not a
     * design choice (ADR-0029).
     *
     * It arrives out of the loop's turn — a signal handler is the caller — so an adapter that draws
     * shows it at once rather than waiting for the next frame. Off a terminal there is no frame to
     * tear and the notice keeps its own stream.
     */
    notice: (notice: BoardNotice) => void
}

/**
 * The track a ticket is on: the implement track until a merge-side event has been written about it,
 * and the merge track from then on.
 *
 * It only ever moves the one way, and that falls out of the log being append-only: a merge-side
 * event is never unwritten, so a repair pass or a revert after one leaves the ticket where it is
 * rather than sending it back.
 */
const trackOf = (events: readonly LifecycleEvent[], ticket: number): Track =>
    events.some(event => event.ticket === ticket && mergeSideStep(event.step)) ? "merge" : "implement"

/**
 * What a step last came to for this ticket, or nothing where it has not come to anything. A step
 * that only ever began has settled on nothing, so the trail has nothing to carry for it.
 */
const outcomeAt = (events: readonly LifecycleEvent[], ticket: number, step: Step): SettledOutcome | undefined => {
    const outcome = events.findLast(
        event => event.ticket === ticket && event.step === step && event.outcome !== "running",
    )?.outcome
    return outcome === "running" ? undefined : outcome
}

/**
 * The step the log started for this ticket and has not ended, or nothing where its last event ended.
 * Whether a process is still behind this particular step is not asked and not answerable here: the
 * run's lock answers for the run, and that is as fine-grained as liveness gets (ADR-0034).
 *
 * It is read past a prepare pass, like every other reading of what a run left open: a pass is about
 * the step it was sent to, and that step is the one the trail carries it at (ADR-0012).
 */
const runningStep = (events: readonly LifecycleEvent[], ticket: number): Step | undefined =>
    running(events, ticket) ? brokenStep(events, ticket) : undefined

/** How long since a start event's instant, at `now`. */
const sinceStart = (at: string, now: Date): number | undefined => {
    const started = new Date(at).getTime()
    // An unreadable instant is no instant rather than time zero; a clock behind the log is no time.
    return Number.isNaN(started) ? undefined : Math.max(0, now.getTime() - started)
}

/**
 * How long the ticket's running step has been going at `now`, or nothing where it has none. The
 * start is the ticket's last event, because a ticket with a step running is one whose last word is
 * that step's start; a prepare pass is timed from its own start, since the pass is what is running.
 */
const elapsedOf = (events: readonly LifecycleEvent[], ticket: number, now: Date): number | undefined => {
    const last = statusOf(events, ticket)
    if (last?.outcome !== "running") {
        return undefined
    }
    return sinceStart(last.at, now)
}

/**
 * How long a running step may write nothing before its row says so. Long enough that an agent
 * thinking through a hard step, or a test suite between two lines of output, still reads as working;
 * short enough that a step nothing is behind any more is noticed well before an operator would give
 * up on it.
 */
export const QUIET_AFTER_MS = 3 * 60 * 1000

/**
 * When each running step last wrote, keyed by the path it writes to, as the run directory answered
 * it. A path it has no answer for is a step that has written nothing yet.
 */
export type LastWrites = ReadonlyMap<string, Date | undefined>

/**
 * Where the ticket's running step writes, or nothing where no step is running or the one that is
 * writes nowhere. It is read off the step's start event, which names its transcript or its command
 * log, so an agent step and a command step are found the same way.
 */
const writerOf = (events: readonly LifecycleEvent[], ticket: number): string | undefined => {
    const last = statusOf(events, ticket)
    return last?.outcome === "running" ? (last.transcriptPath ?? last.logPath) : undefined
}

/**
 * Every path a running step of the run is writing to: what has to be asked when each last wrote
 * before the view can say which of them has gone quiet.
 */
export const writers = (manifest: Manifest, events: readonly LifecycleEvent[]): readonly string[] =>
    manifest.tickets.flatMap(ticket => writerOf(events, ticket.number) ?? [])

/**
 * Whether the ticket's running step has written nothing for longer than `QUIET_AFTER_MS` at `now`.
 * Silence runs from its last write, and from its start where it has written nothing since: a write
 * the records place before the start belongs to an earlier attempt, never to this one.
 *
 * Handed no writes at all, it is never quiet: that is a board drawn without the run directory's
 * records to hand, and silence it cannot see is not silence it may claim.
 */
const quietOf = (
    events: readonly LifecycleEvent[],
    ticket: number,
    now: Date,
    writes: LastWrites | undefined,
): boolean => {
    const last = statusOf(events, ticket)
    if (writes === undefined || last?.outcome !== "running") {
        return false
    }
    const started = new Date(last.at).getTime()
    if (Number.isNaN(started)) {
        return false
    }
    const path = writerOf(events, ticket)
    const written = path === undefined ? undefined : writes.get(path)?.getTime()
    return now.getTime() - Math.max(started, written ?? started) > QUIET_AFTER_MS
}

/**
 * The reason the ticket's last settled event gave, where it gave one. The last settled event rather
 * than the last event that carried a detail: a reason belongs to the step it was written about, so
 * a step that ended saying nothing says nothing rather than inheriting an older step's words.
 */
const detailOf = (events: readonly LifecycleEvent[], ticket: number): string | undefined =>
    events.findLast(event => event.ticket === ticket && event.outcome !== "running")?.detail

/**
 * What the ticket is blocked by: nothing once the run has attempted it, and otherwise each of its
 * blockers that is a ticket of the spec and is not verified. A blocker the spec does not hold is one
 * the run never waits on (`schedule.ts`), so the row does not name it either.
 */
const blockersOf = (manifest: Manifest, events: readonly LifecycleEvent[], ticket: Ticket): readonly number[] =>
    unattempted(events, ticket.number)
        ? ticket.blockedBy.filter(
              blocker => manifest.tickets.some(candidate => candidate.number === blocker) && !verified(events, blocker),
          )
        : []

/**
 * A row's trail. A step the log started and has not ended is running while the run is live and
 * interrupted where it is not; a step the log has already settled has happened, and carries what it
 * came to; everything else is still ahead.
 *
 * The remainder of a row picked back up begins at its open step, so the operator reads what a resume
 * is about to do before it does it — and reads it as a step that is not happening, which is what a
 * log a dead process left behind is full of.
 */
const trailOf = (
    events: readonly LifecycleEvent[],
    ticket: number,
    open: Step | undefined,
    live: boolean,
): readonly BoardStep[] =>
    TRAIL_STEPS.map((step): BoardStep => {
        if (step === open) {
            return { step, state: live ? "running" : "interrupted" }
        }
        const outcome = outcomeAt(events, ticket, step)
        return outcome === undefined ? { step, state: "ahead" } : { step, state: "settled", outcome }
    })

/**
 * The run-level step, read off the log's last ticketless event. Running where the run is live,
 * interrupted where nothing holds it, settled where it ended — and nothing at all once it ended
 * green, because a proof that passed has nothing more to tell the operator.
 */
const runStepOf = (events: readonly LifecycleEvent[], now: Date, live: boolean): BoardRunStep | undefined => {
    const last = events.findLast(event => event.ticket === undefined)
    if (last === undefined || last.outcome === "ok") {
        return undefined
    }
    if (last.outcome !== "running") {
        return { step: last.step, state: "settled", outcome: last.outcome, detail: last.detail }
    }
    return live
        ? { step: last.step, state: "running", elapsed: sinceStart(last.at, now) }
        : { step: last.step, state: "interrupted" }
}

/**
 * The whole view, as a pure function of the manifest, the log, the instant it is derived at, when
 * each running step last wrote, where those are to hand, and whether the run is live. Every one of
 * them is handed in rather than read, so the same inputs are the same view wherever they are drawn —
 * a live run passes the time now, a replay the replayed instant (ADR-0034).
 *
 * @param live Whether anything holds the run's lock. The caller reads it off the lock and hands the
 * answer down: the domain says what a live run's board looks like, never how a process is found.
 * With nothing holding the run, every step the log left running belongs to a process that is gone.
 */
export const boardOf = (
    manifest: Manifest,
    events: readonly LifecycleEvent[],
    now: Date,
    writes: LastWrites | undefined,
    live: boolean,
): BoardView => ({
    // The log is append-only, so its last line is the last thing that happened: the order it was
    // written in is the order it happened in, and no event is ever rewritten (ADR-0011).
    at: events.at(-1)?.at,
    run: runStepOf(events, now, live),
    rows: manifest.tickets.map(ticket => {
        const track = trackOf(events, ticket.number)
        const open = runningStep(events, ticket.number)

        return {
            ticket: ticket.number,
            title: ticket.title,
            track,
            steps: trailOf(events, ticket.number, open, live),
            waiting: track === "implement" && implemented(events, ticket.number) && open === undefined,
            conclusion: cameTo(events, ticket.number),
            detail: detailOf(events, ticket.number),
            // Both are about a step that is going: an interrupted one is not, so it counts up
            // towards nothing and its silence is the silence of a step that has stopped.
            elapsed: live ? elapsedOf(events, ticket.number, now) : undefined,
            quiet: live && quietOf(events, ticket.number, now, writes),
            blockedBy: blockersOf(manifest, events, ticket),
        }
    }),
})
