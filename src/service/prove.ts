import type { Clock } from "../domain/clock.ts"
import type { EventLog, Outcome } from "../domain/events.ts"
import { commandLogPath } from "../domain/paths.ts"
import type { PreparedRun } from "../domain/run.ts"
import type { StepResult } from "./attempt.ts"
import type { ProveBranch } from "./gate.ts"

/** The proof of the spec base: prove the branch before any ticket starts on it (ADR-0044). */
export type ProveSpecBase = (run: PreparedRun) => Promise<StepResult>

export type ProveSpecBaseDeps = {
    events: EventLog
    now: Clock
    prove: ProveBranch
}

/**
 * `setup` then `verify` in the gate worktree, on the spec branch as cut and before any ticket has
 * touched it. It is the gate's own question asked one merge early: a base that is red would otherwise
 * reach every implementer, which each notice during self-verify and each fix their own way, and the
 * fixes conflict on rebase.
 *
 * It names no ticket, so its events leave the run not started (ADR-0028): a red base is the state
 * `--plan-only` leaves, and `--implement-only` picks it up without `--resume` once the operator has
 * mended it. Red halts and writes nothing about a ticket, because no ticket is at fault.
 */
export const createProveSpecBase =
    ({ events, now, prove }: ProveSpecBaseDeps): ProveSpecBase =>
    async run => {
        const { root, spec } = run
        const logPath = commandLogPath(spec, "prove", now())

        const record = (outcome: Outcome, detail?: string): Promise<void> =>
            events.append(root, spec, { step: "prove", outcome, at: now().toISOString(), detail, logPath })

        await record("running")

        const proved = await prove(run, logPath)
        if (!proved.ok) {
            await record("failed", proved.detail)
            return {
                outcome: "halted",
                reason: `the spec base is red, not a ticket: ${proved.detail}. Output is in ${logPath}`,
            }
        }

        await record("ok")
        return { outcome: "ok" }
    }
