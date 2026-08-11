# Bitwig MCP End-to-End Tests

Interactive test prompts for validating the Bitwig MCP server against Bitwig Studio.
Run these in a Claude Code session with the MCP connected.

This is the project's only test suite. There are no automated tests - each test
below has a human action, an expected result, and something to verify in Bitwig.

## Prerequisites

### Test Configuration

Create/update your config file with all tools enabled:

**Linux:** `~/.config/bitwig-mcp/config.json`
**macOS:** `~/Library/Application Support/bitwig-mcp/config.json`
**Windows:** `%APPDATA%\bitwig-mcp\config.json`

```json
{
  "gridResolution": 16,
  "bitwig": {
    "port": 8181,
    "cursorClipLengthBeats": 128,
    "scenes": 128,
    "debugLogging": false,
    "paramDevices": 4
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

`debugLogging` controls per-event console output (clip slot selection, scene
count). **Leave it `false` unless you are debugging selection.** With it on,
the slot observers report the state of every slot when they first flush -
128 tracks x 128 scenes is 16384 lines at startup, before anything has
happened, which pushes real output out of Bitwig's console scrollback. That
is how the load-cost line went missing during the 2026-08-11 spike.

Turn it on when a test involves clip selection behaving oddly, and turn it
back off afterwards.

**Track addressing changed on 2026-08-11:** every tool that takes a track
index now spells it **`trackIndex`**, not `index`, matching the device tools
and `docs/PROTOCOL.md`. This runs all the way to the bridge, so the extension
and the MCP server **must be rebuilt together** - a mismatched pair fails with
`Missing 'trackIndex' parameter` rather than doing something quietly wrong.

### Test Project Setup

1. Create new project, save as `MCP-Test-Bitwig`
2. Create 4 instrument tracks named: `Test-1`, `Test-2`, `Test-3`, `Test-4`
3. Tracks 1-3: Add any melodic instrument (e.g., Polymer, FM-4)
4. Track 4: Add Drum Machine with standard mapping:
   - C1 (36): Kick
   - C#1 (37): Snare
   - D1 (38): Closed HH
   - D#1 (39): Open HH
5. Add one effect track, left at its default name `FX 1`
6. Ensure clip launcher is visible (not arrangement view)
7. Leave all clip slots empty
8. Reset all track properties: volume and pan at their defaults, nothing
   muted, soloed or armed
9. Save project

Note that Bitwig always has a **Master** track, and `list_tracks` returns it.
A correctly set up project therefore reports **6** tracks, not 4:

| Index | Track    | Type       |
| ----- | -------- | ---------- |
| 1-4   | `Test-1` … `Test-4` | Instrument |
| 5     | `FX 1`   | Effect     |
| 6     | `Master` | Master     |

**Several tests below check index positions against exactly this layout**, so
adding or removing a track breaks them. The effect track is part of the
layout on purpose: it sits between the instrument tracks and `Master`, which
is what makes the index-shift tests (2.7, 2.8, 2.9) show a shift at all.

Bitwig places a newly added instrument track **after the last instrument
track and before the effect tracks**, not at the end. Observed 2026-08-11:
adding an instrument track to this layout put it at index 5 and pushed `FX 1`
5→6 and `Master` 6→7. The expected indices in 2.3, 2.7 and 2.9 follow from
that.

Step 8 matters more than it looks. A previous session left `Test-1` at volume
0.772, `Test-2` panned and soloed and `Test-3` armed, and Test 2.2 asserts the
defaults - so a stale project fails a test that has nothing wrong with it.

### Controller takeover mode - a documented hazard that did not reproduce

This section used to state as fact that `SettableRangedValue.set()` is
**always** silently discarded under `Pickup` takeover, and that this explained
a volume write doing nothing. That certainty is wrong in both directions, so
here is what is actually known.

**Bitwig's JavaDoc says takeover can affect `set()`:**

- `set(double)` - "The value may not be set immediately if the user has
  configured a take over strategy for the controller."
- `setImmediately(double)` - "The value change is applied immediately and does
  not care about what take over mode the [user configured]."

**But it did not reproduce.** Measured 2026-08-11 with takeover confirmed on
`Pickup`:

- `track.volume().set(...)` - the exact call `TrackHandler.setTrackVolume`
  makes - **landed in 20ms**, confirmed by reading the value back.
- The same write with `setImmediately()` landed in 21ms. No difference.
- A device remote control written with `set()` landed in 21ms, likewise.

So `set()` is not unconditionally swallowed under `Pickup`, and the earlier
observation - two volume writes doing nothing, repeatedly, with `Pickup`
confirmed - is **unexplained**. Two contradictory observations of the same
call under the same setting means something else differed between the
sessions, and nobody has found what.

**What to do with that:**

- **Use `setImmediately()` for every programmatic write anyway.** The JavaDoc
  is explicit that it ignores takeover, and a script applying an explicit
  command should never wait on hardware-fader pickup. This holds whatever
  caused the original failure, so it is not a guess dressed as a fix. The
  phase 2 device parameter tools already do this.
- **Do not treat `setImmediately()` as a diagnosis.** If Test 2.5 still fails,
  switching the call may hide the real cause rather than fix it. Record the
  failure before changing anything.
- Takeover mode no longer needs setting to anything in particular before a
  run, but **record which mode was used** - it is one of the few variables
  that could explain the contradiction.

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
- `isPlugin: false`, `deviceType: "instrument"`
- **`hasDrumPads: true`** - this is the field that identifies the device as a
  Drum Machine
- `hasLayers`, `hasSlots` and `isNested` present as booleans

**Verify in Bitwig:** The listed chain matches track 4's device chain

**Do not expect the name to say "Drum Machine".** Bitwig's API has no device
class or ID: `Device` offers `name()`, `presetName()`, `presetCategory()`,
`deviceType()` (only instrument / audio-effect / note-effect) and
`isPlugin()`, and nothing else. `name()` is whatever the user or the loaded
preset calls it - on 2026-08-11 this device reported `name: "Ambient E-Drum"`
with `presetName: "Ambient E-Drums"`, and nothing in the response said what
kind of device it was. The structural flags are the answer to that question,
which is why they were added.

---

### Test 2.1b: A Melodic Instrument Has No Drum Pads

**Prompt:** "List the devices on track 1"

**Expected:**
- The melodic instrument from setup (Polymer, FM-4, whatever was used)
- **`hasDrumPads: false`**
- `deviceType: "instrument"`, same as track 4 - which is the point: the two
  tracks are indistinguishable on `deviceType` alone

The control for 2.1. A flag that is `true` everywhere says nothing, and one
device on its own cannot show that.

---

### Test 2.2: List Tracks

**Prompt:** "List all tracks in the project"

**Expected:**
- **6** tracks listed with 1-based indices (1 … 6)
- Indices 1-4: `Test-1`, `Test-2`, `Test-3`, `Test-4`, all `type: "Instrument"`
- Index 5: `FX 1`, an effect track. **Record the exact `type` string on the
  first run** - ours has never been asserted, and guessing it here would be
  inventing a result
- Index 6: `Master`, `type: "Master"`
- Each track carries `volume`, `pan`, `mute`, `solo`, `arm` and `color`
- Each track also carries `group` and `isGroup`. With no groups in the test
  project, every `group` reads **`"top level"`** and every `isGroup` is
  `false`. `group` is what makes a duplicate track name addressable, so it
  must be present on every track, not only on grouped ones
- `volume` and `pan` are normalised 0-1, **not** dB and not signed. Pan 0.5 is
  centre. Instrument tracks default to volume `0.5407…`; `Master` defaults to
  `0.7937…`, which is unity (0 dB)
- All of `mute`, `solo`, `arm` are `false` on a fresh project

---

### Test 2.3: Create Tracks

**Prompt:** "Create 2 new instrument tracks named 'Created-1' and 'Created-2'"

**Expected:**
- 2 tracks created, `completed: 2`, `failed: 0`
- `createdIndices` is `[5, 6]` - **populated, not an empty array**
- `created` reports each track with `nameConfirmed: true`
- A follow-up "list all tracks" shows 8 tracks, with index 5 named
  **`Created-1`** and index 6 named **`Created-2`**
- `FX 1` has moved from index 5 to index 7, and `Master` from 6 to 8

**Verify in Bitwig:** Two new tracks appear after `Test-4` and before `FX 1`,
carrying the requested names

**Fixed 2026-08-11, previously a known failure.** Tracks were created as
`Inst 6` / `Inst 7` with `createdIndices: []`, while the call reported
`success: true`. Bitwig's create methods return `void`, so the handler had no
index, and it guarded *both* the index push and the rename on having one.
The index is now discovered by diffing the track bank after waiting for the
new track to appear.

**Do not mark this passed on `completed: 2` alone** - the names are the
assertion that matters, and `nameConfirmed` is what proves them.

**Human action after the test:** delete `Created-1` and `Created-2` if you are
not continuing straight into 2.7

---

### Test 2.4: Set Track Properties

**Prompt:** "Mute track 1, arm track 2 and solo track 3"

**Expected:**
- Success response, `completed: 3`, `failed: 0`
- A follow-up "list all tracks" shows exactly: track 1 `mute: true`, track 2
  `arm: true`, track 3 `solo: true`, and every other flag still `false`

**Verify in Bitwig:** Track 1 muted, track 2 record-armed, track 3 soloed

**Fixed 2026-08-11, previously a known failure.** `batch_set_track_properties`
used to accept only `index`, `name`, `volume`, `mute` and `solo`. With no `arm`
field in the schema nothing was sent, so the arm half of a prompt was silently
dropped - the extension supported it all along (`TrackHandler` dispatches
`setArm`) and `list_tracks` already reported it, making the value readable but
not writable. `pan` had the same gap. Both are now writable; Test 2.5b covers
them directly.

---

### Test 2.5: Set Track Volume (read-back required)

**Human action:** Note which takeover mode is set, and record it with the
result

**Prompt:** "Set track 1 volume to 0.3, then read it back and tell me the value"

**Expected:**
- Write reports success
- Read-back reports `volume: 0.3` on track 1

**Verify in Bitwig:** Track 1's fader has visibly moved

**Status as of 2026-08-11: unresolved.** The failure logged here was a write
reported as `success: true` while the volume stayed put, seen twice. It was
attributed to the `Pickup` takeover strategy swallowing `Parameter.set()`.

Under `Pickup`, that same call was then measured landing in 20ms - so the
mechanism does not hold as stated, and the failure has no confirmed cause.
Bitwig's JavaDoc does warn that `set()` "may not be set immediately" under a
takeover strategy, so takeover is not off the hook either; it just does not
explain a write that failed *every* time. See the takeover section in the
Prerequisites.

So **run this as a genuine open question**, not as a known failure with a
known fix. Three outcomes worth distinguishing:

- **It passes.** The original observation was mistaken, or the conditions
  differed. Record the takeover mode and the project state, and retire the
  failure note.
- **It fails.** A real bug with no known cause. **Record it before changing
  anything** - switching to `setImmediately()` at that point may hide the
  cause rather than fix it.
- **It fails and `setImmediately()` fixes it.** Then takeover is back in play
  and the condition that makes it bite needs finding, because it did not bite
  during the 2026-08-11 measurement.

Separately from this test: `setImmediately()` is the right call for
programmatic writes regardless, per the Prerequisites. Changing
`TrackHandler` to use it is worth doing on its own merits - just not as the
answer to this test until this test has been run.

The read-back is the whole point either way - never assert on the write
response alone.

---

### Test 2.5b: Arm And Pan Are Writable At All

**Prompt:** "Arm track 3 and pan track 2 to 0.25, then read both back"

**Expected:**
- Success
- Read-back shows `arm: true` on track 3 and `pan: 0.25` on track 2

**Verify in Bitwig:** Track 3's record-arm button is lit, track 2's pan knob
sits left of centre

**Fixed 2026-08-11.** `arm` and `pan` were dispatched in the Java handler and
present in the `list_tracks` payload, but the tool schema exposed neither - so
both were readable and neither was writable. Nothing errored, because no call
was ever made. An agent could see a track was unarmed and had no way to act on
it.

Note the scales: **track pan is 0-1 with 0.5 centre**, while *note* pan
elsewhere in this tool surface is -1 to 1. Passing -0.5 here does not pan
left, it clamps to hard left.

**Human action after the test:** disarm track 3 and return track 2 to centre
(0.5), or Test 2.2 will fail on the next run

---

### Test 2.6: Solo Is Additive, Not Exclusive

**Human action:** Ensure track 3 is still soloed from Test 2.4

**Prompt:** "Solo track 4"

**Expected:**
- Success response
- A follow-up "list all tracks" shows **both** track 3 and track 4 with
  `solo: true`

This documents current behaviour rather than asserting it is correct.
Soloing does not clear other solos, and `solo` on one track does not set
`mute: true` on the others - `list_tracks` reports the explicit per-track
flags only, so a caller cannot tell what is actually audible without applying
solo logic itself. If an exclusive-solo mode is ever added, this test needs
rewriting rather than deleting.

---

### Test 2.7: Track Indices Shift When A Track Is Inserted

**Human action:** In Bitwig, add one instrument track. Bitwig puts it after
the last instrument track by itself - do not drag it anywhere

**Prompt:** "List all tracks in the project"

**Expected:**
- 9 tracks (4 test + 2 created + 1 new + `FX 1` + `Master`)
- The new track occupies index 7
- `FX 1` has moved from index 7 to index 8, and `Master` from 8 to 9

This is the structural case that makes track indices unsafe to cache. An
index read before the insert now addresses a *different existing track* -
which is why using a stale one fails silently instead of erroring. It also
confirms the track bank picks up tracks created after `init()`, with no
reconnect and no extension reload.

---

### Test 2.8: Delete Tracks (indices shift down)

**Prompt:** "Delete the tracks named Created-1, Created-2, and the one you
just saw added"

**Expected:**
- Success response, 3 tracks deleted
- A follow-up "list all tracks" shows 6 tracks again
- `FX 1` is back at index 5 and `Master` at index 6
- All four `Test-*` tracks survive, with their names intact

**Verify in Bitwig:** Only the 4 original test tracks, `FX 1` and `Master`
remain

Deleting a *set* of tracks is the dangerous direction: indices shift **down**
as each one goes, so deleting ascending indices in a loop removes whatever
slid into position rather than what was asked for. `batch_delete_tracks`
sorts descending before deleting, which is why this passes. If that sort is
ever touched, this test is what catches it - so assert on the surviving
*names*, not just the count.

---

### Test 2.9: A Stale Index Hits The Wrong Track, Quietly

Back at the baseline layout from 2.8: `Test-1` … `Test-4`, `FX 1` at 5,
`Master` at 6.

**Prompt 1:** "List all tracks" - confirm `FX 1` is at index 5

**Human action:** In Bitwig, add one instrument track. It lands at index 5
and pushes `FX 1` to 6

**Prompt 2:** "Mute track 5" - deliberately the index from *before* the edit

**Expected:**
- Success response, nothing unusual in it
- A follow-up "list all tracks" shows the **newly added track** muted, and
  `FX 1` untouched

**Verify in Bitwig:** the new instrument track is muted, not `FX 1`

**This test passes when the wrong track gets muted.** It documents the hazard
rather than a fix: a stale index does not error, it addresses a different
existing track, and no field in either response reveals it. The demonstration
in the 2026-08-11 session was accidental - a track was added mid-session
without anyone thinking about it, which is exactly how it will happen while an
agent is working.

**Rewrite this test when name addressing lands.** Phase 2 is adding
name-or-index addressing: names resolved per call, ambiguity failing loudly
with a request for the group or the index. At that point this test gains a
second half - repeat prompt 2 addressing the track *by name* and assert `FX 1`
is the one that gets muted - and the index half stays as it is, because the
index behaviour is not changing.

**Human action after the test:** unmute, then delete the added track to get
back to baseline

---

### Test 2.9b: Reorder - Indices Follow The Arrangement

Index behaviour is confirmed for **insert** (2.7) and **delete** (2.8), both
of which shift indices. Reorder has never been tested. **Most of this test is
an observation to record, not a pass/fail** - nothing below is known.

Back at the baseline layout: `Test-1` … `Test-4`, `FX 1` at 5, `Master` at 6.

**Prompt 1:** "List all tracks" - note the order

**Human action:** In Bitwig, drag `Test-3` above `Test-1`, so the visual order
becomes `Test-3`, `Test-1`, `Test-2`, `Test-4`

**Prompt 2:** "List all tracks again"

**Record, then decide:**
- Does the index order follow the new visual order, so `Test-3` is now index
  1? That is the expected answer and would mean indices are positional in the
  arrangement, exactly like insert and delete
- Or does `Test-3` keep index 3, meaning the bank has an order of its own that
  the arrangement does not drive?

**The failure that matters:** if indices follow the arrangement, then dragging
a track - a purely visual action with no dialog and no undo prompt - silently
repoints every cached index. That is Test 2.9's hazard triggered by *moving*
something rather than adding it, and it is far easier to do by accident.

**Prompt 3:** "Mute track 1"

**Verify in Bitwig:** whichever track is *now* at index 1 gets muted. Record
which track that was, and whether it matches what prompt 2 reported.

**Human action after the test:** drag `Test-3` back, unmute whatever got
muted, and confirm with "list all tracks" that the baseline order is restored

---

### Test 2.9c: Tracks Inside A Group

The track bank is created with `hasFlatTrackList=true`, so tracks nested in a
group are expected to appear in the flat list alongside everything else. Never
tested. This also exercises the `group` field that name addressing depends on
(see 2.13), which has never run against Bitwig.

**Human action:** Select `Test-1` and `Test-2` in Bitwig and group them
(right-click → Group Tracks, or Ctrl+G). Name the group `Synths`

**Prompt 1:** "List all tracks"

**Assert** - this is our code, so these are real expectations:
- `Test-1` and `Test-2` still appear as tracks in their own right
- Both report **`group: "Synths"`**
- The group track `Synths` itself appears, with **`isGroup: true`** and
  `group: "top level"`
- Every other track still reports `group: "top level"`

**Record** - this is Bitwig's behaviour and is unknown:
- Where the group track sits relative to its children, and what indices the
  children get
- What `type` the group track reports
- Whether the total count grew by exactly one (the group track) or by more

**Human action:** Collapse the `Synths` group in Bitwig

**Prompt 2:** "List all tracks again"

**The question this test exists for:** do the collapsed children disappear
from the list, and do the indices below them shift up? If so, **collapsing a
group - a purely cosmetic click - silently repoints every index below it**,
which is worse than the reorder case because nothing about it looks like an
edit at all. Record the answer either way.

**Human action:** Expand the group again, then run prompt 1 once more and
confirm the list matches what it reported the first time

---

### Test 2.9d: Duplicate Names In Different Groups

Depends on 2.9c's group existing. This is the case name addressing was
designed for, end to end.

**Human action:** With the `Synths` group in place, rename the track inside it
to `Bass`, and rename `Test-4` (outside the group) to `Bass` as well

**Prompt 1:** "Mute the track called Bass"

**Expected:**
- An error, `ambiguous_track_name`, listing both candidates - one with
  `group: "Synths"`, one with `group: "top level"`
- **Neither track is muted.** Check both

**Prompt 2:** "Mute the Bass in the Synths group"

**Expected:**
- Only the grouped track is muted

**Verify in Bitwig:** the `Bass` inside `Synths` is muted, the top-level
`Bass` is not

**Prompt 3:** "Delete the track called Bass"

**Expected:**
- The same `ambiguous_track_name` error
- **Both tracks still exist.** Check in Bitwig before continuing

Delete resolves every name against one snapshot *before* removing anything, so
an ambiguous name in a batch aborts the whole call rather than taking the
tracks it did understand. A half-applied delete cannot be undone from here.

**Human action after prompt 3:** confirm with "list all tracks" that nothing
was deleted

**Human action after the test:** rename both tracks back, ungroup `Synths`,
unmute everything, and confirm the baseline with "list all tracks"

---

## Phase 2b: Device Parameters

Needs the extension rebuilt and the controller reloaded - these tools do not
exist in an older build. Track 1 must have a melodic instrument with remote
controls (Polymer, FM-4, Polysynth all do).

### Test 2.10: Read A Device's Parameters

**Prompt:** "List the parameters of the first device on track 1"

**Expected:**
- `pageName`, `pageCount` and `pageNames` present - most Bitwig instruments
  have several pages
- `params` has up to 8 entries, each with `name`, `value` (0-1) and
  `displayedValue` (e.g. `"4.10 kHz"`)
- `paramIndex` and `pageIndex` are **1-based**
- The response echoes `trackIndex`, `track`, `group`, `deviceIndex` and
  `device` - what it actually resolved, not just what was asked for

**Verify in Bitwig:** The parameter names match the device's currently visible
remote controls page, and **the device is still on the page it was on** -
reading must not move it

---

### Test 2.11: Read Another Page, Leave The Device Where It Was

**Human action:** Note which parameter page the device on track 1 is showing

**Prompt:** "Show me the parameters on the second page of the first device on
track 1"

**Expected:**
- Parameters from that page, with its `pageName`

**Verify in Bitwig:** The device is back on the page it started on. **Watch it
while the call runs** - it will visibly flip to the other page and back, which
is expected and is why reading restores the page.

Switching pages is visible to the user (measured 2026-08-11), so a read that
left the device somewhere else would quietly rearrange what someone is looking
at. `allPages` does the same round trip once per page - try
"show me every parameter page of the first device on track 1" and confirm it
also ends where it started.

---

### Test 2.12: Set A Parameter, Confirmed By Read-Back

**Prompt:** "Set the first device on track 1 so its first parameter is at 0.25"

**Expected:**
- `requested: 0.25`, `observed: 0.25`, **`confirmed: true`**
- `valueBefore` shows what it was
- `displayedValue` reflects the new value

**Verify in Bitwig:** That control has visibly moved to roughly a quarter of
its range

**`confirmed` is the assertion, not `observed` alone.** A written value takes
about 20ms to become readable, so the tool polls before answering. If
`confirmed` is `false` the write was never observed and must not be treated as
applied - that is a failure even though nothing errored.

---

### Test 2.13: A Duplicate Track Name Is Refused, Not Guessed

**Human action:** Rename `Test-2` to `Test-1`, so two tracks share a name

**Prompt:** "List the parameters of the first device on the track called
Test-1"

**Expected:**
- An error, `ambiguous_track_name`, listing **both** candidates with their
  `trackIndex` and `group`
- **No parameters returned for either track**

**Prompt 2:** "Then use the one at index 1"

**Expected:** Parameters come back for track 1

**Human action after the test:** Rename the track back to `Test-2`

Bitwig allows duplicate track names, so a name is not an identifier. Picking
one silently is the failure this test exists to prevent - and with a write
tool, picking wrong means changing the wrong device's sound.

---

### Test 2.14: A Stale Index Is Caught When The Name Is Given Too

**Prompt:** "List the parameters of device 1 on track 5, which is called FX 1"

**Expected:**
- Works, since track 5 really is `FX 1` - or a clean `device_not_found` if the
  FX track has no devices, which is also a pass

**Human action:** Add an instrument track, so `FX 1` moves from index 5 to 6

**Prompt 2:** Repeat the exact same prompt

**Expected:**
- An error, `track_name_index_mismatch`, reporting the expected name `FX 1`
  and the actual name at index 5

**Human action after the test:** Delete the added track

This is Test 2.9's hazard with the guard fitted. Index alone still silently
addresses whatever moved into position - that has not changed and cannot.
Passing the name *with* the index is what turns it into an error, and it is
the reason both are accepted on every one of these tools.

---

### Test 2.15: Devices Past The Configured Limit Say So

**Human action:** Put 5 devices on track 1 (`paramDevices` defaults to 4)

**Prompt:** "List the parameters of the 5th device on track 1"

**Expected:**
- An error naming **`bitwig.paramDevices`** and saying to raise it and reload
- **Not** an empty parameter list

**Human action after the test:** Remove the extra devices

Only the first `paramDevices` devices of each track get a remote controls
page, because every page is 8 API objects created at load. The distinction
that matters: "this device has no parameters" and "we did not create a page
for this device" are different facts, and the second must never be reported as
the first.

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
- `createdClips` contains `{trackIndex: 2, slotIndex: 1, lengthInBeats: 8, name: "Test Clip"}`
- A follow-up "list all clips on track 2" reports the clip with
  `"name": "Test Clip"` - the name is actually applied, not just echoed back

**Verify in Bitwig:** Clip named "Test Clip" appears in track 2, slot 1

This is the working counterpart to the naming failure in Test 2.3. Both tools
use the same create-then-name-in-a-second-call pattern; it succeeds here
because the clip's position is chosen by the handler *before* creating, so
the name step knows what to target. Keep both tests - the contrast is what
localises the track bug.

---

### Test 3.3: Create Clip (Occupied Slot - Should Fail)

**Prompt:** "Create a clip on track 2, slot 1"

**Expected:**
- Error: slot has content
- Suggests using overwrite=true

---

### Test 3.3b: Occupied Slot Leaves The Existing Clip Intact

**Prompt:** "List all clips on track 2"

**Expected:**
- Track 2 still reports its clip at slot 1, still named `"Test Clip"`

The refusal in Test 3.3 must not damage what it refused to replace. Run this
immediately after 3.3 - a guard that fails *after* clearing the slot would
still look correct in 3.3's output alone.

---

### Test 3.4: Create Clip (Overwrite)

**Prompt:** "Create a 16-beat clip on track 2, slot 1 with overwrite"

**Expected:**
- Success
- `createdClips` reports `lengthInBeats: 16`
- "Get statistics for track 2, slot 1" reports `lengthBeats: 16`

**Verify in Bitwig:** Clip in track 2, slot 1 is now 16 beats

Note that overwrite **replaces** rather than edits: the new clip is unnamed,
and `"Test Clip"` is gone. Assert on the stats read-back, not the create
response - after the volume bug in Test 2.5, a value echoed in a success
response is not evidence the value was applied.

---

### Test 3.4b: Bars Are Not Beats

**Prompt:** "Create a 16 bar clip on track 3, slot 1"

**Expected (project in 4/4):**
- "Get statistics for track 3, slot 1" reports `lengthBeats: 64`

**Expected (project in 3/4):** `lengthBeats: 48`

No tool in this API accepts bars. `batch_create_clips` takes `lengthInBeats`
only, and `get_clip_stats` reports `lengthBeats` only, so a bar-denominated
request has to be converted by the caller using the time signature from
`get_project_info` - and the round trip never mentions bars either, so a bad
conversion cannot be caught by reading the result back.

This test exists to check that conversion happens at all. **Run it once in
4/4 and once after changing the project to 3/4**, without re-stating the
meter in the prompt. Getting 64 both times means the time signature was
assumed rather than read, which is the failure this is looking for.

---

### Test 3.5: List Clips

**Prompt:** "List all clips on track 1 and track 2"

**Expected:**
- Track 1: 1 clip at slot 1
- Track 2: 1 clip at slot 1
- Slot indices are 1-based
- Empty slots are **not** listed - a track with no clips returns an empty
  `clips` array, which is not the same as an error
- No length field. Clip length is only available from `get_clip_stats`, one
  clip per call

---

### Test 3.6: Set Clip Length

**Human action:** Select the clip on track 1, slot 1

**Prompt:** "Set the selected clip length to 8 beats"

**Expected:**
- Success response
- "Get statistics for track 1, slot 1" reports `lengthBeats: 8`

**Verify in Bitwig:** Clip is now 8 beats long

**Known gap (2026-08-11):** `set_clip_length` returns a bare
`{"success": true}` - no track, no slot, no resulting length. Operating on
the cursor, it does not report *which* clip it changed, so the read-back is
the only way to know it hit the intended one.

Worse, there is no direct way to ask what is selected: `get_clip_stats` has
no `trackIndex` / `slotIndex` in its output either. Identifying the cursor
clip currently means inferring it from its length, which only works when the
candidate clips happen to differ. Both should report the coordinates they
acted on.

---

### Test 3.7: Delete Clip

**Prompt:** "Delete the clip on track 2, slot 1"

**Expected:**
- Success response
- "List all clips on track 1 and track 2" reports track 2 with an empty
  `clips` array, and track 1's clip still present

**Verify in Bitwig:** Clip is gone from track 2, slot 1

Assert that track 1 is untouched, not just that track 2 is empty - a delete
that takes the wrong clip with it passes a track-2-only check.

---

### Test 3.6b: Naming A New Clip Cannot Rename A Different One

**Human action:** Select a clip on track 1, slot 1 and give it a name you will
recognise, e.g. `DO NOT RENAME`

**Prompt:** "Create a 4 beat clip on track 2, slot 1 called 'Verse A'"

**Expected:**
- `createdClips` reports `name: "Verse A"`, `requestedName: "Verse A"` and
  **`nameConfirmed: true`**
- The reported `name` comes from the DAW, not from the request

**Verify in Bitwig:** the new clip on track 2 is called `Verse A`, **and the
clip on track 1 slot 1 is still called `DO NOT RENAME`**

That second check is the test. `clip.setName` renames whatever the cursor is
on - there is no way to name a slot directly - so creating and naming means
selecting first and hoping the cursor arrived. Until 2026-08-11 that was a
fixed 400ms sleep with no check: if the cursor had not moved, the name landed
on the previously selected clip and the response still claimed the new clip
had it.

Now the selection is polled until it reports the target, and the coordinates
are passed to the rename so the extension refuses if the cursor still
disagrees. A failure looks like an error saying the clip was created but not
named - never a silently renamed bystander.

---

### Test 3.7: Writes Say Which Clip They Touched

**Human action:** Select a clip on track 1, slot 1 in Bitwig

**Prompt:** "Set the selected clip's length to 8 beats, then get its stats"

**Expected:**
- `set_clip_length` returns **`trackIndex: 1`, `slotIndex: 1`** and
  `lengthInBeats: 8` - not a bare `{"success": true}`
- `get_clip_stats` also reports `trackIndex: 1`, `slotIndex: 1`, alongside
  `lengthBeats: 8`

**Verify in Bitwig:** that clip, and no other, is now 8 beats

Both tools work on the cursor clip, so the caller never said which clip it
meant. Until 2026-08-11 neither response said either - the only way to work
out which clip had been changed was to compare lengths, which stops working
the moment two clips are the same length. A write that will not tell you what
it touched cannot be checked against intent.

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

Note on `suggestedKey`: it is derived from the pitch-class collection, so it
cannot distinguish modes that share the same notes. A C# Phrygian melody
reports `suggestedKey: "Gb minor"` while correctly listing `"Db phrygian"`
first in `suggestedScales`. That is not a bug - a histogram has no way to
hear a tonal centre - but do not write a test that asserts a mode from
`suggestedKey`.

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

### Test 4.11: Off-Beat Positions Survive The Round Trip

**Human action:** Select clip on track 1, slot 1

**Prompt:** "Add these notes to the selected clip: C3 at beat 0, D3 at beat
1.5, E3 at beat 2.25, F3 at beat 3.75. Velocity 100, duration 0.25. Then read
the clip back and tell me exactly where each note is."

**Expected:**
- 4 notes written, `completed: 4`
- The read-back reports beats **0, 1.5, 2.25 and 3.75** - the fractions intact
- `get_clip_stats` `beatGrid` has entries at indices 0, 6, 9 and 15 (index =
  beat x 4 at 1/16 resolution)
- `get_clip_stats` `analysis.chords` has **4 entries**, at beats **0, 1.5,
  2.25 and 3.75** - the same fractions, not floored to 0, 1, 2, 3. Each entry
  holds exactly one note

**Verify in Bitwig:** Notes sit off the beat, not snapped to beats 0-3

**Regression history (2026-08-11):** `analysis.chords` used to report these
truncated - 1.5 as 1, 3.75 as 3 - because it bucketed notes into fixed 1-beat
windows and reported the window start as `beat`. The notes were always
written correctly; only that field lied. Fixed in
`mcp-server/src/music-analysis.ts`, which now groups by real onset within an
explicit tolerance. The `analysis.chords` assertion above is what catches a
regression.

Nothing in the suite caught this before, because every existing note test
places notes on whole beats. **Any new note test should use at least one
off-beat position.**

---

### Test 4.11b: A Melodic Run Is Not Reported As A Chord

**Human action:** Select clip on track 1, slot 1, and clear it first

**Prompt:** "Add these notes to the selected clip: C4 at beat 0, E4 at beat
0.25, G4 at beat 0.5, B4 at beat 0.75. Then add C4, E4 and G4 all together at
beat 2. Velocity 100, duration 0.25. Read the clip back and tell me what
`analysis.chords` says."

**Expected:**
- 7 notes written
- `analysis.chords` has **5 entries**, not 2
- The first four are single notes at beats 0, 0.25, 0.5 and 0.75, each with
  `chord: null` - four 1/16 notes in a row are a run, not harmony
- The fifth is at beat 2, `midiNotes: [60, 64, 67]`, `chord: "CM"` - notes
  that really do start together still group into one chord

**Verify in Bitwig:** Four separate 1/16 notes climbing at the start of bar 1,
one three-note stack at beat 2

The same 1-beat bucketing that truncated positions in Test 4.11 also merged
everything inside a beat into one entry. The scale run above came back as a
single `Cmaj7` at beat 0 - harmony that was never played, plus a note count
that no longer matched the clip. **A failure here looks like fewer entries
than expected, not an error.**

---

### Test 4.12: Longer Musical Content

**Human action:** Select clip on track 1, slot 1

**Prompt:** "Create a 16 bar dreamy melody in C# phrygian on track 1, slot 1,
overwrite the existing clip"

**Expected:**
- Clip is 64 beats (4/4 - see Test 3.4b)
- `pitchClasses` is a subset of `[1, 2, 4, 6, 8, 9, 11]` - C#, D, E, F#, G#,
  A, B. **Any pitch class outside that set is a failure**: it means notes
  were written outside the requested scale
- `suggestedScales` includes `"Db phrygian"` (the enharmonic spelling of C#),
  and it should be **first** - the list is ranked by fit, then by how much
  weight sits on the scale's root
- `suggestedKey` is `"Db phrygian"` and `rootNote` is `"Db"`. **Not `"A
  major"`**: those two share all seven notes, and only the tonic separates
  them
- `noteCount` is greater than 0 and `density` is well under 1

**Verify in Bitwig:** Notes are in the clip and audibly in key. Note that a
melodic track on an `init` preset will sound plain regardless of the notes -
judge the pitches, not the patch

A composite test: it exercises bar-to-beat conversion, bulk note writing, and
scale-correct generation in one prompt, which is closer to real use than the
single-operation tests above. The pitch-class assertion is the objective part
and is the one to score; "dreamy" is not verifiable and should not be treated
as pass/fail.

---

### Test 4.13: Inverted Chords Get Their Real Name

**Human action:** Select clip on track 1, slot 1, and clear it first

**Prompt:** "Write three chords into the selected clip, one per bar, all with
duration 1: C4+E4+G4 at beat 0, E4+G4+C5 at beat 4, G4+C5+E5 at beat 8. Then
read the clip back and tell me what chord each one is."

**Expected:**
- `analysis.chords` has 3 entries, at beats 0, 4 and 8
- Names are `"CM"`, `"CM/E"` and `"CM/G"` - all three `type: "major"`
- **A failure looks like `"Em#5"` with type `"minor augmented"` on the middle
  one.** Same three notes, so it is a naming problem, not a write problem

**Verify in Bitwig:** Three three-note stacks, one per bar, each a C major
triad in a different inversion

Tonal returns every valid name for a set of notes and puts root-position
readings first, which for a first-inversion major triad means an oddity ranks
ahead of the obvious answer. The server now prefers a common chord type from
the candidate list. Root position and second inversion were always right -
this test exists for the middle one.

---

### Test 4.14: No Key Is Reported When There Is No Key

**Human action:** Select clip on track 1, slot 1, and clear it first

**Prompt:** "Write a chromatic run into the selected clip: every semitone from
C4 up to B4, one per 1/16 note starting at beat 0. Then read the clip back and
tell me the key."

**Expected:**
- 12 notes, `pitchClasses` `[0,1,2,3,4,5,6,7,8,9,10,11]`
- `suggestedKey` is **`null`** and `rootNote` is **`null`**
- `suggestedScales` may still list scales - none of them fits well, and the
  null key is what says so

**Verify in Bitwig:** Twelve chromatic 1/16 notes climbing from C4

A chromatic run has no key, and the honest answer is to say nothing. The old
code returned `rootNote: "C"` here - not from analysis but from a fallback
that took the numerically lowest pitch class whenever no scale matched. It sat
directly under `suggestedKey: null`, so the response denied and asserted a key
in consecutive fields.

The same fallback fired on any ordinary melody containing one chromatic
passing note, which is the common case and much easier to miss than this one.
Worth checking that too: a C major melody with a single F# should still come
back as `suggestedKey: "C major"` - one outlier does not lose the key.

---

### Test 4.15: A Misspelled Note Property Is Refused

**Human action:** Select a clip with notes in it

**Prompt:** "Set the velocty of the note at beat 0 to 0.5" - note the
deliberate typo

**Expected:**
- An error, `unknown_note_property`, naming `velocty` and listing the
  properties that *are* settable
- **`completed: 0`** - and the note's real velocity unchanged, confirmed by
  reading the clip back

**Prompt 2:** "Set the velocity and the wobble of that note" - one valid
property, one invented

**Expected:**
- The same error, naming `wobble`
- **The velocity was not applied either.** Everything is validated before
  anything is written, so a rejected batch has not half-applied

**Verify in Bitwig:** the note is untouched after both prompts

Until 2026-08-11 an unrecognised property was skipped in silence and the note
still counted as `completed`. The failure shape is a request that reports
success while doing nothing - which is the same shape as the track-name bug,
in a different handler.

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

### Test 6.4: Create With No Slot Selected

**Human action:** Deselect any clip slot (click empty area)

**Prompt:** "Create a new 4-beat clip on the cursor position"

**Expected:**
- `success: false`, `completed: 0`, `failed: 1`
- Error message names the problem *and* both remedies, e.g. "No clip slot
  selected. Select a slot in Bitwig or provide trackIndex/slotIndex
  (1-based)."
- No clip is created anywhere

**Verify in Bitwig:** No new clip appeared on any track

The point is that it refuses rather than guessing a target. This is the
behaviour the Phase 2 write tools fail to match - they report success while
skipping work. Treat this test as the reference for what a failed write
should look like.

---

## Cleanup

**Human action:**
1. Delete any clips created during testing
2. Delete any tracks created during testing
3. Reset `Test-1` … `Test-4` to defaults: volume `0.5407…`, pan centred,
   `mute` / `solo` / `arm` all off. **Do this by hand in Bitwig** - volume and
   pan cannot currently be reset through the tools (Tests 2.4 and 2.5)
4. Save the test project
5. Close Bitwig if done testing

Step 3 matters more than it looks. A project left with a moved fader, an
off-centre pan or an armed track is no longer a clean baseline, and the next
run's Test 2.2 will disagree with its expected values for reasons that have
nothing to do with the code.

---

## Test Results Summary

Record the **takeover mode** used - Phase 2's volume result is meaningless
without it (see Prerequisites).

| Phase | Tests | Passed | Failed | Notes |
|-------|-------|--------|--------|-------|
| 1. Connection | 1 | | | |
| 2. Project & Tracks | 8 | | | |
| 3. Clips | 9 | | | |
| 4. Notes | 12 | | | |
| 5. Euclidean | 2 | | | |
| 6. Errors | 4 | | | |
| **Total** | **36** | | | |

### Known failures as of 2026-08-11

These fail on current `main` and are expected to. They are recorded here so a
run that reports them is not mistaken for a regression, and so a run that
*passes* them is recognised as a real fix.

| Test | What fails | Cause |
|------|-----------|-------|
| 2.3 | Track names dropped; `createdIndices` empty | `track.create` returns no index, so the rename and index push are both skipped |
| 2.4 | `arm` cannot be set (nor `pan`) | Not exposed in the TS tool definition; the extension supports both |
| 2.5 | Volume write discarded, reports success | `Parameter.set()` honours `Pickup` takeover; needs `setImmediately()` |
| 4.11 | Off-beat positions truncated in `analysis.chords` | Floors the beat position instead of reporting it |

All four report success while doing nothing or only part of the work, which
is why every test above asserts on a **read-back** rather than on the write
response. A green write response proves nothing on this codebase.

Two smaller reporting gaps are documented inline rather than as failures,
since they produce no wrong data: `set_clip_length` does not report which
clip it changed (Test 3.6), and `get_clip_stats` does not report its own
clip's coordinates (Test 3.6).
