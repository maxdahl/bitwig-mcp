# bitwig-mcp

MCP server that lets Claude read and write MIDI clips in Bitwig Studio, and
read device chains.

Fork of [`ptaczek/daw-mcp`](https://github.com/ptaczek/daw-mcp) (MIT). Upstream
supported Bitwig and Ableton; **this fork is Bitwig-only** — Ableton support was
removed, along with the `daw` parameter every tool used to carry. Don't add it
back.

## Scope: clip launcher only

Arrangement view is out of scope, on purpose:

- The clip launcher gives discrete, addressable units (track × slot), which
  suits tool calls. A timeline does not.
- Bitwig's Controller API doesn't expose arrangement clips at all.
- The human arranges clips into songs. That part stays human.

## Project structure

```
bitwig-extension/   Java extension, runs inside Bitwig, TCP server on :8181
mcp-server/         TypeScript MCP server, bridges Claude to the extension
docs/               ARCHITECTURE.md, PROTOCOL.md, example-config.json
tests/              e2e-prompts.md — the only test suite (see Testing)
scripts/            release.sh / release.ps1
```

## Build and deploy

```bash
# Bitwig extension -> build/libs/bitwig-mcp-<version>.bwextension
cd bitwig-extension && gradle build && gradle copyExtension

# MCP server
cd mcp-server && npm install && npm run build   # tsc -> dist/
npm run bundle                                  # esbuild -> dist/mcp-server.js
```

Version comes from `mcp-server/package.json` — that is the single source of
truth, `build.gradle` reads it.

`copyExtension` drops the file in `~/Bitwig Studio/Extensions` (Linux).
**The extension does not hot-reload.** After every rebuild, reload it in
Bitwig: Settings → Controllers. If you renamed the artifact, delete the old
`.bwextension` first — two files with the same driver UUID conflict.

The MCP server's tool list is cached per connection. After changing tool
definitions, restart the MCP client or the change stays invisible.

## How a call flows

```
Claude → MCP server (stdio) → TCP :8181 → Bitwig extension → Bitwig API
```

`server.ts` looks the tool up in a registry, builds a
`HandlerContext { client, config, args }`, and calls the handler. The handler
sends one or more JSON-RPC methods over a single lazily-connected `DAWClient`.

There is no DAW resolution step and no connection probing — an earlier version
probed both DAW ports before every single tool call. It's gone.

Key files:

| File                                                   | Purpose                                                                          |
| ------------------------------------------------------ | -------------------------------------------------------------------------------- |
| `mcp-server/src/server.ts`                             | Tool registry, request routing, connection errors                                |
| `mcp-server/src/tools/definitions.ts`                  | All 19 tool schemas                                                              |
| `mcp-server/src/handlers/`                             | One module per domain (notes, clips, tracks, devices, euclid, analysis, project) |
| `mcp-server/src/helpers/clip-selection.ts`             | Cursor vs explicit clip targeting, selection delay                               |
| `mcp-server/src/daw-client.ts`                         | TCP client, newline-delimited JSON-RPC                                           |
| `bitwig-extension/.../BitwigMCPExtension.java`         | Entry point, creates all API objects in `init()`                                 |
| `bitwig-extension/.../handlers/CommandDispatcher.java` | Splits `category.action`, routes to a handler                                    |
| `bitwig-extension/.../config/ConfigReader.java`        | Reads the shared config file                                                     |

Extension identity lives in `BitwigMCPExtensionDefinition.java`: name
"Bitwig MCP Bridge", author and vendor `mxrd`, API version 18.

The Java package is still `com.pxaudio.bitwigmcp` — upstream's namespace, kept
deliberately so the rename stayed small. Not a mistake, and not worth changing
without a reason.

## Tool surface — 19 tools

**Enabled by default (12):** `get_project_info`, `list_tracks`, `list_devices`,
`batch_list_clips`, `batch_create_clips`, `batch_delete_clips`,
`set_clip_length`, `batch_get_notes`, `batch_set_notes`, `batch_clear_notes`,
`get_clip_stats`, `batch_create_euclid_pattern`

**Disabled by default (7)** — enable with `"tool_name": true` in config:
`transpose_clip`, `transpose_range`, `batch_move_notes`,
`batch_set_note_properties`, `batch_create_tracks`, `batch_delete_tracks`,
`batch_set_track_properties`

`get_project_info` is the orientation call. It returns BPM, time signature and
transport state, plus a `grid` block (`resolution`, `stepSize`, `unit`). It also
doubles as the connection check — there is no separate discovery tool.

All indices in the tool layer are **1-based** (track 1 = first track) and get
converted to 0-based before hitting the Bitwig API. Cursor selections coming
back from Bitwig are already 0-based. `helpers/indices.ts` owns the conversion;
mixing these up is the easiest bug to write here.

### Clip targeting

Clip tools work on whatever is selected in Bitwig's UI when you omit
`trackIndex`/`slotIndex`. Pass both to target a specific clip — that path
selects the clip first, then waits `mcp.selectionDelayMs` (default 400ms) for
the cursor clip to follow.

That delay is load-bearing. Drop it and writes silently land in the previously
selected clip, with no error.

### Note format

Read (`batch_get_notes`) returns lean arrays by default:

```json
{
  "notes": [
    [0, 60, 100, 0.5],
    [4, 64, 80, 0.25]
  ],
  "count": 2
}
```

`[x, y, velocity 0-127, duration]`. Pass `verbose: true` for full properties
(gain, pan, pressure, timbre, transpose, chance, muted). Writes accept both
lean arrays and objects — the format is auto-detected.

Bitwig quantizes note positions to the grid; that's an API limitation, and
writes are quantized on the way in. Bitwig has no batch note write, so
`batch_set_notes` loops one `clip.setNote` per note and reports
`completed`/`failed` counts.

Write operations return `{"success": true}` and nothing else on success.

## Protocol

JSON-RPC 2.0 over TCP, newline-delimited, `category.action` method names.
Categories: `project`, `track`, `clip`, `transport`, `device`, `ping`.

Full method reference in `docs/PROTOCOL.md`.

## Configuration

One file shared by both sides:

| Platform | Path                                                   |
| -------- | ------------------------------------------------------ |
| Linux    | `~/.config/bitwig-mcp/config.json`                     |
| macOS    | `~/Library/Application Support/bitwig-mcp/config.json` |
| Windows  | `%APPDATA%\bitwig-mcp\config.json`                     |

Missing file or missing section means defaults. See `docs/example-config.json`.

**The two sides do not read the same keys.** Check both before changing the
shape:

- `mcp-server/src/config.ts` reads `gridResolution`, `bitwig.port`,
  `bitwig.cursorClipLengthBeats`, `bitwig.scenes`, `mcp.*`, `tools.*`
- `ConfigReader.java` reads `gridResolution`, `bitwig.port`,
  `bitwig.cursorClipLengthBeats`, `bitwig.scenes`, and **`bitwig.devices`**
  (device bank size per track, default 16) — which has no TypeScript equivalent
  and isn't in `example-config.json`

`ConfigReader` also has `tracks` (128), `sends` (8) and `clipKeys` (128) fields,
but never reads them from the file. They are effectively hardcoded.

This is why the `bitwig` block stays nested — flattening it breaks the Java
side.

Grid: `stepSize = 4 / gridResolution`, `clipSteps = cursorClipLengthBeats ×
(gridResolution / 4)`.

## Bitwig API constraints

**Most API objects can only be created during `init()`.** Track banks, cursor
track, cursor clip, transport, device banks, and every observer
(`markInterested()`) are created once at startup and reused. You cannot create
them on demand inside a handler.

This is the single biggest constraint on new features. It turns capability
questions into object-budget questions: a device bank already exists per track
(`config.getDevices()`, default 16 devices), created in the init loop — so
anything per-device you want to reach has to be created there too, for every
track × device slot up front.

Note reads are pull-based: `ClipHandler.getNotes()` walks step positions and
checks `clip.getStep(...).state()`. Synchronous and race-free, unlike the async
observer pattern.

**Never guess API signatures from memory.** Two references, and they disagree
on purpose:

- Offline JavaDoc at `/opt/bitwig-studio/resources/doc/control-surface/api/` —
  use for semantics, what a method actually does
- `javap` against the pinned `extension-api:18` jar — ground truth for what
  compiles

The JavaDoc ships with the installed Bitwig and may document methods newer than
API 18. When they disagree, `javap` wins, or bump the pinned version
deliberately.

## Testing

**`tests/e2e-prompts.md` is the entire test strategy.** 28 manual prompts across
6 phases, each with a human action, an expected result, and something to verify
in Bitwig. There are no automated tests anywhere: `gradle test` reports
`NO-SOURCE`, and `mcp-server/package.json` has no test script.

Don't conclude the project is untested and invent a parallel process. Extend
this one. Adding tests for a feature is part of that feature being done.

Running it needs a `MCP-Test-Bitwig` project set up as described in the file's
prerequisites, plus a config file with the optional tools enabled.

`tests/results/2026-01-01-e2e-results.md` records 36/36 passing, but that is
upstream's run on their machine against the old dual-DAW suite. It is history,
not a baseline.

## Known drift and traps

Verified against source on 2026-08-11:

- **`transport_set_position` does not exist.** It is listed in
  `DEFAULT_DISABLED_TOOLS` in `mcp-server/src/config.ts`, but there is no tool
  definition and no handler. Enabling it in config does nothing.
- `handlers/index.ts` doesn't re-export `handleListDevices`. `server.ts`
  imports it directly from `./handlers/devices.js`, so nothing breaks — the
  barrel is just incomplete.
- `docs/PROTOCOL.md` has no `device.list` entry, though the method exists.
- `README.md` shows a `bitwig-mcp-0.8.4/` release tree; check it against the
  actual `package.json` version before a release.

## Git workflow — standing rule

**Never commit directly to `main`. Branch first, before making any change.**
This applies to one-line doc edits and throwaway spikes too.

Branch names follow `<type>/<short-slug>`: `feat/device-params`,
`fix/browser-cancel`, `refactor/remove-ableton`, `spike/non-cursor-remote-controls`.
One branch per self-contained piece of work.

Committing, merging and pushing are Max's calls. Branching happens by default;
landing the branch does not. Keep commit messages short and precise.
