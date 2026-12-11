import { stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname } from "node:path"
import { describe, expect, it } from "vitest"
import { createScratch } from "../../src/infrastructure/claude-agent-runner.ts"

/**
 * Real directories, so an integration test. Nothing removes what it makes: the operating system
 * reclaims its temp directory, and an afk that cleaned up would be one more thing a killed run leaves
 * half done.
 */
describe("createScratch", () => {
    it("should make a directory of its own in the system temp directory", async () => {
        // given
        const parent = tmpdir()

        // when
        const scratch = await createScratch()

        // then
        expect([dirname(scratch), (await stat(scratch)).isDirectory()]).toEqual([parent, true])
    })

    it("should make a different one every time, so parallel sessions never share a path", async () => {
        // given
        const first = await createScratch()

        // when
        const second = await createScratch()

        // then
        expect(second).not.toBe(first)
    })
})
