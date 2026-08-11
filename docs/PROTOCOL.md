# Bitwig MCP Protocol Specification

JSON-RPC 2.0 protocol over TCP for communication between the MCP server and the Bitwig extension.

> **Version 0.8.4** - Core MIDI note manipulation and scene operations fully implemented. Auto-scene-creation ensures clips can always be created even when no empty slots exist. Clip stats now include grid detection with confidence scoring.

## Transport

- **Protocol**: TCP
- **Default Port**: 8181
- **Message Format**: JSON-RPC 2.0, newline-delimited

## Request Format

```json
{
  "jsonrpc": "2.0",
  "id": "unique-request-id",
  "method": "category.action",
  "params": {}
}
```

## Response Format

**Success:**
```json
{
  "jsonrpc": "2.0",
  "id": "unique-request-id",
  "result": { ... }
}
```

**Error:**
```json
{
  "jsonrpc": "2.0",
  "id": "unique-request-id",
  "error": {
    "code": -32000,
    "message": "Error description"
  }
}
```

---

## Methods

### Project

#### `project.getInfo`

Get project information.

**Params:** none

**Result:**
```json
{
  "bpm": 120.0,
  "timeSignatureNumerator": 4,
  "timeSignatureDenominator": 4,
  "isPlaying": false,
  "isRecording": false
}
```

---

### Transport

#### `transport.setPosition`

Set playback position.

**Params:**
```json
{
  "beats": 4.0
}
```

**Result:** `{"success": true}`

#### `transport.togglePlay`

Toggle playback.

**Params:** none

**Result:** `{"success": true}`

#### `transport.toggleRecord`

Toggle recording.

**Params:** none

**Result:** `{"success": true}`

#### `transport.getStatus`

Get transport status.

**Params:** none

**Result:**
```json
{
  "isPlaying": true,
  "isRecording": false,
  "position": 8.0
}
```

---

### Track

**Every track-addressing method takes `trackIndex`, 0-based.** It was `index`
until 2026-08-11, which disagreed with the `device.*` methods and with this
document - the rename brought the code to what was already specified here.
A bridge and an MCP server from different sides of that change will not talk
to each other: the mismatch surfaces as `Missing 'trackIndex' parameter`,
which is loud rather than silent, but **rebuild both halves together**.

#### `track.list`

List all tracks.

**Params:** none

**Result:**
```json
{
  "tracks": [
    {
      "trackIndex": 0,
      "name": "Bass",
      "type": "instrument",
      "group": "Synths",
      "isGroup": false,
      "volume": 0.8,
      "pan": 0.0,
      "mute": false,
      "solo": false,
      "arm": false
    }
  ]
}
```

#### `track.get`

Get single track info.

**Params:**
```json
{
  "trackIndex": 1
}
```

**Result:** Same as single track in `track.list`

#### `track.create`

Create a new track.

**Params:**
```json
{
  "type": "instrument",
  "name": "Synth",
  "position": -1
}
```
- `type`: "instrument", "audio", or "effect"
- `position`: 1-based index, -1 for end

**Result:** `{"success": true}`

**No index is returned, and none can be.** Bitwig's
`Application.createInstrumentTrack(int)` and friends return `void`, so the
extension has no reference to what it just made. The MCP layer discovers where
the track landed by diffing `track.list` before and after - see
`handleBatchCreateTracks`. Do not add a `trackIndex` here without solving that
first; this line previously claimed one and it was never true.

#### `track.delete`

Delete a single track. The MCP layer resolves names and sorts descending
before calling this repeatedly - the bridge itself deletes one track per call.

**Params:**
```json
{
  "trackIndex": 0
}
```

**Result:** `{"success": true}`

#### `track.setName`

Set track name.

**Params:**
```json
{
  "trackIndex": 1,
  "name": "New Name"
}
```

**Result:** `{"success": true}`

#### `track.setVolume`

Set track volume.

**Params:**
```json
{
  "trackIndex": 1,
  "volume": 0.75
}
```

**Result:** `{"success": true}`

#### `track.setPan`

Set track pan.

**Params:**
```json
{
  "trackIndex": 1,
  "pan": 0.0
}
```

**Result:** `{"success": true}`

#### `track.setMute`

Set track mute state.

**Params:**
```json
{
  "trackIndex": 1,
  "mute": true
}
```

**Result:** `{"success": true}`

#### `track.setSolo`

Set track solo state.

**Params:**
```json
{
  "trackIndex": 1,
  "solo": true
}
```

**Result:** `{"success": true}`

#### `track.setArm`

Set track arm state.

**Params:**
```json
{
  "trackIndex": 1,
  "arm": true
}
```

**Result:** `{"success": true}`

#### `track.select`

Select a track in the DAW UI.

**Params:**
```json
{
  "trackIndex": 1
}
```

**Result:** `{"success": true}`

---

### Clip

#### `clip.list`

List clips with content in a track.

**Params:**
```json
{
  "trackIndex": 1
}
```
- `trackIndex`: optional, uses cursor track if omitted

**Result:**
```json
{
  "clips": [
    {
      "slotIndex": 1,
      "name": "Intro",
      "length": 4.0,
      "isPlaying": false,
      "isRecording": false
    }
  ]
}
```

#### `clip.create`

Create a clip.

**Params:**
```json
{
  "trackIndex": 1,
  "slotIndex": 1,
  "lengthInBeats": 4,
  "name": "New Clip"
}
```
- `slotIndex`: optional, auto-finds empty slot if omitted

**Result:**
```json
{
  "success": true,
  "slotIndex": 1
}
```

#### `clip.delete`

Delete a clip.

**Params:**
```json
{
  "trackIndex": 1,
  "slotIndex": 1
}
```

**Result:** `{"success": true}`

#### `clip.select`

Select a clip (moves cursor).

**Params:**
```json
{
  "trackIndex": 1,
  "slotIndex": 1
}
```

**Result:** `{"success": true}`

#### `clip.getSelection`

Get currently selected clip position.

**Params:** none

**Result:**
```json
{
  "trackIndex": 1,
  "slotIndex": 1,
  "hasClip": true
}
```

#### `clip.hasContent`

Check if a slot has a clip.

**Params:**
```json
{
  "trackIndex": 1,
  "slotIndex": 1
}
```

**Result:**
```json
{
  "hasContent": true
}
```

#### `clip.findEmptySlots`

Find empty slots in a track.

**Params:**
```json
{
  "trackIndex": 1,
  "count": 3,
  "startSlot": 1
}
```

**Result:**
```json
{
  "emptySlots": [2, 5, 6]
}
```

#### `clip.getSceneCount`

Get total scene count in project.

**Params:** none

**Result:**
```json
{
  "sceneCount": 16
}
```

#### `clip.createScene`

Create new scene(s) at the end of the project.

**Params:**
```json
{
  "count": 1
}
```
- `count`: Number of scenes to create (default: 1)

**Result:**
```json
{
  "success": true,
  "created": 1,
  "sceneCount": 17
}
```

#### `clip.setName`

Rename the clip **the cursor is currently on**.

`trackIndex` and `slotIndex` are optional and do **not** select the clip -
they are a guard. Bitwig offers no way to rename a slot directly
(`ClipLauncherSlot.name()` is a read-only `StringValue`; only `Clip.setName`
exists, and a `Clip` is always a cursor), so the caller must select first.
When the coordinates are given they are checked against where the cursor
actually is, and a mismatch **refuses the write** rather than renaming
whichever clip happened to be selected.

Always pass them. Without them a rename issued before the cursor has moved
silently renames a bystander clip.

**Params:**
```json
{
  "trackIndex": 0,
  "slotIndex": 0,
  "name": "Verse A"
}
```

**Result:** `{"success": true, "trackIndex": 0, "slotIndex": 0, "name": "Verse A"}`

#### `clip.setLength`

Set clip length.

**Params:**
```json
{
  "trackIndex": 1,
  "slotIndex": 1,
  "lengthInBeats": 8
}
```

**Result:** `{"success": true}`

#### `clip.stop`

Stop a playing clip.

**Params:**
```json
{
  "trackIndex": 1,
  "slotIndex": 1
}
```

**Result:** `{"success": true}`

---

### Notes

All note methods support optional `trackIndex/slotIndex` params. If omitted, uses cursor selection.

#### `clip.getNotes`

Get MIDI notes from a clip.

**Params:**
```json
{
  "trackIndex": 1,
  "slotIndex": 1,
  "verbose": false
}
```

**Result (lean format, default):**
```json
{
  "notes": [[0, 60, 100, 0.5], [4, 64, 80, 0.25]],
  "count": 2,
  "clipLength": 4.0
}
```
Format: `[x (step), y (pitch), velocity (0-127), duration (beats)]`
- `clipLength`: Clip length in beats (used for stats calculations)

**Result (verbose):**
```json
{
  "notes": [
    {
      "x": 0,
      "y": 60,
      "velocity": 100,
      "duration": 0.5,
      "gain": 1.0,
      "pan": 0.0,
      "pressure": 0.0,
      "timbre": 0.0,
      "transpose": 0,
      "chance": 1.0,
      "muted": false
    }
  ],
  "count": 1,
  "clipLength": 4.0
}
```

#### `clip.setNote`

Add or modify a single note.

**Params:**
```json
{
  "trackIndex": 1,
  "slotIndex": 1,
  "x": 0,
  "y": 60,
  "velocity": 100,
  "duration": 0.5
}
```

**Result:** `{"success": true}`

#### `clip.clearNote`

Remove a single note.

**Params:**
```json
{
  "trackIndex": 1,
  "slotIndex": 1,
  "x": 0,
  "y": 60
}
```

**Result:** `{"success": true}`

#### `clip.clearAllNotes`

Remove all notes from a clip.

**Params:**
```json
{
  "trackIndex": 1,
  "slotIndex": 1
}
```

**Result:** `{"success": true}`

#### `clip.clearNotesAtPitch`

Remove all notes at a specific pitch.

**Params:**
```json
{
  "trackIndex": 1,
  "slotIndex": 1,
  "pitch": 60
}
```

**Result:** `{"success": true}`

#### `clip.moveNote`

Move a note by offset.

**Params:**
```json
{
  "trackIndex": 1,
  "slotIndex": 1,
  "x": 0,
  "y": 60,
  "dx": 4,
  "dy": 0
}
```

**Result:** `{"success": true}`

#### `clip.transpose`

Transpose all notes in a clip.

**Params:**
```json
{
  "trackIndex": 1,
  "slotIndex": 1,
  "semitones": 5
}
```

**Result:** `{"success": true}`

### Note Property Setters

These methods modify individual properties of existing notes.

#### `clip.setNoteVelocity`

**Params:**
```json
{
  "trackIndex": 1,
  "slotIndex": 1,
  "x": 0,
  "y": 60,
  "velocity": 0.8
}
```
- `velocity`: 0.0 to 1.0 (normalized)

**Result:** `{"success": true}`

#### `clip.setNoteDuration`

**Params:**
```json
{
  "trackIndex": 1,
  "slotIndex": 1,
  "x": 0,
  "y": 60,
  "duration": 0.5
}
```

**Result:** `{"success": true}`

#### `clip.setNoteGain`

**Params:**
```json
{
  "trackIndex": 1,
  "slotIndex": 1,
  "x": 0,
  "y": 60,
  "gain": 1.0
}
```

**Result:** `{"success": true}`

#### `clip.setNotePan`

**Params:**
```json
{
  "trackIndex": 1,
  "slotIndex": 1,
  "x": 0,
  "y": 60,
  "pan": 0.0
}
```
- `pan`: -1.0 to 1.0

**Result:** `{"success": true}`

#### `clip.setNotePressure`

**Params:**
```json
{
  "trackIndex": 1,
  "slotIndex": 1,
  "x": 0,
  "y": 60,
  "pressure": 0.5
}
```

**Result:** `{"success": true}`

#### `clip.setNoteTimbre`

**Params:**
```json
{
  "trackIndex": 1,
  "slotIndex": 1,
  "x": 0,
  "y": 60,
  "timbre": 0.0
}
```
- `timbre`: -1.0 to 1.0

**Result:** `{"success": true}`

#### `clip.setNoteTranspose`

**Params:**
```json
{
  "trackIndex": 1,
  "slotIndex": 1,
  "x": 0,
  "y": 60,
  "transpose": 12
}
```

**Result:** `{"success": true}`

#### `clip.setNoteChance`

**Params:**
```json
{
  "trackIndex": 1,
  "slotIndex": 1,
  "x": 0,
  "y": 60,
  "chance": 0.5
}
```
- `chance`: 0.0 to 1.0 (probability)

**Result:** `{"success": true}`

#### `clip.setNoteMuted`

**Params:**
```json
{
  "trackIndex": 1,
  "slotIndex": 1,
  "x": 0,
  "y": 60,
  "muted": true
}
```

**Result:** `{"success": true}`

---

### Utility

#### `ping`

Health check.

**Params:** none

**Result:** `{"pong": true}`

---

## Index Convention

All indices are **1-based** in the protocol:
- Track 1 = first track
- Slot 1 = first clip slot
- Internally converted to 0-based for DAW APIs

---

## Error Handling

Extensions return errors for unsupported features:
```json
{
  "error": {
    "code": -32001,
    "message": "Feature not supported: note.chance"
  }
}
```

---

## MCP Server Layer

The MCP server provides higher-level batch operations that call these protocol methods:

| MCP Tool | Protocol Methods Used |
|----------|----------------------|
| `batch_set_notes` | Multiple `clip.setNote` calls |
| `batch_clear_notes` | Multiple `clip.clearNote` or `clip.clearAllNotes` |
| `batch_move_notes` | Multiple `clip.moveNote` calls |
| `batch_set_note_properties` | Multiple `clip.setNote*` calls |
| `batch_create_clips` | `clip.findEmptySlots` + `clip.createScene` (if needed) + multiple `clip.create` |
| `batch_list_clips` | Multiple `clip.list` calls |
| `get_clip_stats` | `clip.getNotes` + analysis |
| `batch_create_euclid_pattern` | Pattern generation + `clip.create` + `clip.setNote` |
| `transpose_range` | `clip.getNotes` + filtering + `clip.moveNote` |
