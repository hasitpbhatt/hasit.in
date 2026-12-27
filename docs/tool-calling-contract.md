# Tool calling contract

Caller-defined tool (function) calling across the Hasit AI gateway and the
browser Chat UI. The gateway **validates and forwards** tools but never executes
them: the caller (API client or browser) runs each tool and sends the result
back as a new turn.

## Supported surfaces

| Surface | Tool definitions | Tool history | Streaming tool calls |
|---|---|---|---|
| `POST /api/chat` (first-party chat) | `tools`, `tool_choice`, `parallel_tool_calls` | assistant `tool_calls`, `role: "tool"` + `tool_call_id` | yes (OpenAI chunks passed through) |
| `POST /v1/chat/completions` | `tools`, `tool_choice`, `parallel_tool_calls` | assistant `tool_calls`, `role: "tool"` + `tool_call_id` | yes (`delta.tool_calls`) |
| `POST /v1/responses` | flat `tools`, `tool_choice`, `parallel_tool_calls` | `function_call` / `function_call_output` input items | no (Responses is non-streaming) |
| `POST /v1/messages` (Anthropic) | `tools[].input_schema`, `tool_choice` | assistant `tool_use`, user `tool_result` | yes (synthesized `tool_use` + `input_json_delta` blocks) |
| Chat UI (`ai.hasit.in/chat`) | generated from the browser tool registry | assistant tool cards + `role: "tool"` turns | yes (accumulated by index) |

### OpenAI Chat Completions / `/api/chat`

```json
{
  "model": "model-slug",
  "messages": [
    { "role": "user", "content": "What time is it in UTC?" }
  ],
  "tools": [
    {
      "type": "function",
      "function": {
        "name": "get_current_time",
        "description": "Get the current time.",
        "parameters": {
          "type": "object",
          "properties": { "timezone": { "type": "string" } }
        }
      }
    }
  ],
  "tool_choice": "auto"
}
```

The model answers with an assistant turn containing `tool_calls` (and possibly
`content: null`). The caller executes each call and sends the next request with
the assistant turn and one `role: "tool"` message per call:

```json
{
  "role": "tool",
  "tool_call_id": "call_abc",
  "content": "{\"iso\":\"2026-01-01T00:00:00.000Z\"}"
}
```

Legacy `functions` and `function_call` request fields are rejected with a 400
(`unsupported_option`); use `tools`/`tool_choice`.

### OpenAI Responses

Responses tools are flat (`{ "type": "function", "name", "description",
"parameters" }`). Prior tool turns are sent as input items:

```json
{
  "type": "function_call",
  "call_id": "call_abc",
  "name": "get_current_time",
  "arguments": "{\"timezone\":\"UTC\"}"
}
```

```json
{
  "type": "function_call_output",
  "call_id": "call_abc",
  "output": "{\"iso\":\"2026-01-01T00:00:00.000Z\"}"
}
```

The reply carries `function_call` items in `output`; `output_text` is empty for
a tool-call-only reply.

### Anthropic Messages

```json
{
  "tools": [
    {
      "name": "get_current_time",
      "description": "Get the current time.",
      "input_schema": {
        "type": "object",
        "properties": { "timezone": { "type": "string" } }
      }
    }
  ],
  "tool_choice": { "type": "auto" }
}
```

- `input_schema` maps to OpenAI `parameters`.
- `tool_choice` maps `auto` → `auto`, `any` → `required`, `tool` → named function,
  `none` → `none`. `disable_parallel_tool_use: true` maps to
  `parallel_tool_calls: false`.
- Assistant `tool_use` blocks become OpenAI assistant `tool_calls`; user
  `tool_result` blocks become `role: "tool"` messages keyed by `tool_use_id`.
  `tool_result.content` may be a string or an array of text blocks.
- Non-streaming replies return `tool_use` content blocks and `stop_reason: "tool_use"`.
- Streaming replies return `tool_use` blocks (`content_block_start` with id/name,
  `input_json_delta` deltas, `content_block_stop`) followed by a `message_delta`
  with `stop_reason: "tool_use"`. Tool-call fragments are accumulated and emitted
  as complete blocks at the end of the stream.

## Limits

| Limit | Value |
|---|---|
| `tools` array | 128 definitions max (matches OpenAI's per-request limit) |
| Tool name | `^[A-Za-z0-9_-]{1,64}$`, unique per request |
| Description | 4,000 characters per tool |
| `parameters` | JSON object; defaults to `{ type: "object", properties: {} }` when omitted; 32,000 characters per tool |
| Total serialized tools | 64,000 characters |
| Tool arguments | 64,000 characters per call |
| Tool result text | 64,000 characters per message |
| Tool calls per assistant message | 8 |
| Tool-call ID | `^[A-Za-z0-9_.:-]{1,128}$` |
| Chat UI tool rounds | 5 model calls per user message |
| Chat UI tool output | 8,000 characters per result |

Missing `parameters` is normalized to an empty object schema. An omitted
tool `type` is tolerated when the shape is unambiguously a function tool
(nested `function` object on OpenAI surfaces, flat fields on Responses);
explicit non-`function` types — built-in/server tools such as `web_search`,
`code_interpreter`, or `custom` — are rejected with a 400 naming the
received type, because pool upstreams are invoked over Chat Completions
and cannot execute server tools. Invalid tools, unknown named
`tool_choice`, malformed `tool_calls`, or missing `tool_call_id` are
rejected with a 400 before any upstream call or hold.

## Capability routing and catalog

- Tool requests automatically require the existing `tools` capability.
- Only upstream configs whose `freellm_upstream_models.capabilities` JSON array
  contains `"tools"` (native) or `"tools-shim"` (emulated) are eligible; routing
  never falls back to a config without either tag.
- If no usable config for the model supports native or emulated tools, the request fails with
  400 `tools_unsupported` (OpenAI error code) / `tools_unsupported` (first-party
  chat) before reserving credits.
- `GET /v1/models` and `GET /api/models` advertise `"tools"` only while a
  serving config (not disabled, not cooling, with a usable key) has either tag.
- Contexts with tool history but no `tools` array still require a tool-capable
  config.
- When a model asks for tools, `finish_reason` is normalized to `"tool_calls"`
  on OpenAI surfaces if an upstream says `"stop"` or omits it. Truncation
  (`"length"`) and `"content_filter"` are preserved so callers can tell the
  turn was cut off.
- On the Responses surface, prior assistant history may use either `input_text`
  or `output_text` content parts; both map to canonical text parts.

## Billing semantics

- The gateway never runs tools.
- Every model call in a tool loop is its own request with its own `request_id`,
  hold, usage and settlement.
- A tool-call-only assistant turn is a billable completion (not an "empty
  completion").
- Reserve estimation includes serialized tool definitions, tool-call arguments,
  and tool results in addition to message text and images.
- Failed requests are free; aborted streams follow existing flat-rate rules.

## Browser chat tools

The website runs a small local-only registry in `apps/ai/src/lib/tools.ts`,
validated with Zod and generated to JSON Schema with `z.toJSONSchema`:

- `get_current_time` — optional IANA `timezone`; returns ISO time, timezone and
  formatted time.
- `get_current_page` — returns `origin`, `pathname`, `title` only.

There is no arbitrary-code execution, no network fetch, and no access to
cookies or storage from tools. The "Tools" toggle in the composer enables or
disables browser tools (persisted with the selected model); tools are only
sent for models whose catalog entry advertises `tools`.

## Out of scope

Server-executed built-in tools, MCP/remote tool servers, code interpreter,
streaming Responses, stored responses, persistent tool-approval state, arbitrary
user-authored JavaScript tools, and the legacy `functions`/`function_call` API.

## Experimental tool emulation

Each upstream model/provider pair can be configured in Admin → Upstream
Providers → Models → Tool calling: **Unsupported**, **Native**, or
**Emulated (experimental)**. Save the row after changing it. For the admin API,
these modes are stored in the existing upstream-model `capabilities` array as
neither tag, `tools`, or `tools-shim`, respectively. If both tags are present,
`tools` takes precedence. Existing native configurations remain unchanged.
The public catalogs advertise `tools` for a currently serving shim config and
never expose `tools-shim`. Tool requests prefer a native config and can fall
back to an emulated one. No database migration is required.

For emulation the gateway sends tool definitions as prompt text, converts prior
calls and tool results into text, and asks the provider for complete
`<tool_call>` blocks. It buffers a non-streaming upstream response, validates
calls, and translates them into the normal gateway response; OpenAI and
Anthropic stream clients receive synthesized events after buffering. First-party
chat receives a JSON fallback. The gateway does not execute tools.

Emulation is **best effort**: instruction-following quality, latency and token
cost vary by provider/model. Test each pair before enabling it. Requests
combining active tools with JSON structured output require a native tool-capable
provider; emulated configs are not eligible for that combination. The shim rejects
unknown tools, malformed or truncated calls, unmet required/named choices,
parallel calls when disabled, and invalid arguments. Tool-call output must consist
only of complete tagged blocks and whitespace: prose or Markdown fences around
a block are rejected rather than returning an example as a callable tool request.
It validates a bounded JSON Schema subset (`type`, `enum`, `properties`, `required`, boolean
`additionalProperties`, `items`, numeric minimum/maximum, and string/array
length bounds, plus annotations). Other schema keywords fail closed when a call
is produced; use native tool calling for richer schemas. Invalid emulated
responses fail over or return an upstream error and are not billed to the user;
they do not cool down the provider. Invalid emulated attempts are recorded in
provider telemetry. When a shim is eligible, reserve estimation includes the
rewritten prompt and a small instruction cushion. This does not prevent prompt injection:
callers must independently validate and authorize every tool execution.
