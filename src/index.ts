import { define } from "@opencode/plugin/promise/plugin"
import { compileTemplate } from "./template.js"

export default define({
  id: "opencode-custom-model-name",
  async setup(ctx) {
    const defaultTemplate: unknown = ctx.options?.customModelName
    // OpenCode forwards unknown provider settings to the provider API, so the template
    // is captured here and removed before any request is built.
    const captured = new Map<string, unknown>()
    const capture: Parameters<typeof ctx.provider.transform>[0] = (editor) => {
      captured.clear()
      for (const { provider } of editor.list()) {
        const template: unknown = provider.settings?.customModelName
        if (template === undefined) continue
        captured.set(provider.id, template)
        editor.update(provider.id, (draft) => {
          delete draft.settings?.customModelName
        })
      }
    }
    const transform: Parameters<typeof ctx.model.transform>[0] = (editor) => {
      // Providers usually share the default template; parse each distinct template once per replay.
      const compiled = new Map<string, ReturnType<typeof compileTemplate> | undefined>()
      // Read current provider inputs on each replay, rather than caching startup state.
      for (const { provider } of editor.provider.list()) {
        // The setting is still present while the capture transform runs ahead of configuration.
        const own: unknown = provider.settings?.customModelName
        const providerTemplate = own !== undefined ? own : captured.get(provider.id)
        if (providerTemplate === false || providerTemplate === null) continue
        const template = typeof providerTemplate === "string" ? providerTemplate : defaultTemplate
        if (typeof template !== "string") continue
        if (!compiled.has(template)) {
          try {
            compiled.set(template, compileTemplate(template))
          } catch (error: unknown) {
            console.warn(`opencode-custom-model-name: invalid template for provider ${provider.id}:`, error)
            compiled.set(template, undefined)
          }
        }
        const render = compiled.get(template)
        if (!render) continue
        let warned = false
        for (const model of editor.list(provider.id)) {
          let name: string
          try {
            name = render(model)
          } catch (error: unknown) {
            if (!warned) console.warn(`opencode-custom-model-name: rendering failed for provider ${provider.id}:`, error)
            warned = true
            continue
          }
          editor.update(String(model.providerID), String(model.id), (draft) => {
            draft.name = name
          })
        }
      }
    }
    let captureRegistration = await ctx.provider.transform(capture)
    let registration = await ctx.model.transform(transform)
    // OpenCode (verified up to 2.7.0) registers its configuration transforms after local plugins.
    // Move our transforms behind them once the first model snapshot is committed.
    const controller = new AbortController()
    const settled = (async () => {
      for await (const event of ctx.event.subscribe({ types: ["model.updated"], signal: controller.signal })) {
        if (event.type !== "model.updated") continue
        await captureRegistration.dispose()
        captureRegistration = await ctx.provider.transform(capture)
        await registration.dispose()
        registration = await ctx.model.transform(transform)
        break
      }
    })().catch((error: unknown) => {
      if (!controller.signal.aborted) console.error("opencode-custom-model-name:", error)
    })
    return async () => {
      controller.abort()
      await settled
      await registration.dispose()
      await captureRegistration.dispose()
    }
  },
})
