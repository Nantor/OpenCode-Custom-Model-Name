import assert from "node:assert/strict"
import { test } from "node:test"
import type { Plugin } from "@opencode/plugin"
import plugin from "../src/index.js"

test("startup moves the transforms after late configuration transforms and cleans up", async () => {
  const operations: string[] = []
  let cancelled = false
  const domain = (name: string) => ({
    transform: async () => {
      operations.push(`register ${name}`)
      return { dispose: async () => { operations.push(`dispose ${name}`) } }
    },
  })
  const ctx = {
    provider: domain("provider"),
    model: domain("model"),
    event: {
      subscribe: async function* ({ signal }: { signal: AbortSignal }) {
        signal.addEventListener("abort", () => { cancelled = true })
        yield { type: "provider.updated" }
        yield { type: "model.updated" }
        yield { type: "model.updated" }
      },
    },
  } as unknown as Plugin.Context
  const cleanup = await plugin.setup(ctx)
  assert.ok(cleanup)
  // Cleanup also waits for any in-flight re-registration.
  await cleanup()
  assert.deepEqual(operations, [
    "register provider", "register model",
    "dispose provider", "register provider", "dispose model", "register model",
    "dispose model", "dispose provider",
  ])
  assert.equal(cancelled, true)
})
