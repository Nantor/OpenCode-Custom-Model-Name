<div align="center">

<img src="assets/logo.svg" alt="OpenCode Custom Model Name logo" width="120" height="120">

# OpenCode Custom Model Name

**Rename models in [OpenCode V2](https://opencode.ai) with [Liquid](https://liquidjs.com) templates. Show prices, context limits, and capabilities right in the model picker.**

[![Release](https://img.shields.io/github/v/release/Nantor/OpenCode-Custom-Model-Name?logo=github&sort=semver)](https://github.com/Nantor/OpenCode-Custom-Model-Name/releases/latest)
[![Build](https://img.shields.io/github/actions/workflow/status/Nantor/OpenCode-Custom-Model-Name/release.yml?branch=master&label=build&logo=githubactions&logoColor=white)](https://github.com/Nantor/OpenCode-Custom-Model-Name/actions/workflows/release.yml)
[![OpenCode](https://img.shields.io/badge/OpenCode-V2-1f2937)](https://opencode.ai)
[![Node.js](https://img.shields.io/badge/node-%E2%89%A526-5fa04e?logo=nodedotjs&logoColor=white)](.nvmrc)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178c6?logo=typescript&logoColor=white)](tsconfig.json)
[![License: MIT](https://img.shields.io/github/license/Nantor/OpenCode-Custom-Model-Name)](LICENSE)

</div>

```text
Gpt 6.1 Sol (2.4↓ 12↑💲)[922K↓ 128K↑📚]
Deepseek V4 Flash Local [220K↓ 16K↑📚]
```

## Features

- 🏷️ **Template-based names**: build display names from any model metadata (`name`, `id`, `family`, `limit`, `cost`, `capabilities`, …).
- 🎯 **Per provider or global**: set a template for each provider, a default for all of them, or opt individual providers out.
- 🔒 **Display only**: model IDs, routing, and other metadata stay unchanged, and the template is never sent to the provider.
- 🔄 **Always current**: names update automatically when providers refresh their models.
- 📦 **Zero runtime dependencies**: ships as one self-contained JavaScript file.

## Installation

Download the latest build into your project's `.opencode/plugins/` directory, where OpenCode discovers it automatically:

```sh
mkdir -p .opencode/plugins
curl -fsSL -o .opencode/plugins/opencode-custom-model-name.js \
  https://github.com/Nantor/OpenCode-Custom-Model-Name/releases/latest/download/opencode-custom-model-name.js
```

<details>
<summary>Build from source instead</summary>

Requires Node.js 26 or later (`mise install` or `nvm install && nvm use` picks the right version).

```sh
git clone https://github.com/Nantor/OpenCode-Custom-Model-Name.git
cd OpenCode-Custom-Model-Name
npm ci
npm run build   # → dist/opencode-custom-model-name.js
```

Either copy the built file into `.opencode/plugins/`, or reference the cloned directory in `opencode.json(c)`:

```json
{ "plugins": ["/path/to/OpenCode-Custom-Model-Name"] }
```

Use only one loading method, or the plugin is registered twice.

</details>

## Usage

Add a `customModelName` template to a provider's `settings`:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "providers": {
    "litellm": {
      "settings": {
        "baseURL": "http://localhost:4000/v1",
        "customModelName": "{{ name }} ({{ provider }}/{{ id }})"
      }
    }
  }
}
```

To apply a default to **every** provider, pass it as a plugin option (this requires loading the plugin via `plugins`):

```json
{
  "plugins": [
    { "package": "/path/to/OpenCode-Custom-Model-Name", "options": { "customModelName": "{{ name }} ({{ provider }})" } }
  ]
}
```

The template is chosen in this order: the provider's `customModelName`, then the plugin option, then the original name. Set a provider's `customModelName` to `false` to keep its original names despite a default.

### Template variables

| Variable | Description |
| --- | --- |
| `name` | Original model name |
| `id` | Model ID returned by the provider |
| `provider` | OpenCode provider ID (alias for `providerID`) |
| *any `Model.Info` field* | e.g. `family`, `limit.context`, `capabilities.tools`, `cost[0].input` |

Missing fields and `null` render as empty strings. Conditions use **JavaScript truthiness** (`0`, `""`, `null`, and `false` are falsy).

### Filters

| Filter | Example | Output |
| --- | --- | --- |
| `compact` | `{{ limit.context \| compact }}` | `128K` |
| `price` | `{{ cost[0].input \| price }}` | `2.46` |
| `json` | `{{ capabilities.input \| json }}` | `["text","image"]` |
| `join` | `{{ capabilities.input \| join: '/' }}` | `text/image` |
| `default` | `{{ family \| default: 'unknown' }}` | `unknown` |

All other built-in [LiquidJS filters](https://liquidjs.com/filters/overview.html) are available too.

### Example

```liquid
{{ name }}{% if family %} ({{ family }}){% endif %}{% if limit.context %} · {{ limit.context | compact }}{% endif %}{% if capabilities.tools %} [tools]{% endif %}
```

→ `Gpt 4o (gpt-4o) · 128K [tools]`

<details>
<summary>Template for the names shown at the top</summary>

```json
{
  "customModelName": "{{ name }}{% if cost[0].input or cost[0].output or limit.input or limit.output %} {% endif %}{% if cost[0].input or cost[0].output %}({% if cost[0].input %}{{ cost[0].input | price }}↓{% endif %}{% if cost[0].input and cost[0].output %} {% endif %}{% if cost[0].output %}{{ cost[0].output | price }}↑{% endif %}💲){% endif %}{% if limit.input or limit.output %}[{% if limit.input %}{{ limit.input | compact }}↓{% endif %}{% if limit.input and limit.output %} {% endif %}{% if limit.output %}{{ limit.output | compact }}↑{% endif %}📚]{% endif %}"
}
```

</details>

### Errors and safety

- An invalid template logs a warning and leaves that provider's names unchanged; a render error affects only the model concerned.
- The `include`, `render`, and `layout` tags are disabled, so templates cannot read files. Inserted metadata is never evaluated.
- Templates are limited to 16,384 characters and each render to 50 ms and 10,000 steps. These are safeguards, not a sandbox.

## Development

```sh
npm ci
npm run check              # typecheck, unit tests, build
npm run test:integration   # end-to-end against a real `opencode` on your PATH
```

The integration test runs an isolated `opencode serve` with a mock provider and touches neither your configuration nor real providers.

**Releases** are automatic: bump the version in `package.json` (e.g. `npm version patch --no-git-tag-version`) and push to `master`. CI tests the build, tags `v<version>`, and attaches the bundle to a GitHub release.

## License

[MIT](LICENSE)
