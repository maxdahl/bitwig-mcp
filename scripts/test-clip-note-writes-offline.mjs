#!/usr/bin/env node
/**
 * Offline checks for two house rules:
 *
 *   1. A write reports the coordinates it acted on. Cursor-relative tools do
 *      not know their own target otherwise, so a caller cannot tell whether it
 *      hit the clip it meant.
 *   2. Work that was skipped is not counted as completed.
 *
 * Fake bridge, no Bitwig, no network.
 */
import { handleSetClipLength } from '/home/max/workspace/programming/bitwig/bitwig-mcp/mcp-server/dist/handlers/clips.js';
import { handleGetClipStats } from '/home/max/workspace/programming/bitwig/bitwig-mcp/mcp-server/dist/handlers/analysis.js';
import { handleBatchSetNoteProperties } from '/home/max/workspace/programming/bitwig/bitwig-mcp/mcp-server/dist/handlers/notes.js';
import { handleBatchCreateClips } from '/home/max/workspace/programming/bitwig/bitwig-mcp/mcp-server/dist/handlers/clips.js';

const CONFIG = { mcp: { selectionDelayMs: 0 }, gridResolution: 16 };
const NAMING_CONFIG = { mcp: { selectionDelayMs: 200 }, gridResolution: 16 };

/**
 * Bridge that models the thing this branch is about: clip.setName renames
 * whatever the CURSOR is on, and the cursor takes time to follow a select.
 */
function makeNamingBridge({ cursorLagMs = 0, cursorMoves = true } = {}) {
  const state = {
    cursor: { trackIndex: 9, slotIndex: 9 },   // somewhere else to start
    names: new Map(),                          // "t:s" -> name
    sent: []
  };
  let pendingSelect = null;
  const applyPending = () => {
    if (pendingSelect && Date.now() >= pendingSelect.at) {
      state.cursor = pendingSelect.target;
      pendingSelect = null;
    }
  };
  const key = c => `${c.trackIndex}:${c.slotIndex}`;
  return {
    state,
    async send(method, p) {
      applyPending();
      state.sent.push({ method, p });
      switch (method) {
        case 'clip.getSelection':
          return { ...state.cursor, hasContent: true, trackName: 'T',
                   clipName: state.names.get(key(state.cursor)) ?? '' };
        case 'clip.select':
          if (cursorMoves) {
            pendingSelect = { target: { trackIndex: p.trackIndex, slotIndex: p.slotIndex },
                              at: Date.now() + cursorLagMs };
          }
          return { success: true };
        case 'clip.setName':
          // The extension refuses when the cursor is not on the stated target
          if (p.trackIndex !== undefined
              && (p.trackIndex !== state.cursor.trackIndex || p.slotIndex !== state.cursor.slotIndex)) {
            throw new Error('Refusing to rename: the cursor is elsewhere');
          }
          state.names.set(key(state.cursor), p.name);
          return { success: true };
        case 'clip.create': case 'clip.delete':
          return { success: true };
        case 'clip.hasContent':
          return { hasContent: false };
        default:
          throw new Error(`naming bridge: unexpected ${method}`);
      }
    }
  };
}

function makeBridge({ selection = { trackIndex: 1, slotIndex: 2 }, notes = [] } = {}) {
  const state = { sent: [], length: null };
  return {
    state,
    async send(method, p) {
      state.sent.push({ method, p });
      switch (method) {
        case 'clip.getSelection':
          return { ...selection, hasContent: true, trackName: 'T', clipName: 'C' };
        case 'clip.select':
          return { success: true };
        case 'clip.setLength':
          state.length = p.lengthInBeats;
          return { success: true };
        case 'clip.getNotes':
          return { notes, clipLength: 4 };
        case 'clip.setNoteVelocity': case 'clip.setNoteDuration':
        case 'clip.setNoteGain': case 'clip.setNotePan':
        case 'clip.setNoteMuted': case 'clip.setNoteChance':
          return { success: true };
        default:
          throw new Error(`fake bridge: unexpected ${method}`);
      }
    }
  };
}

const run = async (handler, args, bridgeOpts) => {
  const bridge = makeBridge(bridgeOpts);
  const result = await handler({ client: bridge, config: CONFIG, args });
  const text = result.content[0].text;
  const body = text.startsWith('Error: ') ? text.slice(7) : text;
  let data;
  try { data = JSON.parse(body); } catch { data = { message: body }; }
  return { bridge, isError: result.isError === true, data };
};

let pass = 0, fail = 0;
const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  -- ${detail}` : ''}`);
  ok ? pass++ : fail++;
};

// --- rule 1: writes report what they touched -----------------------------
{
  const { data } = await run(handleSetClipLength, { lengthInBeats: 8 });
  check('set_clip_length reports the cursor clip it changed',
    data.trackIndex === 2 && data.slotIndex === 3,
    `trackIndex=${data.trackIndex} slotIndex=${data.slotIndex}`);
  check('  ...and the length it set', data.lengthInBeats === 8);
}
{
  const { data } = await run(handleSetClipLength, { trackIndex: 1, slotIndex: 1, lengthInBeats: 16 });
  check('an explicit target is echoed back as given',
    data.trackIndex === 1 && data.slotIndex === 1,
    `trackIndex=${data.trackIndex} slotIndex=${data.slotIndex}`);
}
{
  const { data } = await run(handleGetClipStats, {}, {
    notes: [{ x: 0, y: 60, velocity: 0.8, duration: 0.25 }]
  });
  check('get_clip_stats says which clip it describes',
    data.trackIndex === 2 && data.slotIndex === 3,
    `trackIndex=${data.trackIndex} slotIndex=${data.slotIndex}`);
}
{
  const { data } = await run(handleGetClipStats, {}, { notes: [] });
  check('  ...on an empty clip too', data.trackIndex === 2 && data.slotIndex === 3);
}

// --- rule 2: skipped work is not completed -------------------------------
{
  const { isError, data, bridge } = await run(handleBatchSetNoteProperties, {
    notes: [{ x: 0, y: 60, velocty: 0.5 }]      // typo
  });
  check('an unknown property is refused, not skipped',
    isError && data.error === 'unknown_note_property', JSON.stringify(data.unknown));
  check('  ...and nothing was written',
    !bridge.state.sent.some(s => s.method.startsWith('clip.setNote')));
  check('  ...and the settable names are listed', data.settable?.includes('velocity'));
}
{
  const { isError, data, bridge } = await run(handleBatchSetNoteProperties, {
    notes: [{ x: 0, y: 60, velocity: 0.5 }, { x: 1, y: 62, wobble: 3 }]
  });
  check('one bad property rejects the whole batch before writing',
    isError && data.unknown[0].index === 1, JSON.stringify(data.unknown));
  check('  ...so the good note was NOT half-applied',
    !bridge.state.sent.some(s => s.method === 'clip.setNoteVelocity'));
}
{
  const { data, bridge } = await run(handleBatchSetNoteProperties, {
    notes: [{ x: 0, y: 60, velocity: 0.5, muted: true }]
  });
  check('valid properties are all sent',
    bridge.state.sent.filter(s => s.method.startsWith('clip.setNote')).length === 2,
    bridge.state.sent.map(s => s.method).join(', '));
  check('  ...and counted once, per note', data.completed === 1);
}
{
  const { data } = await run(handleBatchSetNoteProperties, {
    notes: [{ x: 0, y: 60 }]                    // no properties at all
  });
  check('a note with nothing to set is not counted as completed',
    data.completed === 0 && data.failed === 1,
    `completed=${data.completed} failed=${data.failed}`);
}

// --- naming a created clip cannot hit a bystander ------------------------
const runNaming = async (args, opts) => {
  const bridge = makeNamingBridge(opts);
  const result = await handleBatchCreateClips({ client: bridge, config: NAMING_CONFIG, args });
  const text = result.content[0].text;
  const body = text.startsWith('Error: ') ? text.slice(7) : text;
  let data;
  try { data = JSON.parse(body); } catch { data = { message: body }; }
  return { bridge, data };
};
{
  const { data, bridge } = await runNaming({
    clips: [{ trackIndex: 1, slotIndex: 1, lengthInBeats: 4, name: 'Test Clip' }]
  }, { cursorLagMs: 50 });
  check('a name applied after the cursor catches up is confirmed',
    data.createdClips?.[0]?.nameConfirmed === true, JSON.stringify(data.createdClips?.[0]));
  check('  ...and the name landed on the target clip, not the old cursor',
    bridge.state.names.get('0:0') === 'Test Clip' && !bridge.state.names.has('9:9'),
    JSON.stringify([...bridge.state.names]));
  check('  ...and the reported name comes from the DAW',
    data.createdClips[0].name === 'Test Clip' && data.createdClips[0].requestedName === 'Test Clip');
}
{
  // Cursor never arrives: the old behaviour renamed whatever was selected
  const { data, bridge } = await runNaming({
    clips: [{ trackIndex: 1, slotIndex: 1, lengthInBeats: 4, name: 'Test Clip' }]
  }, { cursorMoves: false });
  check('a cursor that never arrives does NOT rename the wrong clip',
    !bridge.state.names.has('9:9'), JSON.stringify([...bridge.state.names]));
  check('  ...and it is reported as a failure, not a success',
    data.failed === 1 && data.success === false,
    `completed=${data.completed} failed=${data.failed}`);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
