# DAW MCP End-to-End Tests

Interactive test prompts for validating the DAW MCP server against Bitwig Studio.
Run these in a Claude Code session with the MCP connected.

This is the project's only test suite. There are no automated tests - each test
below has a human action, an expected result, and something to verify in Bitwig.

## Prerequisites

### Test Configuration

Create/update your config file with all tools enabled:

**Linux:** `~/.config/daw-mcp/config.json`
**macOS:** `~/Library/Application Support/daw-mcp/config.json`
**Windows:** `%APPDATA%\daw-mcp\config.json`

```json
{
  "gridResolution": 16,
  "bitwig": {
    "port": 8181,
    "cursorClipLengthBeats": 128,
    "scenes": 128
  },
  "mcp": {
    "selectionDelayMs": 400,
    "requestTimeoutMs": 10000
  },
  "tools": {
    "batch_move_notes": true,
    "batch_set_note_properties": true,
    "transpose_clip": true,
    "transpose_range": true,
    "batch_create_tracks": true,
    "batch_delete_tracks": true,
    "batch_set_track_properties": true
  }
}
```

### Test Project Setup

1. Create new project, save as `MCP-Test-Bitwig`
2. Create 4 instrument tracks named: `Test-1`, `Test-2`, `Test-3`, `Test-4`
3. Tracks 1-3: Add any melodic instrument (e.g., Polymer, FM-4)
4. Track 4: Add Drum Machine with standard mapping:
   - C1 (36): Kick
   - C#1 (37): Snare
   - D1 (38): Closed HH
   - D#1 (39): Open HH
5. Ensure clip launcher is visible (not arrangement view)
6. Leave all clip slots empty
7. Save project

---

## Phase 1: Connection

### Test 1.1: Bitwig Connected

**Human action:** Open Bitwig with the `MCP-Test-Bitwig` project

**Prompt:** "Get the current project info"

**Expected:**
- BPM, time signature and playback state returned
- A `grid` block with `resolution: 16`, `stepSize: 0.25`, `unit: "1/16th note"`
- No errors

(The not-connected case is Test 6.1.)

---

## Phase 2: Project & Track Operations

**Human action:** Ensure Bitwig is open with the test project

### Test 2.1: List Devices

**Prompt:** "List the devices on track 4"

**Expected:**
- Drum Machine listed, with enabled state and native/plugin type
- Devices returned in chain order with 1-based indices

**Verify in Bitwig:** The listed chain matches track 4's device chain

---

### Test 2.2: List Tracks

**Prompt:** "List all tracks in the project"

**Expected:**
- 4 tracks listed with 1-based indices (1, 2, 3, 4)
- Track names: Test-1, Test-2, Test-3, Test-4

---

### Test 2.3: Create Tracks

**Prompt:** "Create 2 new instrument tracks named 'Created-1' and 'Created-2'"

**Expected:**
- 2 tracks created successfully
- Created indices returned (5, 6)

**Verify in Bitwig:** Two new tracks appear at the end

---

### Test 2.4: Set Track Properties

**Prompt:** "Mute track 5 and solo track 6"

**Expected:**
- Success response
- Both operations completed

**Verify in Bitwig:** Track 5 is muted, track 6 is soloed

---

### Test 2.5: Delete Tracks

**Prompt:** "Delete tracks 5 and 6"

**Expected:**
- Success response
- Both tracks deleted

**Verify in Bitwig:** Only original 4 tracks remain

---

## Phase 3: Clip Operations

**Human action:** Select slot 1 on track 1 in Bitwig

### Test 3.1: Create Clip (Auto-find)

**Prompt:** "Create a new 4-beat clip on the cursor position"

**Expected:**
- Clip created successfully
- Returns trackIndex: 1, slotIndex: 1

**Verify in Bitwig:** Empty clip appears in track 1, slot 1

---

### Test 3.2: Create Clip (Specific Slot)

**Prompt:** "Create an 8-beat clip on track 2, slot 1, name it 'Test Clip'"

**Expected:**
- Clip created successfully
- Returns trackIndex: 2, slotIndex: 1, lengthInBeats: 8

**Verify in Bitwig:** Clip named "Test Clip" appears in track 2, slot 1

---

### Test 3.3: Create Clip (Occupied Slot - Should Fail)

**Prompt:** "Create a clip on track 2, slot 1"

**Expected:**
- Error: slot has content
- Suggests using overwrite=true

---

### Test 3.4: Create Clip (Overwrite)

**Prompt:** "Create a 16-beat clip on track 2, slot 1 with overwrite"

**Expected:**
- Success
- Old clip replaced

**Verify in Bitwig:** Clip in track 2, slot 1 is now 16 beats

---

### Test 3.5: List Clips

**Prompt:** "List all clips on track 1 and track 2"

**Expected:**
- Track 1: 1 clip at slot 1
- Track 2: 1 clip at slot 1
- Slot indices are 1-based

---

### Test 3.6: Set Clip Length

**Human action:** Select the clip on track 1, slot 1

**Prompt:** "Set the selected clip length to 8 beats"

**Expected:**
- Success response

**Verify in Bitwig:** Clip is now 8 beats long

---

### Test 3.7: Delete Clip

**Prompt:** "Delete the clip on track 2, slot 1"

**Expected:**
- Success response

**Verify in Bitwig:** Clip is gone from track 2, slot 1

---

## Phase 4: Note Operations

**Human action:** Select clip on track 1, slot 1

### Test 4.1: Set Notes (Lean Array Format)

**Prompt:** "Add the following notes to the selected clip: C3 at beat 0, E3 at beat 1, G3 at beat 2, C4 at beat 3. Use velocity 100 and duration 0.5 beats."

**Expected:**
- Notes: [[0, 60, 100, 0.5], [1, 64, 100, 0.5], [2, 67, 100, 0.5], [3, 72, 100, 0.5]]
- Success response

**Verify in Bitwig:** 4 notes visible in clip: C3, E3, G3, C4 at beats 0-3

---

### Test 4.2: Get Notes (Lean Format)

**Prompt:** "Read all notes from the selected clip"

**Expected:**
- 4 notes returned in lean format: [[x, y, velocity, duration], ...]
- Sorted by time

---

### Test 4.3: Get Notes (Verbose)

**Prompt:** "Read all notes from the selected clip with full properties"

**Expected:**
- 4 notes returned as objects with x, y, velocity, duration properties

---

### Test 4.4: Get Clip Stats

**Prompt:** "Get statistics for the selected clip"

**Expected:**
- noteCount: 4
- pitchRange: min 60, max 72
- pitchClasses: [0, 4, 7] (C, E, G)
- Analysis suggests C major

---

### Test 4.5: Move Notes

**Prompt:** "Move the note at beat 0, pitch 60 (C3) up by 2 semitones"

**Expected:**
- Success response

**Verify in Bitwig:** First note is now D3 (pitch 62)

---

### Test 4.6: Set Note Properties

**Prompt:** "Set the velocity of the note at beat 1, pitch 64 to 50"

**Expected:**
- Success response

**Verify in Bitwig:** Second note has lower velocity

---

### Test 4.7: Transpose Clip

**Prompt:** "Transpose all notes in the selected clip up by 12 semitones (one octave)"

**Expected:**
- Success response

**Verify in Bitwig:** All notes are now one octave higher

---

### Test 4.8: Transpose Range

**Prompt:** "Transpose notes between beat 2 and beat 3 down by 5 semitones"

**Expected:**
- Success, 2 notes transposed

**Verify in Bitwig:** Notes at beats 2-3 are lower pitched

---

### Test 4.9: Clear Specific Notes

**Prompt:** "Clear the note at beat 3"

**Expected:**
- Success, 1 note cleared

**Verify in Bitwig:** Only 3 notes remain

---

### Test 4.10: Clear All Notes

**Prompt:** "Clear all notes from the selected clip"

**Expected:**
- Success, all notes cleared

**Verify in Bitwig:** Clip is empty

---

## Phase 5: Euclidean Patterns

### Test 5.1: Create Euclidean Pattern (New Clip)

**Human action:** Ensure Bitwig is open with the test project

**Prompt:** "Create a euclidean drum pattern on track 4 with: kick (C1/36) 4 hits in 16 steps, closed hihat (D1/38) 7 hits in 16 steps, snare (C#1/37) 2 hits in 16 steps rotated by 4"

**Expected:**
- New clip created on track 4
- Pattern generated with notes at pitches 36, 37, 38

**Verify in Bitwig:** Clip with rhythmic drum pattern appears on track 4, sounds like a basic beat

---

### Test 5.2: Create Euclidean Pattern (Existing Clip)

**Human action:** Select the clip created in test 5.1

**Prompt:** "Add a euclidean pattern to the selected clip: open hihat (D#1/39) 3 hits in 8 steps"

**Expected:**
- Pattern added to existing clip
- Only D#1 notes cleared before adding

**Verify in Bitwig:** Open hihat pattern added, kick/snare/closed hihat preserved

---

## Phase 6: Error Handling

### Test 6.1: Bitwig Not Connected

**Human action:** Close Bitwig (or disable the Bitwig MCP Bridge controller)

**Prompt:** "List all tracks"

**Expected:**
- Connection error naming Bitwig Studio, the Bitwig MCP Bridge extension, and port 8181

---

### Test 6.2: Invalid Track Index

**Human action:** Reopen Bitwig with the test project (4 tracks)

**Prompt:** "Create a clip on track 99, slot 1"

**Expected:**
- Error about invalid track index

---

### Test 6.3: No Clip Selected

**Human action:** Deselect any clip (click empty area)

**Prompt:** "Get notes from the selected clip"

**Expected:**
- Error about no clip selected
- Suggests selecting in Bitwig or providing indices

---

## Cleanup

**Human action:**
1. Delete any clips created during testing
2. Save the test project
3. Close Bitwig if done testing

---

## Test Results Summary

| Phase | Tests | Passed | Failed | Notes |
|-------|-------|--------|--------|-------|
| 1. Connection | 1 | | | |
| 2. Project & Tracks | 5 | | | |
| 3. Clips | 7 | | | |
| 4. Notes | 10 | | | |
| 5. Euclidean | 2 | | | |
| 6. Errors | 3 | | | |
| **Total** | **28** | | | |
