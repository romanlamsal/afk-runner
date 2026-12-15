import { describe, expect, it } from "vitest"
import {
    boardFrame,
    boardWhole,
    boardWindow,
    elapsedText,
    offsetAbove,
    printedLines,
} from "../../src/cli/board-frame.ts"
import { type Line, type Role, type Span, textOf, widthOf } from "../../src/cli/board-span.ts"
import {
    type BoardNotice,
    type BoardRow,
    type BoardRunStep,
    type BoardStep,
    type BoardView,
    type SettledOutcome,
    TRAIL_STEPS,
    type Track,
} from "../../src/domain/board.ts"
import type { Conclusion, Step } from "../../src/domain/events.ts"

/**
 * The layout, and no palette: every assertion here is either the plain text of a line or the role a
 * span carries, and none of them holds an escape sequence. What a terminal makes of a role is the
 * colouring step's, and it is asserted beside it (ADR-0031, ADR-0033).
 *
 * Every rule of the frame has one test that is about it, and no rule has two. An expected line is
 * written out whole, because that is what makes a row readable as a row in a test; restating a
 * row's shape inside a test about something else is the row being read, not a second assertion of
 * it.
 */

/** Where one step of a trail stands: what it came to, or that it is running or still ahead. */
type Standing = SettledOutcome | "running" | "interrupted" | "ahead"

/**
 * A trail written the short way: every step of the run, in order, where it stands. A step left
 * unnamed is still ahead, because a row covers every step whatever track it is on.
 */
const trail = (steps: Partial<Record<Step, Standing>>): readonly BoardStep[] =>
    TRAIL_STEPS.map((step): BoardStep => {
        const standing = steps[step] ?? "ahead"
        return standing === "running" || standing === "interrupted" || standing === "ahead"
            ? { step, state: standing }
            : { step, state: "settled", outcome: standing }
    })

const row = (
    ticket: number,
    title: string,
    track: Track,
    steps: readonly BoardStep[],
    rest: {
        waiting?: boolean
        conclusion?: Conclusion
        elapsed?: number
        quiet?: boolean
        blockedBy?: readonly number[]
    } = {},
): BoardRow => ({
    ticket,
    title,
    track,
    steps,
    waiting: rest.waiting ?? false,
    conclusion: rest.conclusion,
    // Why a step came to what it did is the line adapter's to say: a row says it in a colour.
    detail: undefined,
    elapsed: rest.elapsed,
    quiet: rest.quiet ?? false,
    blockedBy: rest.blockedBy ?? [],
})

const IMPLEMENTING = trail({ setup: "ok", implement: "running" })

const MERGING = trail({ setup: "ok", implement: "ok", rebase: "ok", merge: "running" })

/** A view with a row on each track, which is the shape the one block has to hold. */
const VIEW: BoardView = {
    at: undefined,
    run: undefined,
    rows: [
        row(7, "Implement the slate", "merge", MERGING),
        row(108, "Rebase onto the spec branch", "implement", IMPLEMENTING),
    ],
}

const WIDE = 120

/** The one text a trail ever has, which is what every row of every frame reads as. */
const TRAIL = "setup implement rebase resolve merge gate fix revert"

/** A drain notice carrying the given line. */
const draining = (line: string): BoardNotice => ({ kind: "draining", line })

/** An error notice carrying the given line. */
const error = (line: string): BoardNotice => ({ kind: "error", line })

/** What a span of a given text asks to be read at, where the line carries one. */
const spanFor = (line: Line | undefined, text: string): Span | undefined => line?.find(span => span.text === text)

describe("boardFrame", () => {
    it("should hold every row in one block, one line each, with no heading between them", () => {
        // given
        const view = VIEW

        // when
        const lines = boardFrame(view, WIDE).map(textOf)

        // then
        expect(lines).toEqual([`    7  ${TRAIL}`, `  108  ${TRAIL}`])
    })

    it.each([
        ["a ticket on the implement track", row(7, "A ticket", "implement", IMPLEMENTING)],
        ["a ticket the merge track has taken", row(7, "A ticket", "merge", MERGING)],
    ] as const)("should write every step, in order, for %s, whatever track it is on", (_case, only) => {
        // given
        const view: BoardView = { at: undefined, run: undefined, rows: [only] }

        // when
        const [line] = boardFrame(view, WIDE).map(textOf)

        // then
        expect(line).toBe(`    7  ${TRAIL}`)
    })

    it.each([
        ["a settled step", trail({ setup: "ok" })],
        ["a step the log has not ended", trail({ setup: "running" })],
        ["a step still ahead", trail({})],
        ["a step that failed", trail({ setup: "failed" })],
    ] as const)("should write the same trail whatever %s is read at", (_case, steps) => {
        // given
        const view: BoardView = { at: undefined, run: undefined, rows: [row(7, "A ticket", "implement", steps)] }

        // when
        const [line] = boardFrame(view, WIDE).map(textOf)

        // then
        expect(line).toBe(`    7  ${TRAIL}`)
    })

    it("should keep a ticket that reached the merge track in the row it has always had", () => {
        // given: the same view twice, with its second ticket taken into the merge track
        const others = [row(7, "A ticket", "merge", MERGING)]
        const implementing: BoardView = {
            at: undefined,
            run: undefined,
            rows: [...others, row(108, "Another", "implement", IMPLEMENTING)],
        }
        const merging: BoardView = {
            at: undefined,
            run: undefined,
            rows: [...others, row(108, "Another", "merge", MERGING)],
        }
        const was = boardFrame(implementing, WIDE).findIndex(line => textOf(line).startsWith("  108"))

        // when
        const now = boardFrame(merging, WIDE).findIndex(line => textOf(line).startsWith("  108"))

        // then
        expect(now).toBe(was)
    })

    it("should say that a ticket the merge track has not taken yet is waiting", () => {
        // given
        const waiting = row(7, "A ticket", "implement", trail({ setup: "ok", implement: "ok" }), { waiting: true })

        // when
        const [line] = boardFrame({ at: undefined, run: undefined, rows: [waiting] }, WIDE).map(textOf)

        // then
        expect(line).toBe(`    7  ${TRAIL} waiting`)
    })

    it.each([
        ["a ticket whose implementer failed", trail({ setup: "ok", implement: "failed" }), "failed"],
        ["a ticket blocked by one that will not land", trail({ implement: "skipped" }), "skipped"],
    ] as const)("should mark %s dead where it died", (_case, steps, conclusion) => {
        // given
        const view: BoardView = {
            at: undefined,
            run: undefined,
            rows: [row(7, "A ticket", "implement", steps, { conclusion })],
        }

        // when
        const [line] = boardFrame(view, WIDE).map(textOf)

        // then
        expect(line).toBe(`    7  ${TRAIL} dead`)
    })

    it("should not mark a verified ticket dead", () => {
        // given
        const verified = row(7, "A ticket", "merge", trail({ gate: "ok" }), { conclusion: "verified" })

        // when
        const [line] = boardFrame({ at: undefined, run: undefined, rows: [verified] }, WIDE).map(textOf)

        // then
        expect(line).toBe(`    7  ${TRAIL}`)
    })

    it("should say nothing about repair beside a step the log left running", () => {
        // given: a revert no pass would pick up, which the trail now says nothing more about
        const stuck = row(7, "A ticket", "merge", trail({ rebase: "ok", revert: "running" }))

        // when
        const [line] = boardFrame({ at: undefined, run: undefined, rows: [stuck] }, WIDE).map(textOf)

        // then
        expect(line).toBe(`    7  ${TRAIL}`)
    })

    it.each([
        [7, "    7  "],
        [108, "  108  "],
        [12345, "12345  "],
    ] as const)("should write ticket %i right-aligned into five columns with no prefix", (ticket, written) => {
        // given
        const view: BoardView = {
            at: undefined,
            run: undefined,
            rows: [row(ticket, "A ticket", "implement", IMPLEMENTING)],
        }

        // when
        const [line] = boardFrame(view, WIDE).map(textOf)

        // then
        expect(line?.slice(0, written.length)).toBe(written)
    })

    it("should not render the issue title", () => {
        // given
        const view: BoardView = {
            at: undefined,
            run: undefined,
            rows: [row(7, "Implement the slate", "implement", IMPLEMENTING)],
        }

        // when
        const lines = boardFrame(view, WIDE).map(textOf)

        // then
        expect(lines.some(line => line.includes("Implement the slate"))).toBe(false)
    })

    it.each([
        ["a ticket being implemented", row(7, "A ticket", "implement", IMPLEMENTING)],
        ["a ticket being merged", row(108, "Another", "merge", MERGING)],
        ["a verified ticket", row(12345, "A third", "merge", trail({ gate: "ok" }), { conclusion: "verified" })],
    ] as const)("should hold %s within an eighty-column terminal, uncut", (_case, only) => {
        // given
        const view: BoardView = { at: undefined, run: undefined, rows: [only] }

        // when
        const [line] = boardFrame(view, 80).map(textOf)

        // then
        expect(line?.endsWith("...")).toBe(false)
    })

    it.each([[WIDE], [24], [8], [2]] as const)("should truncate rather than wrap at a width of %i", width => {
        // given
        const view: BoardView = {
            at: undefined,
            run: undefined,
            rows: [row(7, "A ticket", "implement", IMPLEMENTING)],
        }

        // when
        const lines = boardFrame(view, width)

        // then
        expect(lines.every(line => widthOf(line) <= width)).toBe(true)
    })

    it("should mark a truncated row as cut", () => {
        // given
        const view: BoardView = { at: undefined, run: undefined, rows: [row(7, "A ticket", "implement", IMPLEMENTING)] }

        // when
        const lines = boardFrame(view, 32).map(textOf)

        // then
        expect(lines).toContain("    7  setup implement rebase...")
    })
})

/** The run-level step, over the rows: what the run itself is doing, which no row reads (ADR-0044). */
describe("boardFrame: the run-level step", () => {
    it.each([
        ["running", { step: "prove", state: "running", elapsed: 72_000 }, "prove | 1m12s"],
        ["interrupted", { step: "prove", state: "interrupted" }, "prove"],
        [
            "red",
            { step: "prove", state: "settled", outcome: "failed", detail: "verify exited 1" },
            "prove | verify exited 1",
        ],
    ] as const satisfies readonly (readonly [string, BoardRunStep, string])[])(
        "should draw a proof %s as one line above the rows",
        (_case, run, expected) => {
            // given
            const view: BoardView = { ...VIEW, run }

            // when
            const lines = boardFrame(view, WIDE).map(textOf)

            // then
            expect(lines).toEqual([expected, `    7  ${TRAIL}`, `  108  ${TRAIL}`])
        },
    )

    it.each([
        ["running", { step: "prove", state: "running", elapsed: 72_000 }, "running"],
        ["interrupted", { step: "prove", state: "interrupted" }, "interrupted"],
        ["red", { step: "prove", state: "settled", outcome: "failed", detail: "verify exited 1" }, "failed"],
    ] as const satisfies readonly (readonly [string, BoardRunStep, Role])[])(
        "should read only the step's name at the role of a proof %s, as a row reads its step",
        (_case, run, role) => {
            // given
            const view: BoardView = { ...VIEW, run }

            // when
            const [line] = boardFrame(view, WIDE)

            // then
            expect(line?.filter(span => span.role !== "plain")).toEqual([{ text: "prove", role }])
        },
    )
})

/** How long a running step has been going, at the end of its row and nowhere else (ADR-0034). */
describe("boardFrame: the elapsed figure", () => {
    it("should end a row with a running step in how long it has been going", () => {
        // given
        const busy = row(7, "A ticket", "implement", IMPLEMENTING, { elapsed: 58_000 })

        // when
        const [line] = boardFrame({ at: undefined, run: undefined, rows: [busy] }, WIDE).map(textOf)

        // then
        expect(line).toBe(`    7  ${TRAIL} | 58s`)
    })

    it("should end a row with nothing running in its trail", () => {
        // given
        const settled = row(7, "A ticket", "implement", trail({ setup: "ok", implement: "ok" }))

        // when
        const [line] = boardFrame({ at: undefined, run: undefined, rows: [settled] }, WIDE).map(textOf)

        // then
        expect(line).toBe(`    7  ${TRAIL}`)
    })

    it("should leave the trail's words where they were", () => {
        // given
        const busy = row(7, "A ticket", "implement", IMPLEMENTING, { elapsed: 3_600_000 })
        const idle = row(8, "A ticket", "implement", IMPLEMENTING)

        // when
        const lines = boardFrame({ at: undefined, run: undefined, rows: [busy, idle] }, WIDE).map(textOf)

        // then
        expect(lines.map(line => line.slice(0, 7 + TRAIL.length))).toEqual([`    7  ${TRAIL}`, `    8  ${TRAIL}`])
    })

    it.each([[0], [59_000], [3_600_000]] as const)(
        "should keep the frame's height the ticket count at %i ms",
        elapsed => {
            // given
            const rows = [7, 8, 9].map(ticket => row(ticket, "A ticket", "implement", IMPLEMENTING, { elapsed }))

            // when
            const lines = boardFrame({ at: undefined, run: undefined, rows }, WIDE)

            // then
            expect(lines).toHaveLength(3)
        },
    )
})

/** What a ticket not yet attempted is blocked by, at the end of its row where the elapsed figure goes. */
describe("boardFrame: what a ticket is blocked by", () => {
    it.each([
        ["one blocker", [12], "blocked by #12"],
        ["several blockers", [12, 15], "blocked by #12 #15"],
    ] as const)("should end a row with %s in them", (_case, blockedBy, expected) => {
        // given
        const blocked = row(14, "A ticket", "implement", trail({}), { blockedBy })

        // when
        const [line] = boardFrame({ at: undefined, run: undefined, rows: [blocked] }, WIDE).map(textOf)

        // then
        expect(line).toBe(`   14  ${TRAIL} | ${expected}`)
    })

    it("should read the blockers as plain", () => {
        // given
        const blocked = row(14, "A ticket", "implement", trail({}), { blockedBy: [12] })

        // when
        const [line] = boardFrame({ at: undefined, run: undefined, rows: [blocked] }, WIDE)

        // then
        expect(spanFor(line, "blocked by #12")?.role).toBe("plain")
    })
})

/** Whether the running step is still writing, carried by colour and never by the words (ADR-0031). */
describe("boardFrame: a step gone quiet", () => {
    it.each([
        ["still writing", false, "running"],
        ["gone quiet", true, "quiet"],
    ] as const)("should read the running step of a row %s as %s", (_case, quiet, role) => {
        // given
        const busy = row(7, "A ticket", "implement", IMPLEMENTING, { elapsed: 58_000, quiet })

        // when
        const [line] = boardFrame({ at: undefined, run: undefined, rows: [busy] }, WIDE)

        // then
        expect(spanFor(line, "implement")?.role).toBe(role)
    })

    it.each([
        ["still writing", false, "plain"],
        ["gone quiet", true, "quiet"],
    ] as const)("should read the elapsed figure of a row %s as %s", (_case, quiet, role) => {
        // given
        const busy = row(7, "A ticket", "implement", IMPLEMENTING, { elapsed: 58_000, quiet })

        // when
        const [line] = boardFrame({ at: undefined, run: undefined, rows: [busy] }, WIDE)

        // then
        expect(spanFor(line, "58s")?.role).toBe(role)
    })

    it("should write an interrupted row in the words a running one is written in", () => {
        // given
        const rows = [IMPLEMENTING, trail({ setup: "ok", implement: "interrupted" })].map(steps =>
            row(7, "A ticket", "implement", steps),
        )

        // when
        const [running, interrupted] = rows.map(
            one => boardFrame({ at: undefined, run: undefined, rows: [one] }, WIDE).map(textOf)[0],
        )

        // then
        expect(interrupted).toBe(running)
    })

    it("should write a quiet row in the words a writing one is written in", () => {
        // given
        const rows = [false, true].map(quiet =>
            row(7, "A ticket", "implement", IMPLEMENTING, { elapsed: 58_000, quiet }),
        )

        // when
        const [writing, quiet] = rows.map(
            one => boardFrame({ at: undefined, run: undefined, rows: [one] }, WIDE).map(textOf)[0],
        )

        // then
        expect(quiet).toBe(writing)
    })
})

describe("elapsedText", () => {
    it.each([
        [0, "0s"],
        [999, "0s"],
        [58_000, "58s"],
        [59_999, "59s"],
        [60_000, "1m00s"],
        [245_000, "4m05s"],
        [3_599_000, "59m59s"],
        [3_600_000, "1h00m"],
        [3_720_000, "1h02m"],
        [90_000_000, "25h00m"],
    ] as const)("should write %i ms as %s", (ms, written) => {
        // given
        const elapsed = ms

        // when
        const text = elapsedText(elapsed)

        // then
        expect(text).toBe(written)
    })
})

/**
 * The footer is what is about the run rather than about a ticket, and it sits under every row. It
 * may grow — a notice arrives, and a long one takes several lines — and growing moves nothing above
 * it, because the writer redraws the whole frame every time (ADR-0029, ADR-0042).
 */
describe("boardFrame: the footer", () => {
    const AT = "2026-09-15T11:18:38.314Z"

    it("should say nothing about time where the log holds no event", () => {
        // given
        const view = VIEW

        // when
        const lines = boardFrame(view, WIDE).map(textOf)

        // then
        expect(lines.some(line => line.includes("last event"))).toBe(false)
    })

    it("should put the notice under the rows and the last event's timestamp beneath it, last", () => {
        // given
        const view: BoardView = { ...VIEW, at: AT }

        // when
        const lines = boardFrame(view, WIDE, [draining("afk: interrupted")]).map(textOf)

        // then
        expect(lines.slice(-2)).toEqual(["afk: interrupted", `Draining - last event ${AT}`])
    })

    it("should move no row when a notice arrives", () => {
        // given
        const view: BoardView = { ...VIEW, at: AT }
        const before = boardFrame(view, WIDE).map(textOf)

        // when
        const after = boardFrame(view, WIDE, [draining("afk: interrupted")]).map(textOf)

        // then
        expect(after.slice(0, VIEW.rows.length)).toEqual(before.slice(0, VIEW.rows.length))
    })

    it("should wrap a notice too long for the terminal rather than truncate it", () => {
        // given
        const notice = "afk: interrupted — starting nothing new"

        // when
        const lines = boardFrame(VIEW, 20, [draining(notice)]).map(textOf)

        // then
        expect(lines.slice(VIEW.rows.length, -1).join(" ")).toBe(notice)
    })

    it.each([[WIDE], [20], [8], [1]] as const)("should hold the footer within a width of %i", width => {
        // given
        const view: BoardView = { ...VIEW, at: AT }

        // when
        const lines = boardFrame(view, width, [
            error("afk: failed"),
            draining("afk: interrupted — starting nothing new"),
        ])

        // then
        expect(lines.every(line => widthOf(line) <= width)).toBe(true)
    })

    it("should break a word no terminal of that width could hold", () => {
        // given
        const view: BoardView = { ...VIEW, at: AT }

        // when
        const lines = boardFrame(view, 8).map(textOf)

        // then
        expect(lines.slice(VIEW.rows.length)).toEqual(["last", "event", "2026-09-", "15T11:18", ":38.314Z"])
    })

    it.each([
        ["a drain notice", [draining("afk: interrupted")], `Draining - last event ${AT}`],
        ["an error", [error("afk: failed")], `Error - last event ${AT}`],
        [
            "an error after draining",
            [draining("afk: interrupted"), error("afk: failed")],
            `Error - Draining - last event ${AT}`,
        ],
        [
            "a second drain notice",
            [draining("afk: interrupted"), draining("afk: again")],
            `Draining - last event ${AT}`,
        ],
    ] as const)("should prefix the footer once given %s", (_case, notices, footer) => {
        // given
        const view: BoardView = { ...VIEW, at: AT }

        // when
        const lines = boardFrame(view, WIDE, notices).map(textOf)

        // then
        expect(lines.at(-1)).toBe(footer)
    })

    it("should say Draining where the log holds no event yet", () => {
        // given
        const view = VIEW

        // when
        const lines = boardFrame(view, WIDE, [draining("afk: interrupted")]).map(textOf)

        // then
        expect(lines.at(-1)).toBe("Draining")
    })

    it("should put the notices under the rows in the order they arrived", () => {
        // given
        const view = VIEW

        // when
        const lines = boardFrame(view, WIDE, [draining("afk: interrupted"), error("afk: failed")]).map(textOf)

        // then
        expect(lines.slice(VIEW.rows.length, -1)).toEqual(["afk: interrupted", "afk: failed"])
    })

    it.each([
        ["Draining", "draining"],
        ["Error", "failed"],
        ["last", "plain"],
    ] as const)("should give the footer's %s the role %s", (text, role) => {
        // given
        const view: BoardView = { ...VIEW, at: AT }

        // when
        const footer = boardFrame(view, WIDE, [draining("afk: interrupted"), error("afk: failed")]).at(-1)

        // then
        expect(spanFor(footer, text)?.role).toBe(role)
    })
})

/**
 * The frame fitted to a window: `rows - 1` lines at most, the footer pinned as the last of them, and
 * the rows and notices above it the scrolled content, with a marker wherever some of it is hidden
 * (ADR-0041). The content is read off the whole frame, so that only the slicing is asserted here.
 */
describe("boardWindow", () => {
    const AT = "2026-09-15T11:18:38.314Z"

    /** Thirteen tickets, which is the spec whose board leaked into scrollback (#66). */
    const TALL: BoardView = {
        at: AT,
        run: undefined,
        rows: Array.from({ length: 13 }, (_, index) => row(21 + index, "A ticket", "implement", IMPLEMENTING)),
    }

    /** The scrolled content as the whole frame has it: everything but the footer. */
    const content = (view: BoardView, notices?: readonly BoardNotice[]): readonly string[] =>
        boardFrame(view, WIDE, notices).map(textOf).slice(0, -1)

    it.each([[40], [13], [8], [3], [2], [1]] as const)(
        "should draw no more than one line fewer than a window of %i rows",
        rows => {
            // given
            const view = TALL

            // when
            const { lines } = boardWindow(view, { width: WIDE, rows, offset: 0 })

            // then
            expect(lines.length).toBeLessThanOrEqual(Math.max(rows - 1, 0))
        },
    )

    it("should draw a board that fits whole, ending in its footer", () => {
        // given
        const view = TALL

        // when
        const { lines } = boardWindow(view, { width: WIDE, rows: 40, offset: 0 })

        // then
        expect(lines.map(textOf)).toEqual(boardFrame(view, WIDE).map(textOf))
    })

    it("should pin the footer as the window's last line where the content is cut", () => {
        // given
        const view = TALL

        // when
        const { lines } = boardWindow(view, { width: WIDE, rows: 8, offset: 3 })

        // then
        expect(lines.map(textOf).at(-1)).toBe(`last event ${AT}`)
    })

    it("should open at the board's first row", () => {
        // given
        const view = TALL

        // when
        const { lines } = boardWindow(view, { width: WIDE, rows: 8, offset: 0 })

        // then
        expect(lines.map(textOf)[0]).toBe(content(view)[0])
    })

    it.each([
        [0, [...content(TALL).slice(0, 5), "↓ 8 more"]],
        // One line further down than the top is every line one further up: the marker takes the line
        // it stands on, rather than a line of its own that would leave the first step moving nothing.
        [1, ["↑ 2 more", ...content(TALL).slice(2, 6), "↓ 7 more"]],
        [3, ["↑ 4 more", ...content(TALL).slice(4, 8), "↓ 5 more"]],
        [7, ["↑ 8 more", ...content(TALL).slice(8)]],
    ] as const)("should announce what is hidden at an offset of %i", (offset, expected) => {
        // given
        const view = TALL

        // when
        const { lines } = boardWindow(view, { width: WIDE, rows: 8, offset })

        // then
        expect(lines.map(textOf).slice(0, -1)).toEqual(expected)
    })

    it.each([
        [-5, 0],
        [4, 4],
        [99, 7],
    ] as const)("should clamp an offset of %i to %i", (offset, clamped) => {
        // given
        const view = TALL

        // when
        const framed = boardWindow(view, { width: WIDE, rows: 8, offset })

        // then
        expect(framed.offset).toBe(clamped)
    })

    it("should clamp every offset of a board that fits to its first line", () => {
        // given
        const view = TALL

        // when
        const framed = boardWindow(view, { width: WIDE, rows: 40, offset: 5 })

        // then
        expect(framed.offset).toBe(0)
    })

    it("should scroll the notice with the rows, under them", () => {
        // given
        const notice = "afk: interrupted"

        // when
        const { lines } = boardWindow(TALL, { width: WIDE, rows: 8, offset: 99, notices: [draining(notice)] })

        // then
        expect(lines.map(textOf).slice(-2)).toEqual([notice, `Draining - last event ${AT}`])
    })

    it.each([[0], [4], [99]] as const)("should keep Draining in the pinned footer at an offset of %i", offset => {
        // given
        const notices = [draining("afk: interrupted")]

        // when
        const { lines } = boardWindow(TALL, { width: WIDE, rows: 8, offset, notices })

        // then
        expect(lines.map(textOf).at(-1)).toBe(`Draining - last event ${AT}`)
    })

    it("should open at the board's first row, behind the lines printed before it", () => {
        // given
        const before = ["spec #66: afk/66/spec cut from main", "gate:   .afk/66/gate"]

        // when
        const { lines } = boardWindow(TALL, { width: WIDE, rows: 8, offset: undefined, before })

        // then
        expect(lines.map(textOf).slice(0, 2)).toEqual(["↑ 2 more", content(TALL)[0]])
    })

    it("should hide the rest of a wrapped line under the top marker rather than leave its tail showing", () => {
        // given: a printed line two rows long, whose first row the marker stands on at an offset of 1
        const before = ["spec #66: afk/66/spec cut from main", `pull request: ${"x".repeat(WIDE)}`]

        // when
        const { lines } = boardWindow(TALL, { width: WIDE, rows: 8, offset: 1, before })

        // then
        expect(lines.map(textOf).slice(0, 2)).toEqual(["↑ 3 more", content(TALL)[0]])
    })

    it("should keep the window's height, the footer pinned, where the top marker hides the rest of a wrapped line", () => {
        // given: at the last offset the marker stands on the first row of a line two rows long
        const after = [`pull request: ${"x".repeat(WIDE)}`, "a", "b", "c", "d"]

        // when
        const { lines } = boardWindow(TALL, { width: WIDE, rows: 8, offset: 99, after })

        // then
        expect(lines.map(textOf)).toEqual(["↑ 15 more", "a", "b", "c", "d", "", `last event ${AT}`])
    })

    it.each([
        ["one line up, where nothing is wrapped", 5, 4],
        ["past the rows of a wrapped line that the top marker hides as one", 2, 0],
    ] as const)("should go %s from an offset of %i to %i", (_name, offset, expected) => {
        // given: a printed line two rows long, under a line of its own
        const before = ["spec #66: afk/66/spec cut from main", `pull request: ${"x".repeat(WIDE)}`]

        // when
        const above = offsetAbove(TALL, { width: WIDE, rows: 8, offset, before })

        // then
        expect(above).toBe(expected)
    })

    it("should open a window with room for one line on the board's first row, with no marker to take it", () => {
        // given
        const before = ["spec #66: afk/66/spec cut from main", "gate:   .afk/66/gate"]

        // when
        const { lines } = boardWindow(TALL, { width: WIDE, rows: 3, offset: undefined, before })

        // then
        expect(lines.map(textOf)).toEqual([content(TALL)[0], `last event ${AT}`])
    })

    it("should scroll the lines printed before the board above its rows", () => {
        // given
        const before = ["spec #66: afk/66/spec cut from main", "gate:   .afk/66/gate"]

        // when
        const { lines } = boardWindow(TALL, { width: WIDE, rows: 8, offset: 0, before })

        // then
        expect(lines.map(textOf).slice(0, 3)).toEqual([...before, content(TALL)[0]])
    })

    it("should scroll the lines printed after the board under its notice", () => {
        // given
        const notice = draining("afk: interrupted")
        const after = ["draft pull request opened: https://github.com/o/r/pull/1"]

        // when
        const { lines } = boardWindow(TALL, { width: WIDE, rows: 8, offset: 99, notices: [notice], after })

        // then
        expect(lines.map(textOf).slice(-3)).toEqual([notice.line, ...after, `Draining - last event ${AT}`])
    })

    it("should keep a line for the footer before the log holds any event", () => {
        // given
        const view: BoardView = { ...TALL, at: undefined }

        // when
        const { lines } = boardWindow(view, { width: WIDE, rows: 8, offset: 0 })

        // then
        expect(lines.map(textOf).at(-1)).toBe("")
    })
})

/**
 * The last paint: everything afk printed with the board in the middle of it, unclipped, the footer
 * directly under the rows and the lines printed after the board last (ADR-0041).
 */
describe("boardWhole", () => {
    const AT = "2026-09-15T11:18:38.314Z"
    const ROWS = Array.from({ length: 13 }, (_, index) => row(21 + index, "A ticket", "implement", IMPLEMENTING))
    const TALL: BoardView = { at: AT, run: undefined, rows: ROWS }
    const rowsOf = boardFrame({ at: undefined, run: undefined, rows: ROWS }, WIDE).map(textOf)

    it("should paint every line, in order, with the footer under the rows", () => {
        // given
        const before = ["gate:   .afk/66/gate"]
        const notice = draining("afk: interrupted")
        const after = ["pull request opened: https://github.com/o/r/pull/1"]

        // when
        const lines = boardWhole(TALL, { width: WIDE, notices: [notice], before, after })

        // then
        expect(lines.map(textOf)).toEqual([...before, ...rowsOf, `Draining - last event ${AT}`, notice.line, ...after])
    })
})

/**
 * A printed line is laid out as the terminal wraps it: cut every width, whatever it holds.
 */
describe("printedLines", () => {
    it.each([
        ["", 10, [""]],
        ["  gate", 10, ["  gate"]],
        ["abcdefghij", 10, ["abcdefghij"]],
        ["https://x.y/pull/12", 10, ["https://x.", "y/pull/12"]],
        ["setup:\nverify:", 10, ["setup:", "verify:"]],
    ] as const)("should lay %j out at a width of %i as %j", (text, width, expected) => {
        // given
        const room = width

        // when
        const lines = printedLines(text, room)

        // then
        expect(lines.map(textOf)).toEqual(expected)
    })
})

/**
 * The layout hands out spans, and this is where they are read as spans rather than as the text they
 * carry: what each part of a row is, as the role it is given. No assertion here holds an escape
 * sequence — what a terminal makes of a role is the colouring step's (ADR-0031, ADR-0033).
 */
describe("boardFrame: what a row asks to be read at", () => {
    it("should hand a row out as the parts it is made of, each in a span of its own", () => {
        // given
        const view: BoardView = { at: undefined, run: undefined, rows: [row(7, "A ticket", "implement", IMPLEMENTING)] }

        // when
        const [line] = boardFrame(view, WIDE)

        // then
        expect(line?.map(span => span.text)).toEqual([
            "    ",
            "7",
            "  ",
            "setup",
            " ",
            "implement",
            " ",
            "rebase",
            " ",
            "resolve",
            " ",
            "merge",
            " ",
            "gate",
            " ",
            "fix",
            " ",
            "revert",
        ])
    })

    it.each([
        ["a step still ahead", "ahead", "ahead"],
        ["a step the log started and has not ended", "running", "running"],
        ["a step a run nothing holds left open", "interrupted", "interrupted"],
        ["a settled step that went well", "ok", "plain"],
        ["a settled conflicted step", "conflicted", "conflicted"],
        ["a settled failed step", "failed", "failed"],
        ["a settled skipped step", "skipped", "skipped"],
    ] as const)("should read %s as its own role", (_case, standing, role) => {
        // given
        const view: BoardView = {
            at: undefined,
            run: undefined,
            rows: [row(7, "A ticket", "implement", trail({ resolve: standing }))],
        }

        // when
        const [line] = boardFrame(view, WIDE)

        // then
        expect(spanFor(line, "resolve")?.role).toBe(role)
    })

    it.each([
        ["a ticket the gate has proven", "verified", "verified"],
        ["a ticket that broke", "failed", "failed"],
        ["a ticket a blocker took down with it", "skipped", "skipped"],
        ["a ticket that landed unproven", "unverified", "plain"],
    ] as const)("should read the number of %s as the run's verdict on it", (_case, conclusion, role) => {
        // given
        const view: BoardView = {
            at: undefined,
            run: undefined,
            rows: [row(7, "A ticket", "merge", trail({ gate: "ok" }), { conclusion })],
        }

        // when
        const [line] = boardFrame(view, WIDE)

        // then
        expect(spanFor(line, "7")?.role).toBe(role)
    })

    it("should read a ticket the run has brought to nothing yet as plain", () => {
        // given
        const view: BoardView = { at: undefined, run: undefined, rows: [row(7, "A ticket", "implement", IMPLEMENTING)] }

        // when
        const [line] = boardFrame(view, WIDE)

        // then
        expect(spanFor(line, "7")?.role).toBe("plain")
    })

    it("should mark a dead ticket at the verdict its number carries", () => {
        // given
        const skipped = row(7, "A ticket", "implement", trail({ setup: "ok" }), { conclusion: "skipped" })

        // when
        const [line] = boardFrame({ at: undefined, run: undefined, rows: [skipped] }, WIDE)

        // then
        expect(spanFor(line, "dead")?.role).toBe("skipped")
    })

    it("should give verified to nothing but the number of a ticket the gate proved", () => {
        // given: every row a run has, verified and unverified, alongside every settled outcome
        const view: BoardView = {
            at: undefined,
            run: undefined,
            rows: [
                row(7, "A ticket", "merge", trail({ gate: "ok" }), { conclusion: "verified" }),
                row(108, "Another", "merge", trail({ resolve: "conflicted", merge: "failed", fix: "skipped" })),
                row(12345, "A third", "implement", IMPLEMENTING),
            ],
        }

        // when
        const verified = boardFrame(view, WIDE).flatMap(line => line.filter(span => span.role === "verified"))

        // then
        expect(verified.map(span => span.text)).toEqual(["7"])
    })
})
