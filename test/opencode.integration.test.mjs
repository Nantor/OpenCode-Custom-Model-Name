import assert from "node:assert/strict"
import { execFile, spawn } from "node:child_process"
import { createServer } from "node:http"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import { test } from "node:test"
import { randomBytes } from "node:crypto"
import { setTimeout as delay } from "node:timers/promises"

const exec = promisify(execFile)
const fixture = fileURLToPath(new URL("./fixtures/opencode/", import.meta.url))

test("real OpenCode formats the predefined model to the predicted name", { timeout: 120_000 }, async (t) => {
  const state = await mkdtemp(join(tmpdir(), 'opencode-custom-model-name-'))

  // A local stand-in for the provider API that records what OpenCode sends.
  const requests = []
  const chunk = (delta, finish_reason) => `data: ${JSON.stringify({
    id: "mock", object: "chat.completion.chunk", created: 0, model: "predefined-model",
    choices: [{ index: 0, delta, finish_reason }],
  })}\n\n`
  const provider = createServer((request, response) => {
    let body = ""
    request.on("data", (data) => { body += data })
    request.on("end", () => {
      requests.push(body)
      response.writeHead(200, { "content-type": "text/event-stream" })
      response.end(`${chunk({ role: "assistant", content: "ok" }, null)}${chunk({}, "stop")}data: [DONE]\n\n`)
    })
  })
  await new Promise((resolve) => provider.listen(0, "127.0.0.1", resolve))
  const baseURL = `http://127.0.0.1:${provider.address().port}/v1`

  // Do not inherit OpenCode config injection, server URLs, credentials, or XDG paths.
  const env = {
    PATH: process.env.PATH,
    HOME: `${state}/home`,
    XDG_CONFIG_HOME: `${state}/config`,
    XDG_DATA_HOME: `${state}/data`,
    XDG_CACHE_HOME: `${state}/cache`,
    XDG_STATE_HOME: `${state}/state`,
    TMPDIR: state,
    OPENCODE_DB: ":memory:",
    OPENCODE_PASSWORD: randomBytes(24).toString("hex"),
    OPENCODE_NAME_TEST_API_KEY: "dummy-test-key-not-a-real-credential",
    OPENCODE_NAME_TEST_BASE_URL: baseURL,
    NO_COLOR: "1",
  }

  // Model-list snapshots can precede plugin settlement. Keep a private server
  // alive while polling instead of starting a fresh server for every request.
  const server = spawn("opencode", ["serve", "--hostname", "127.0.0.1", "--port", "0", "--print-logs", "--log-level", "warn"], { cwd: fixture, env })
  let logs = ""
  let launchError
  server.on("error", (error) => { launchError = error })
  server.stdout.on("data", (data) => { logs += data })
  server.stderr.on("data", (data) => { logs += data })
  // Stop the server before removing the directory it writes to.
  t.after(async () => {
    try {
      if (server.exitCode !== null || launchError) return
      const stopped = new Promise((resolve) => server.once("exit", resolve))
      server.kill("SIGTERM")
      const timer = setTimeout(() => server.kill("SIGKILL"), 5000)
      try { await stopped } finally { clearTimeout(timer) }
    } finally {
      provider.closeAllConnections()
      provider.close()
      await rm(state, { recursive: true, force: true })
    }
  })

  const deadline = Date.now() + 30_000
  let url
  while (Date.now() < deadline) {
    if (launchError) throw new Error("Install OpenCode V2 and ensure opencode is on PATH", { cause: launchError })
    assert.equal(server.exitCode, null, `Private OpenCode server exited: ${logs}`)
    url = logs.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0]
    if (url) break
    await delay(100)
  }
  assert.ok(url, `OpenCode did not announce its private server URL: ${logs}`)

  const api = async (path) => {
    const { stdout } = await exec("opencode", ["api", "--server", url, "get", path], {
      cwd: fixture, env, timeout: 15_000, maxBuffer: 10 * 1024 * 1024,
    })
    return JSON.parse(stdout)
  }
  let model
  let custom
  while (Date.now() < deadline) {
    const response = await api("/api/model")
    assert.ok(Array.isArray(response.data), "Expected /api/model to return a model array in data")
    model = response.data.find((entry) => entry.providerID === "name-test" && entry.id === "predefined-model")
    const plugins = await api("/api/plugin")
    custom = plugins.data.find((entry) => entry.id === "opencode-custom-model-name")
    if (custom?.state?.status === "failed") assert.fail(`Plugin failed: ${JSON.stringify(custom)}`)
    if (model && model.name !== "Predefined Model" && custom?.state?.status === "active") break
    await delay(200)
  }
  assert.ok(model, `OpenCode must expose the predefined test model. Plugins: ${JSON.stringify(await api("/api/plugin"))}\n${logs}`)
  const expected = "Predefined Model (name-test/predefined-model) [test-family] 128K context / 1.05M output 2.46 input [tools]"
  assert.equal(custom?.state?.status, "active", "The real OpenCode plugin must be active")
  assert.equal(model.name, expected, `Plugin: ${JSON.stringify(custom)}\nServer: ${logs}`)
  assert.equal(model.settings.customModelName, undefined, "The template must not stay in settings sent to the provider")
  assert.equal(model.settings.baseURL, baseURL)
  assert.equal(model.limit.context, 128_000)
  assert.equal(model.cost[0].input, 2.456, "Formatting must not change pricing metadata")
  t.diagnostic(`OpenCode returned: ${model.name}`)

  // The template must not reach the provider with a generation request.
  await exec("opencode", ["run", "--server", url, "--archived", "--model", "name-test/predefined-model", "Reply with ok."], {
    cwd: fixture, env, timeout: 60_000, maxBuffer: 10 * 1024 * 1024,
  })
  assert.ok(requests.length > 0, `OpenCode must send a request to the mock provider\n${logs}`)
  // The system prompt embeds project instructions (AGENTS.md), which may
  // legitimately mention the setting name, so check structurally instead of
  // against raw text: no customModelName key at any depth, and the template's
  // raw "SHOULD NOT APPEAR" marker must never appear.
  const findLeaks = (value) => {
    const leaks = []
    const visit = (node, at) => {
      if (Array.isArray(node)) {
        node.forEach((entry, index) => visit(entry, `${at}[${index}]`))
      } else if (node && typeof node === "object") {
        for (const [key, entry] of Object.entries(node)) {
          if (key === "customModelName") leaks.push(`${at}.${key}`)
          visit(entry, `${at}.${key}`)
        }
      } else if (typeof node === "string" && node.includes("SHOULD NOT APPEAR")) {
        leaks.push(`${at} (template text)`)
      }
    }
    visit(value, "$")
    return leaks
  }
  for (const body of requests) {
    const payload = JSON.parse(body)
    assert.equal(payload.model, "predefined-model")
    assert.deepEqual(findLeaks(payload), [], "The template must not be sent to the provider")
  }
})
