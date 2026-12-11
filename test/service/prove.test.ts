import { describe, expect, it } from "vitest"
import type { Manifest } from "../../src/domain/manifest.ts"
import type { PreparedRun } from "../../src/domain/run.ts"
import { createProveBranch } from "../../src/service/gate.ts"
import { createProveSpecBase } from "../../src/service/prove.ts"
import { createFakeCommands } from "../fakes/commands.ts"
import { createFakeEventLog } from "../fakes/event-log.ts"

/**
 * The proof of the spec base: what is asserted is that it runs the operator's commands where the gate
 * does, writes events that name no ticket, and says the base and not a ticket is broken when it goes
 * red (ADR-0044). What the run does with a halt is the driver's, and `started` staying false is
 * asserted against the start flow.
 */

const MANIFEST: Manifest = {
    spec: 4,
    setup: "npm ci",
    verify: "npm run check",
    tickets: [{ number: 7, title: "Implement the slate", blockedBy: [] }],
}

const RUN: PreparedRun = {
    root: "/repo",
    spec: 4,
    base: "main",
    branch: "afk/4/spec",
    gate: ".afk/4/gate",
    manifest: MANIFEST,
}

const harness = (failing?: string) => {
    const commands = createFakeCommands(failing)
    const events = createFakeEventLog()

    const proveBase = createProveSpecBase({
        events: events.log,
        now: () => new Date("2026-09-15T11:18:38.314Z"),
        prove: createProveBranch({ commands: commands.run }),
    })

    return { commands, events, proveBase: () => proveBase(RUN) }
}

describe("the proof of the spec base: a base that is green", () => {
    it("should run setup and then verify in the gate worktree", async () => {
        // given
        const { proveBase, commands } = harness()

        // when
        await proveBase()

        // then
        expect(commands.ran).toEqual([
            { cwd: ".afk/4/gate", command: "npm ci" },
            { cwd: ".afk/4/gate", command: "npm run check" },
        ])
    })

    it("should write a start and an end event that name no ticket", async () => {
        // given
        const { proveBase, events } = harness()

        // when
        await proveBase()

        // then
        expect(events.appended.map(event => [event.step, event.outcome, event.ticket])).toEqual([
            ["prove", "running", undefined],
            ["prove", "ok", undefined],
        ])
    })

    it("should settle ok", async () => {
        // given
        const { proveBase } = harness()

        // when
        const result = await proveBase()

        // then
        expect(result).toEqual({ outcome: "ok" })
    })
})

describe("the proof of the spec base: a base that is red", () => {
    it("should record the failure against the run, with the log the commands wrote to", async () => {
        // given
        const { proveBase, events, commands } = harness("npm run check")

        // when
        await proveBase()

        // then
        expect(events.appended.at(-1)).toMatchObject({
            step: "prove",
            outcome: "failed",
            logPath: commands.logs[0],
        })
    })

    it("should halt the run, naming the base and not a ticket", async () => {
        // given
        const { proveBase } = harness("npm run check")

        // when
        const result = await proveBase()

        // then
        expect(result).toMatchObject({ outcome: "halted", reason: expect.stringContaining("spec base") })
    })
})
