import type { Pinned } from "./afkonfig.ts"
import type { BrokenStep, Progress } from "./events.ts"

/**
 * Every prompt afk sends, composed here as a pure function of what the run knows. Prompts are not
 * asserted for shape: a test over wording pins the wording rather than the behaviour.
 */

const COMMANDS = {
    setup: "`setup`, which prepares a fresh checkout for use",
    verify: "`verify`, which proves a checkout's integrity",
} as const

/**
 * What every unattended agent is told about being alone. The run does not stop for a question: a
 * guess that is reported is recoverable by a reviewer, a stalled run is not.
 */
const UNATTENDED = [
    "Nobody is at the terminal and nobody answers. Never ask and never wait: where something is",
    "ambiguous, pick the most plausible option and report what you chose. Stop and say so only",
    "where no sensible guess exists.",
] as const

/**
 * Where scratch goes. afk gives every agent session a temp dir of its own and puts it in `TMPDIR`;
 * an agent's habit is a literal `/tmp/verify.log`, which two parallel sessions then share.
 */
const SCRATCH = "Write scratch files and logs under $TMPDIR, read off the environment, never directly under /tmp."

/** A prompt, from its lines, with the one every role carries last, so that no role can forget it. */
const withScratch = (lines: readonly string[]): string => [...lines, "", SCRATCH].join("\n")

/**
 * The planner's last step, which is the commands the afkonfig leaves to it. A pinned one is named
 * rather than left out, so that the one it does derive fits it — the same package manager, the same
 * workspace — and so that it is not derived a second time (ADR-0039).
 */
const commandsStep = (pinned: Pinned): string[] => {
    const derived = (["setup", "verify"] as const).filter(name => pinned[name] === undefined)
    const named = (["setup", "verify"] as const).flatMap(name => {
        const command = pinned[name]
        return command === undefined ? [] : [`   \`${name}\` is pinned by the repository as \`${command}\`.`]
    })

    if (derived.length === 0) {
        return ["5. Derive no commands. Both are pinned by the repository and are not yours to report:", ...named]
    }

    return [
        `5. Derive ${derived.length === 1 ? "one command" : "two commands"} from this repository itself — its package`,
        "   manifest, its scripts, its continuous integration configuration:",
        `   ${derived.map(name => COMMANDS[name]).join(", and ")}.`,
        "   Run unattended from the repository root: no watch mode, no prompt, no flag that needs a",
        "   terminal.",
        ...(named.length > 0 ? [...named, "   Derive only what is not pinned, and make it fit what is."] : []),
    ]
}

/**
 * The planner recovers what the repository already recorded — which issues are the spec's tickets,
 * how they block each other, and how the repository is set up and checked. It decides nothing about
 * scope or granularity: those were decided when the spec was ticketed (ADR-0002, ADR-0003).
 */
export const plannerPrompt = (spec: number, pinned: Pinned): string =>
    withScratch([
        `Produce the implementation manifest for spec issue #${spec} in this repository.`,
        "",
        "Read, do not plan. Scope, granularity and dependency edges were decided when the spec was",
        "ticketed. Your job is to recover them and to state how this repository is prepared and",
        "checked.",
        "",
        "Steps:",
        "1. Read this repository's own documentation before anything else — what its triage labels",
        "   mean, and anything it says about how issues relate. Its conventions win over any you",
        "   know.",
        `2. Find the issues that belong to #${spec}. Native sub-issues are the primary record. Where`,
        "   they are missing, make an educated guess from the issues' metadata and contents.",
        "3. Consider only the tickets that are still open, and drop any whose labels mark it as work",
        "   an agent must not take.",
        "4. Recover each remaining ticket's blockers: native issue dependencies first, otherwise an",
        "   educated guess from the issues' metadata and contents. Keep only the blockers that are",
        "   themselves tickets of this spec. A ticket with none is blocked by nothing.",
        ...commandsStep(pinned),
        "",
        "Report the manifest as structured output and nothing else. Change no file, and write",
        "nothing to the issue tracker.",
    ])

/**
 * The implementer. It works in a worktree of its own, on a branch of its own, and the one thing it
 * must do beyond the ticket is run `verify` on its own work before it reports — the cheap place to
 * catch work that does not build, rather than the serial merge track (ADR-0015).
 *
 * It is told the commit its worktree was cut from, and nothing else about the spec branch, because
 * it never touches one: afk rebases and merges. The base is the fixed point of its review.
 */
export const implementerPrompt = ({
    spec,
    ticket,
    title,
    branch,
    baseSha,
    verify,
}: {
    spec: number
    ticket: number
    title: string
    branch: string
    /** The commit the worktree was cut from, which the review is made since. */
    baseSha: string
    verify: string
}): string =>
    withScratch([
        `/mattpocock-skills:implement ticket #${ticket} of spec #${spec}: ${title}.`,
        "",
        `You are in a worktree of your own, checked out on ${branch}.`,
        "Read this repository's own documentation of how it wants code and tests written",
        "before you write any.",
        "",
        ...UNATTENDED,
        `The test seams are pre-agreed in spec #${spec}: read it. Those are the seams for tdd.`,
        "",
        "Then:",
        `1. Implement the ticket per the skill, and commit your work on ${branch}. ` +
            "At the end of the skill, run the review with `/mattpocock-skills:code-review`, not with " +
            "any other skill of that name. " +
            `Review since ${baseSha}; what it was meant to do is ticket #${ticket}, of spec #${spec}. ` +
            "Fix the findings you can autonomously fix - comment the unfixable findings in the ticket's issue on the issue tracker. " +
            "Once the review's subagents are spawned, wait for both reports before doing anything else; " +
            "read nothing meanwhile. Their reports are the review. " +
            "Several commits are fine.",
        `2. Run \`${verify}\` and act on what it says. Fix what you broke, and commit the fix.`,
        "3. Report what you did.",
        "",
        `Only report success once \`${verify}\` is green. Commit everything you want kept: work that`,
        "is not committed does not exist as far as the rest of the run is concerned.",
        "",
        `Stay on ${branch}: do not merge, do not rebase, do not push, and do not touch another`,
        "branch or another worktree. Write nothing to the issue tracker except the unfixable review findings.",
    ])

/**
 * The fix agent: the gate's one attempt at a red verify, in the gate worktree, on the spec branch
 * itself (ADR-0009). It gets a single attempt — a budget, not a retry policy — so the prompt says
 * what to do when the fix is beyond it rather than leaving it to guess.
 *
 * The hard constraint is the whole point of the role. Everything else afk asks an agent is work it
 * could have done itself; this is the one place where an agent could buy a green run by deleting
 * the test that went red, and the only thing standing in the way is what it is told here and the
 * reviewer of the spec PR.
 */
export const fixerPrompt = ({
    spec,
    ticket,
    title,
    branch,
    verify,
    detail,
}: {
    spec: number
    ticket: number
    title: string
    branch: string
    verify: string
    /** What the gate said when it went red, quoted for the agent that has to reproduce it. */
    detail: string | undefined
}): string =>
    withScratch([
        `\`${verify}\` is red on ${branch} after ticket #${ticket} of spec #${spec} merged into it:`,
        `${title}.`,
        ...(detail === undefined || detail.trim() === "" ? [] : ["", "The gate reported:", "", detail.trim()]),
        "",
        `You are in that branch's own worktree. Reproduce the failure with \`${verify}\`, find what`,
        "the merge broke, and fix it. Commit the fix on this branch.",
        "",
        "Fix the cause, never the signal. Do not delete, skip or weaken a failing test, do not loosen",
        "a type or a lint rule, and do not widen a tolerance to make a red thing green. If the only",
        "way you can find to make it pass is one of those, stop and report that instead: afk will",
        "take the merge back off this branch, which is the right outcome and costs nothing but time.",
        "",
        `You get one attempt. Only report success once \`${verify}\` is green and your fix is`,
        "committed — work that is not committed does not exist as far as the rest of the run is",
        "concerned.",
        "",
        "Stay in this worktree, touch no other branch, do not push, and write nothing to the issue",
        "tracker.",
    ])

/**
 * The conflict resolver. It is invoked in the ticket's own worktree, mid-rebase, which is both the
 * only worktree the branch can be checked out in and the warm one — so it can run the repository's
 * own checks on what it produced instead of resolving blind (ADR-0005).
 *
 * It is told not to abort, because aborting is the script's to do: an agent that aborts leaves a
 * tree that looks exactly like one that never conflicted.
 */
export const resolverPrompt = ({
    spec,
    ticket,
    title,
    branch,
    onto,
    verify,
}: {
    spec: number
    ticket: number
    title: string
    branch: string
    onto: string
    verify: string
}): string =>
    withScratch([
        `A rebase of ${branch} onto ${onto} has stopped on a conflict. The branch carries ticket`,
        `#${ticket} of spec #${spec}: ${title}.`,
        "",
        "You are in that branch's own worktree, with the rebase in progress. Resolve it:",
        "",
        "1. Read both sides of every conflict and work out what each was trying to do. Keep both",
        "   intentions where they can coexist; where they cannot, say so in your note.",
        `2. Stage what you resolved and continue the rebase, until no conflict is left.`,
        `3. Run \`${verify}\` on the result and fix what the resolution broke. Amend or commit as`,
        "   the rebase needs.",
        "",
        "Never abort the rebase, never reset, and never drop either side's work to make the conflict",
        "go away — if you cannot resolve it, stop and say why. Stay in this worktree, touch no other",
        `branch, do not push, and write nothing to the issue tracker.`,
        "",
        "Report a note saying what was in conflict and how you resolved it. It goes into the commit",
        "that lands this ticket, so write it for whoever reads that commit.",
    ])

/**
 * What the prepare agent is told to look at, keyed by the step that broke. It is never invoked
 * without one: the pass is broad by design — it is the out-of-the-ordinary path — and the step is
 * the only thing keeping it from being turned loose on a wrecked ticket with no instruction
 * (ADR-0012).
 *
 * A step that broke is either a failure an agent reported or a process a killed run left behind,
 * and the worktree does not say which. So each instruction covers both readings rather than afk
 * guessing between them and instructing for the wrong one.
 */
const INSTRUCTIONS: Record<BrokenStep, readonly string[]> = {
    implement: [
        "Its implementer either reported a failure or was killed part-way through, and the worktree",
        "does not say which. Find out how far it got: what is committed on the branch, what is left",
        "uncommitted, and whether anything in the worktree is half-written. Leave the branch and the",
        "worktree in a state another implementer can carry on from.",
    ],
    rebase: [
        "Its rebase onto the spec branch did not land. A rebase may still be in progress — abort it",
        "if one is in your way. Leave the worktree a clean checkout of the ticket's branch with the",
        "ticket's own commits still on it, so that the rebase can simply be attempted again.",
    ],
    resolve: [
        "A conflict resolver was sent to its rebase and left it unresolved. Abort the rebase rather",
        "than finishing it: resolving the conflict is not your job. Leave the worktree a clean",
        "checkout of the ticket's branch with the ticket's own commits still on it.",
    ],
    merge: [
        "Its squash onto the spec branch either failed or was killed part-way, and somebody may have",
        "landed it by hand since, so the squash may or may not be there. Leave the ticket's branch and",
        "worktree fit to be rebased and squashed again. Do not go looking for the squash on the spec",
        "branch and do not put one there — afk checks that itself, and the spec branch is not yours",
        "to touch.",
    ],
    gate: [
        "Its work is already on the spec branch, and the run was killed while the checks were running",
        "on it. There is nothing to put right in the ticket's own worktree beyond leaving it clean;",
        "the checks will simply be run again.",
    ],
}

/**
 * The prepare agent: the one pass a wrecked ticket gets before the normal track picks it back up,
 * mid-run and on the first tick of a resumed run alike (ADR-0012).
 *
 * What bounds it is this prompt and the hard stop at one retry, not supervision — so what it must
 * not do is said as plainly as what it is for. It only ever prepares, and it never waits for a
 * human: the run is unattended and stays that way.
 */
export const preparerPrompt = ({
    spec,
    ticket,
    title,
    branch,
    worktree,
    brokenStep,
}: {
    spec: number
    ticket: number
    title: string
    branch: string
    /** The ticket's own worktree, which is where this runs and the only tree it may write to. */
    worktree: string
    brokenStep: BrokenStep
}): string =>
    withScratch([
        `Ticket #${ticket} of spec #${spec} is stuck at its \`${brokenStep}\` step: ${title}.`,
        "",
        ...INSTRUCTIONS[brokenStep],
        "",
        `You are in that ticket's own worktree, ${worktree}, checked out on ${branch}. Prepare it and`,
        "nothing else. Do not implement the ticket, do not merge, do not rebase onto anything, and do",
        "not land work anywhere: another agent does that, and it does it after you.",
        "",
        "Touch no other worktree and no other branch — the spec branch above all, which has one",
        "writer and it is not you. Do not push, and write nothing to the issue tracker.",
        "",
        ...UNATTENDED,
        "",
        "Report what you found and what you changed.",
    ])

const outcomeLine = (label: string, tickets: readonly number[]): readonly string[] =>
    tickets.length === 0 ? [] : [`- ${label}: ${tickets.map(ticket => `#${ticket}`).join(", ")}`]

/**
 * The pull request writer: the last agent of a run, and the only one that writes prose for a human
 * rather than for the run itself. It is given the branch and what the run came to, and it reads the
 * commits — one per ticket that landed, each carrying that ticket's own messages (ADR-0007).
 *
 * It is told not to add closing references because the script appends them, one per verified ticket.
 * Which tickets the gate proved is a fact the event log holds; an agent recollecting it would be a
 * second constructor for that fact, and the tracker is what would be wrong (ADR-0011, ADR-0013).
 */
export const pullRequestWriterPrompt = ({
    spec,
    branch,
    base,
    progress,
}: {
    spec: number
    branch: string
    /** What the pull request is opened against, and the other half of the range to read. */
    base: string
    progress: Progress
}): string =>
    withScratch([
        `Write the title and the summary of the pull request for spec issue #${spec}.`,
        "",
        `It is opened from ${branch} against ${base}. You are in that branch's own worktree. What`,
        "afk made of the spec's tickets:",
        ...outcomeLine("verified", progress.verified),
        ...outcomeLine("not proven by the gate", progress.unverified),
        ...outcomeLine("failed", progress.failed),
        ...outcomeLine("skipped", progress.skipped),
        "",
        "Steps:",
        `1. Read spec issue #${spec} and the commits on this branch — \`git log ${base}..${branch}\`.`,
        "   There is one commit per ticket that landed, and its body is that ticket's own commit",
        "   messages, plus a conflict resolution note where an agent had to make a judgement call.",
        "2. Write a title: one line, the change itself rather than the process that produced it. " +
            "Adhere to the repo's conventions, e.g. if commit messages should follow conventional commits, the PR title should, too.",
        "3. Write a summary for whoever has to review it: what changed, why, and what a reviewer",
        "   should look at hardest. Name any conflict resolution the commits mention — an agent",
        "   decided something inside that commit, and this is where a reviewer learns it.",
        "",
        "Report the title and the summary as structured output and nothing else. Do not add closing",
        "references for tickets: afk appends one per verified ticket itself. Add a close reference for",
        "the spec, though. Change no file, commit nothing, push nothing, do not open the pull request,",
        "and write nothing to the issue tracker.",
    ])
