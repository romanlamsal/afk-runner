import { stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { relative } from "node:path"
import { describe, expect, it } from "vitest"
import { createScratch } from "../../src/infrastructure/claude-agent-runner.ts"

/**
 * Real directories, so an integration test. Nothing removes what it makes: the operating system
 * reclaims its temp directory, and an afk that cleaned up would be one more thing a killed run leaves
 * half done.
 *
 * What is asserted is the path rather than what is in it: the same repository, spec and ticket always
 * name the same directory, so a resumed session reads what its predecessor wrote, and nothing else
 * ever names it.
 */
describe("createScratch", () => {
    it("should make the directory, inside the system temp directory", async () => {
        // given
        const root = "/repo/scratch-test-a"

        // when
        const scratch = await createScratch(root, "4/t7")

        // then
        expect([relative(tmpdir(), scratch).startsWith(".."), (await stat(scratch)).isDirectory()]).toEqual([
            false,
            true,
        ])
    })

    it("should name the same directory every time it is asked for the same session", async () => {
        // given
        const first = await createScratch("/repo/scratch-test-b", "4/t7")

        // when
        const second = await createScratch("/repo/scratch-test-b", "4/t7")

        // then
        expect(second).toBe(first)
    })

    it.each([
        ["another ticket", "/repo/scratch-test-c", "4/t8"],
        ["another spec", "/repo/scratch-test-c", "5/t7"],
        ["another repository", "/repo/scratch-test-d", "4/t7"],
    ] as const)("should name another directory for %s", async (_name, root, scratch) => {
        // given
        const base = await createScratch("/repo/scratch-test-c", "4/t7")

        // when
        const other = await createScratch(root, scratch)

        // then
        expect(other).not.toBe(base)
    })
})
