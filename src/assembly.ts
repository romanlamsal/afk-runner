import { createLineBoard, createTerminalBoard } from "./cli/board-writer.ts"
import { type Cli, createCli } from "./cli/cli.ts"
import { createConfig } from "./cli/config.ts"
import { EXIT } from "./cli/exit-codes.ts"
import { createTerminalOperator } from "./cli/operator.ts"
import { createRun } from "./cli/run.ts"
import { stdinKeys } from "./cli/stdin-keys.ts"
import { createFileAfkonfig } from "./infrastructure/afkonfig.ts"
import { createClaudeAgentRunner } from "./infrastructure/claude-agent-runner.ts"
import { createShellCommandRunner } from "./infrastructure/commands.ts"
import { createEnvironmentFiles } from "./infrastructure/environment-files.ts"
import { createGit } from "./infrastructure/git.ts"
import { createSignalInterrupts } from "./infrastructure/interrupts.ts"
import { killEveryChild } from "./infrastructure/process.ts"
import { createIntervalTicker } from "./infrastructure/ticker.ts"
import { createGitHubTracker } from "./infrastructure/tracker.ts"
import { createFileActivity } from "./repository/activity.ts"
import { createFileEventLog } from "./repository/event-log.ts"
import { createFileManifestStore } from "./repository/manifest-store.ts"
import { createFileRunLock } from "./repository/run-lock.ts"
import { createFileRunRecordStore } from "./repository/run-records.ts"
import { createReadAfkonfigService } from "./service/afkonfig.ts"
import { createShowBoardService } from "./service/board.ts"
import { createConfigureService } from "./service/configure.ts"
import { createDriveService } from "./service/drive.ts"
import { createFinishService } from "./service/finish.ts"
import { createFixService } from "./service/fix.ts"
import { createFreshService } from "./service/fresh.ts"
import { createGateService, createProveBranch } from "./service/gate.ts"
import { createImplementService } from "./service/implement.ts"
import { createMergeService } from "./service/merge.ts"
import { createPlanService } from "./service/plan.ts"
import { createPrepareService } from "./service/prepare.ts"
import { createProveSpecBase } from "./service/prove.ts"
import { createRebaseService } from "./service/rebase.ts"
import { createReleaseService } from "./service/release.ts"
import { createResolveService } from "./service/resolve.ts"
import { createRevertService } from "./service/revert.ts"
import { createSetupService } from "./service/setup.ts"
import { createStartService } from "./service/start.ts"
import { createTakeOverService } from "./service/takeover.ts"
import { createWatchBoardService } from "./service/watch.ts"

/**
 * Assembly is not a layer. It is the only module that knows both a port and its implementation:
 * it builds the adapters, calls the factories, and hands the result to the cli.
 */
export const assembleCli = (): Cli => {
    // Selection is TTY detection and there is no flag: the board is simply what a run looks like,
    // redrawn where there is a terminal to draw it on and a line per change where there is not
    // (ADR-0029). On one, the terminal adapter owns the screen for the whole process, so every line
    // afk prints goes through it and scrolls with the board (ADR-0041).
    const drawing = process.stdout.isTTY === true
    const terminal = drawing
        ? createTerminalBoard({
              write: chunk => process.stdout.write(chunk),
              writeError: chunk => process.stderr.write(chunk),
              errorsElsewhere: process.stderr.isTTY !== true,
              columns: () => process.stdout.columns ?? 80,
              rows: () => process.stdout.rows ?? 24,
              onResize: listener => process.stdout.on("resize", listener),
              // Scrolled only where somebody is at a keyboard; piped stdin still gets a fitted board.
              keys: process.stdin.isTTY === true ? stdinKeys(process.stdin) : undefined,
              // Ctrl-C in raw mode is a key, so it is raised as the signal it would have been, and the
              // interrupts below count it as ever: the first drains, the second kills (ADR-0016).
              interrupt: () => process.kill(process.pid, "SIGINT"),
              onExit: hook => process.on("exit", hook),
          })
        : undefined
    const toStderr = (line: string): void => {
        process.stderr.write(`${line}\n`)
    }
    const printError = terminal?.error ?? toStderr
    const print =
        terminal?.print ??
        ((line: string): void => {
            process.stdout.write(`${line}\n`)
        })
    const board = terminal ?? createLineBoard({ print })

    const manifests = createFileManifestStore()
    const records = createFileRunRecordStore()
    const agent = createClaudeAgentRunner()
    const commands = createShellCommandRunner()
    const environment = createEnvironmentFiles()
    const events = createFileEventLog()
    const git = createGit()
    // One afk per spec, and this process is the one the lock names while it holds it (ADR-0036).
    const lock = createFileRunLock()
    const self = { pid: process.pid }

    // Registered once for the whole process, which is the point: no step traps the signal, and the
    // loop reads a flag (ADR-0016). A termination request is the same request, so it drains too.
    const interrupts = createSignalInterrupts({
        listen: handler => {
            process.on("SIGINT", handler)
            process.on("SIGTERM", handler)
        },
        kill: () => {
            killEveryChild()
            process.exit(EXIT.interrupted)
        },
        // The drain notice goes through whoever owns the terminal. On one that is the board, which
        // draws it as a notice under the rows and says `Draining` in its footer instead of letting it
        // land in the middle of a frame; off one the board draws nothing and stderr is still where
        // it belongs (ADR-0029, ADR-0041).
        notifyDraining: drawing ? line => board.notice({ kind: "draining", line }) : printError,
        // The kill is the process going away. While the board shows, stderr is the alternate screen,
        // which the exit leaves and discards, so it goes through the board: a notice under the rows,
        // which the exit's last paint puts on the main screen (ADR-0042). Off one it is stderr's.
        notifyKilled: printError,
    })
    const now = (): Date => new Date()
    // Both writes a whole run makes to GitHub go through it: the claim, and the spec pull request
    // at the end (ADR-0013).
    const tracker = createGitHubTracker()

    // Where afk was invoked. The target repository is this directory's git top level, which the
    // services resolve — nothing here assumes the two are the same.
    const cwd = process.cwd()

    // Whether there is somebody at the terminal to answer a question. Decided once, so that the
    // invocation's rules and the takeover's offer cannot disagree about it (ADR-0014, ADR-0035).
    const interactive = process.stdin.isTTY === true
    // readline draws a prompt's lines itself, so the operator hands them on once answered, and on a
    // terminal the board counts them in their place among the printed lines (ADR-0041).
    const operator = createTerminalOperator({
        input: process.stdin,
        output: process.stdout,
        print,
        answered: terminal?.answered ?? (() => undefined),
    })
    // Only ever offered where somebody can answer it: off a terminal, a live holder is a refusal and
    // nothing else (ADR-0035).
    const takeOver = createTakeOverService({
        lock,
        operator,
        interactive,
        wait: ms => new Promise(resolve => setTimeout(resolve, ms)),
    })

    const start = createStartService({
        cwd,
        environment,
        events,
        git,
        now,
        lock,
        self,
        manifests,
        operator,
        plan: createPlanService({ agent, events, git, manifests, now }),
        records,
        takeOver,
    })

    // Asked twice, for different reasons: by the gate, about a ticket, and by the revert, about the
    // branch that ticket was taken back off (ADR-0009).
    const prove = createProveBranch({ commands })

    // The one thing that redraws the board, handed to the runner and the viewer alike so that both
    // redraw on the same terms: a change to the log, and a tick while nothing settles. It reads when
    // each running step last wrote off the run directory, and who holds the run, so both draw the
    // same colour for the same step and neither calls a dead run's steps live (ADR-0034).
    const watch = createWatchBoardService({
        activity: createFileActivity(),
        board,
        events,
        lock,
        now,
        ticker: createIntervalTicker(),
    })

    const drive = createDriveService({
        events,
        interrupts,
        implement: createImplementService({ agent, events, git, now }),
        setup: createSetupService({ commands, environment, events, git, now, tracker }),
        rebase: createRebaseService({ events, git, now }),
        resolve: createResolveService({ agent, events, git, now }),
        merge: createMergeService({ events, git, now }),
        gate: createGateService({ events, git, now, prove }),
        fix: createFixService({ agent, events, git, now }),
        revert: createRevertService({ events, git, now, prove }),
        prepare: createPrepareService({ agent, events, git, now }),
        proveBase: createProveSpecBase({ events, now, prove }),
        now,
        watch,
    })

    // Read by a run that plans and by `afk config` alike, so that the two cannot disagree about
    // whether an afkonfig is valid (ADR-0039).
    const afkonfig = createFileAfkonfig()
    const readAfkonfig = createReadAfkonfigService({ cwd, git, afkonfig })

    const cli = createCli({
        isInteractive: () => interactive,
        printError,
        config: createConfig({
            configure: createConfigureService({ cwd, git, afkonfig, read: readAfkonfig }),
            print,
            printError,
        }),
        run: createRun({
            readAfkonfig,
            fresh: createFreshService({ cwd, git, lock, self, records, tracker, takeOver }),
            showBoard: createShowBoardService({ cwd, git, interrupts, manifests, watch }),
            start,
            drive,
            finish: createFinishService({ agent, events, git, now, tracker }),
            release: createReleaseService({ cwd, git, lock, self }),
            print,
            printError,
            boardDrawn: drawing,
        }),
    })

    // The board stays up through the finish step, so the pull request's lines land under it, and
    // is painted whole only once the cli is done with the terminal (ADR-0041).
    return async argv => {
        try {
            return await cli(argv)
        } finally {
            terminal?.end()
        }
    }
}
