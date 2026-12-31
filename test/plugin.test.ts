import assert from "node:assert/strict"
import { test } from "node:test"
import type { Plugin } from "@opencode/plugin"
import plugin from "../src/index.js"

type Editor = Parameters<Parameters<Plugin.Context["model"]["transform"]>[0]>[0]
type ProviderEditor = Parameters<Parameters<Plugin.Context["provider"]["transform"]>[0]>[0]
type Provider = { id: string; settings: Record<string, unknown> }

function harness(settings: unknown, options?: Record<string, unknown>) {
  const provider: Provider = { id: "litellm", settings: settings as Record<string, unknown> }
  const source = [
    { providerID: "litellm", id: "effective-id", name: "Original", limit: { context: 128_000 } },
    { providerID: "other", id: "other-id", name: "Untouched" },
  ]
  const others: Provider[] = []
  let models = structuredClone(source)
  let effective = [structuredClone(provider)]
  let capture: ((editor: ProviderEditor) => void) | undefined
  let transform: ((editor: Editor) => void) | undefined
  const providerEditor = {
    list: () => effective.map((provider) => ({ provider })),
    update: (id: string, update: (provider: Provider) => void) => {
      const provider = effective.find((provider) => provider.id === id)
      assert.ok(provider)
      update(provider)
    },
  } as unknown as ProviderEditor
  const editor = {
    provider: { list: () => effective.map((provider) => ({ provider })) },
    list: (id: string) => models.filter((model) => model.providerID === id),
    update: (providerID: string, modelID: string, update: (model: typeof models[number]) => void) => {
      const model = models.find((model) => model.providerID === providerID && model.id === modelID)
      assert.ok(model)
      update(model)
    },
  } as unknown as Editor
  const ctx = {
    options,
    event: { subscribe: async function* () {} },
    provider: {
      transform: async (callback: (editor: ProviderEditor) => void) => {
        capture = callback
        return { dispose: async () => {} }
      },
    },
    model: {
      transform: async (callback: (editor: Editor) => void) => {
        transform = callback
        return { dispose: async () => {} }
      },
    },
  } as unknown as Plugin.Context
  return {
    ctx,
    provider,
    others,
    source,
    /** Provider settings as OpenCode would use them for requests after the last replay. */
    effective: () => effective[0]!,
    /** Rebuild from source; `configured: false` models the startup replay that precedes configuration. */
    replay({ configured = true } = {}) {
      assert.ok(capture)
      assert.ok(transform)
      models = structuredClone(source)
      effective = structuredClone([provider, ...others])
      if (configured) capture(providerEditor)
      else capture({ ...providerEditor, list: () => [] } as unknown as ProviderEditor)
      transform(editor)
      return models
    },
  }
}

test("V2 plugin changes only the configured provider's display names", async () => {
  const h = harness({ customModelName: "{{ name }} ({{ provider }}/{{ id }}) {{ limit.context | compact }}" })
  await plugin.setup(h.ctx)
  const models = h.replay()
  assert.equal(plugin.id, "opencode-custom-model-name")
  assert.equal(models[0]!.name, "Original (litellm/effective-id) 128K")
  assert.deepEqual({ ...models[0], name: "Original" }, h.source[0])
  assert.deepEqual(models[1], h.source[1])
})

test("provider templates are removed from the settings sent to the provider", async () => {
  const h = harness({ baseURL: "http://localhost:4000/v1", customModelName: "{{ name }}!" })
  await plugin.setup(h.ctx)
  assert.equal(h.replay()[0]!.name, "Original!")
  assert.deepEqual(h.effective().settings, { baseURL: "http://localhost:4000/v1" })
  assert.equal(h.replay()[0]!.name, "Original!")

  const invalid = harness({ customModelName: 123 }, { customModelName: "{{ name }}#" })
  await plugin.setup(invalid.ctx)
  assert.equal(invalid.replay()[0]!.name, "Original#")
  assert.deepEqual(invalid.effective().settings, {})
})

test("templates still apply while the capture transform runs ahead of configuration", async () => {
  const h = harness({ customModelName: "{{ name }}!" })
  await plugin.setup(h.ctx)
  assert.equal(h.replay({ configured: false })[0]!.name, "Original!")
})

test("missing or invalid name templates preserve names", async () => {
  for (const settings of [undefined, {}, { customModelName: 123 }, { customModelName: null }]) {
    const h = harness(settings)
    await plugin.setup(h.ctx)
    assert.deepEqual(h.replay(), h.source)
  }
  const h = harness({}, { customModelName: 123 })
  await plugin.setup(h.ctx)
  assert.deepEqual(h.replay(), h.source)
})

test("an empty string name template is supported", async () => {
  const h = harness({ customModelName: "" })
  await plugin.setup(h.ctx)
  assert.equal(h.replay()[0]!.name, "")
})

test("invalid templates preserve names and warn instead of breaking rebuilds", async (t) => {
  const warn = t.mock.method(console, "warn", () => {})
  for (const customModelName of ["{% if name %}", "{{ name | unknown }}", "{% include 'secret' %}"]) {
    const h = harness({ customModelName })
    await plugin.setup(h.ctx)
    assert.deepEqual(h.replay(), h.source)
  }
  assert.equal(warn.mock.callCount(), 3)
})

test("render errors preserve only the affected model and warn once per provider", async (t) => {
  const warn = t.mock.method(console, "warn", () => {})
  const h = harness({ customModelName: "{% if limit.context %}{% for i in (1..1000000000) %}{{ i }}{% endfor %}{% else %}{{ name }}!{% endif %}" })
  h.source.push({ providerID: "litellm", id: "second", name: "Second", limit: { context: 128_000 } })
  h.source.push({ providerID: "litellm", id: "third", name: "Third" })
  await plugin.setup(h.ctx)
  const models = h.replay()
  assert.equal(models[0]!.name, "Original")
  assert.equal(models[2]!.name, "Second")
  assert.equal(models[3]!.name, "Third!")
  assert.equal(warn.mock.callCount(), 1)
})

test("the plugin option is the default and provider settings override it", async () => {
  const defaulted = harness({}, { customModelName: "{{ name }}#" })
  await plugin.setup(defaulted.ctx)
  assert.equal(defaulted.replay()[0]!.name, "Original#")

  const overridden = harness({ customModelName: "{{ id }}" }, { customModelName: "{{ name }}#" })
  await plugin.setup(overridden.ctx)
  assert.equal(overridden.replay()[0]!.name, "effective-id")
})

test("false or null opts a provider out of the default template", async () => {
  for (const customModelName of [false, null]) {
    const h = harness({ baseURL: "http://localhost:4000/v1", customModelName }, { customModelName: "{{ name }}#" })
    h.others.push({ id: "other", settings: {} })
    await plugin.setup(h.ctx)
    for (const configured of [true, false]) {
      const models = h.replay({ configured })
      assert.equal(models[0]!.name, "Original")
      assert.equal(models[1]!.name, "Untouched#")
    }
    h.replay()
    assert.deepEqual(h.effective().settings, { baseURL: "http://localhost:4000/v1" })
  }
})

test("a template shared by several providers is compiled once per rebuild", async (t) => {
  const warn = t.mock.method(console, "warn", () => {})
  const h = harness({}, { customModelName: "{{ name | unknown }}" })
  h.others.push({ id: "other", settings: {} })
  await plugin.setup(h.ctx)
  assert.deepEqual(h.replay(), h.source)
  assert.equal(warn.mock.callCount(), 1)
  assert.deepEqual(h.replay(), h.source)
  assert.equal(warn.mock.callCount(), 2)
})

test("rebuilds are repeatable and observe refreshed models and settings", async () => {
  const h = harness({ customModelName: "{{ name }}!" })
  await plugin.setup(h.ctx)
  assert.equal(h.replay()[0]!.name, "Original!")
  assert.equal(h.replay()[0]!.name, "Original!")
  h.source[0]!.name = "Refreshed"
  h.provider.settings = { customModelName: "{{ name }} {{ id }}" }
  assert.equal(h.replay()[0]!.name, "Refreshed effective-id")
  h.provider.settings = {}
  assert.equal(h.replay()[0]!.name, "Refreshed")
})
