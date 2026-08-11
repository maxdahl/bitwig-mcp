# Bitwig MCP Architecture

## Overview

MCP server for controlling Bitwig Studio from Claude.

```
                    Claude Code
                         │
                   MCP Protocol (stdio)
                         ▼
           ┌─────────────────────────────┐
           │   MCP Server (TypeScript)   │
           │  • Tool interface           │
           │  • Music analysis (Tonal.js)│
           │  • Euclidean rhythm gen     │
           └─────────────────────────────┘
                         │
                    TCP :8181
                         │
                         ▼
              ┌─────────────────────┐
              │  Bitwig Extension   │
              │       (Java)        │
              │  • JSON-RPC server  │
              │  • Bitwig API       │
              └─────────────────────┘
                         │
                         ▼
                  Bitwig Studio
```

## Components

### 1. MCP Server (TypeScript)

Location: `mcp-server/`

The bridge between Claude and the Bitwig extension:
- Exposes 19 MCP tools (see the tool tables below)
- Lazy TCP connection (connects on first use)
- Music theory analysis via Tonal.js
- Euclidean rhythm pattern generation

Key files:
- `src/index.ts` - Entry point
- `src/server.ts` - MCP server setup and request routing
- `src/tools/definitions.ts` - Tool JSON schemas
- `src/handlers/` - Tool handlers (batch-notes, batch-clips, euclid, etc.)
- `src/helpers/` - Utilities (indices, clip-selection)
- `src/daw-client.ts` - TCP client (`DAWClient`)
- `src/config.ts` - Configuration loading
- `src/music-analysis.ts` - Tonal.js chord/scale detection
- `src/euclidean.ts` - Rhythm pattern generation

### 2. Bitwig Extension (Java)

Location: `bitwig-extension/`

A `.bwextension` file that runs inside Bitwig Studio:
- Registers as a controller (no hardware needed)
- TCP server on `localhost:8181`
- JSON-RPC 2.0 protocol
- Full access to Bitwig's Controller API

Key classes:
- `BitwigMCPExtension` - Entry point, creates API objects
- `server/MCPServer` - TCP server, JSON-RPC handling
- `handlers/ClipHandler` - MIDI note read/write
- `handlers/DeviceHandler` - Device chain reads
- `handlers/CommandDispatcher` - Routes commands to handlers
- `config/ConfigReader` - Configuration loading

## Communication Protocol

JSON-RPC 2.0 over TCP, newline-delimited.

**Request:**
```json
{"jsonrpc": "2.0", "id": "1", "method": "clip.getNotes", "params": {"trackIndex": 1, "slotIndex": 1}}
```

**Response:**
```json
{"jsonrpc": "2.0", "id": "1", "result": {"notes": [[0, 60, 100, 0.5]], "count": 1}}
```

**Error:**
```json
{"jsonrpc": "2.0", "id": "1", "error": {"code": -32000, "message": "No clip at position"}}
```

See `PROTOCOL.md` for full method reference.

## Tool API

```typescript
// Operate on the clip selected in Bitwig's UI
batch_get_notes()
batch_set_notes({notes: [[0, 60, 100, 0.5]]})

// Or target a clip explicitly (1-based indices)
batch_get_notes({trackIndex: 1, slotIndex: 3})
```

### Core Tools (enabled by default)

| Category | Tools |
|----------|-------|
| Project | `get_project_info` (BPM, time signature, transport, grid) |
| Tracks | `list_tracks` |
| Devices | `list_devices` |
| Clips | `batch_list_clips`, `batch_create_clips`, `batch_delete_clips`, `set_clip_length` |
| MIDI Notes | `batch_get_notes`, `batch_set_notes`, `batch_clear_notes` |
| Analysis | `get_clip_stats` (includes Tonal.js chord/scale detection, grid detection with confidence) |
| Generative | `batch_create_euclid_pattern` |

### Optional Tools (disabled by default)

Enable in config with `"tool_name": true`:

| Tool | Use Case |
|------|----------|
| `batch_move_notes` | Shift note positions |
| `batch_set_note_properties` | Velocity, duration, MPE |
| `transpose_clip` | Transpose all notes |
| `transpose_range` | Transpose notes in range |
| `batch_create_tracks` | Create multiple tracks |
| `batch_delete_tracks` | Delete tracks |
| `batch_set_track_properties` | Volume, pan, mute, solo |

## Configuration

Shared config file, read by both the MCP server and `ConfigReader.java`:

| Platform | Path |
|----------|------|
| Linux | `~/.config/bitwig-mcp/config.json` |
| macOS | `~/Library/Application Support/bitwig-mcp/config.json` |
| Windows | `%APPDATA%\bitwig-mcp\config.json` |

See `docs/example-config.json` for all options.

## Implementation Status

### Done

- Track: list, name, volume, mute, solo, pan, arm, select, create, delete
- Clips: full MIDI note manipulation, create/delete, length, naming
- Notes: velocity, duration, mute, gain, pan, pressure, chance, timbre, transpose
- Scenes: count, create (`batch_create_clips` creates scenes when needed)
- Project: tempo/time signature read via `get_project_info`
- Devices: read a track's device chain via `list_devices`

### Not yet implemented

| Feature | Priority |
|---------|----------|
| Device/plugin parameter control | Next (roadmap phase 2) |
| Device insertion via popup browser | Roadmap phase 3 |
| Transport stop | Medium (clip/note ops during playback need verification) |
| Set tempo / time signature | Low |
| Delete scene | Low |
| Track color | Low |

## Out of Scope

- **Arrangement view** - Bitwig API doesn't expose it; the clip launcher is better suited for AI workflows anyway
- **Other DAWs** - this fork is Bitwig-only
