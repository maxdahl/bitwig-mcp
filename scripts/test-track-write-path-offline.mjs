#!/usr/bin/env node
/**
 * Drives the track write-path handlers against an in-memory fake bridge.
 * Orchestration only - no Bitwig, no network.
 *
 * The interesting behaviour is that a created track's index is *discovered*
 * by diffing the track bank, because Bitwig's create methods return void. The
 * fake bridge models the two things that makes tricky: the bank not showing
 * the new track immediately, and new tracks landing before the effect and
 * master tracks rather than last.
 */
import {
  handleBatchCreateTracks, handleBatchSetTrackProperties, handleBatchDeleteTracks
} from '/home/max/workspace/programming/bitwig/bitwig-mcp/mcp-server/dist/handlers/tracks.js';

const SETTLE_MS = 20;

function makeBridge({ tracks, settleMs = SETTLE_MS, renameWorks = true, createWorks = true }) {
  const state = { tracks: structuredClone(tracks), sent: [] };
  let pending = null;

  const applyPending = () => {
    if (pending && Date.now() >= pending.at) {
      state.tracks.splice(pending.at_index, 0, pending.track);
      pending = null;
    }
  };

  // Bitwig puts a new instrument track after the last instrument track, before
  // the effect and master tracks - "end" is not last
  const endOfInstruments = () => {
    const i = state.tracks.findIndex(t => t.type === 'Effect' || t.type === 'Master');
    return i === -1 ? state.tracks.length : i;
  };

  return {
    state,
    async send(method, p) {
      applyPending();
      state.sent.push({ method, p });
      switch (method) {
        case 'track.list':
          return { tracks: state.tracks.map((t, i) => ({ ...t, trackIndex: i })) };
        case 'track.create': {
          if (!createWorks) return { success: true };   // reports success, does nothing
          const at = p.position === undefined || p.position === -1
            ? endOfInstruments() : p.position;
          pending = {
            at_index: at,
            track: { name: `Inst ${state.tracks.length + 1}`, type: 'Instrument' },
            at: Date.now() + settleMs
          };
          return { success: true };   // no index - this is the real behaviour
        }
        case 'track.setName':
          if (renameWorks) state.tracks[p.trackIndex].name = p.name;
          return { success: true };
        case 'track.setVolume': case 'track.setPan': case 'track.setMute':
        case 'track.setSolo': case 'track.setArm':
          return { success: true };
        case 'track.delete':
          state.tracks.splice(p.trackIndex, 1);
          return { success: true };
        default:
          throw new Error(`fake bridge: unexpected ${method}`);
      }
    }
  };
}

const BASE_TRACKS = [
  { name: 'Test-1', type: 'Instrument', group: 'top level' },
  { name: 'Test-2', type: 'Instrument', group: 'top level' },
  { name: 'FX 1', type: 'Effect', group: 'top level' },
  { name: 'Master', type: 'Master', group: 'top level' }
];

// Two tracks called Bass, one in a group - the case name addressing exists for
const DUPLICATE_TRACKS = [
  { name: 'Bass', type: 'Instrument', group: 'Synths' },
  { name: 'Lead', type: 'Instrument', group: 'Synths' },
  { name: 'Bass', type: 'Instrument', group: 'top level' },
  { name: 'Master', type: 'Master', group: 'top level' }
];

const run = async (handler, args, overrides = {}) => {
  const bridge = makeBridge({ tracks: BASE_TRACKS, ...overrides });
  const result = await handler({ client: bridge, config: {}, args });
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

// --- bug 1: create with a name -------------------------------------------
{
  const { data, bridge } = await run(handleBatchCreateTracks, {
    tracks: [{ type: 'instrument', name: 'Created-1' }]
  });
  check('createdIndices is populated', data.createdIndices?.length === 1,
    JSON.stringify(data.createdIndices));
  check('  ...with the index the track actually landed on (before FX 1)',
    data.createdIndices[0] === 3, `got ${data.createdIndices[0]}`);
  check('  ...and the name was applied', bridge.state.tracks[2].name === 'Created-1',
    bridge.state.tracks.map(t => t.name).join(', '));
  check('  ...and confirmed by read-back', data.created[0].nameConfirmed === true);
  check('  ...and success is true', data.success === true && data.completed === 1);
}
{
  const { data, bridge } = await run(handleBatchCreateTracks, {
    tracks: [{ type: 'instrument', name: 'Created-1' }, { type: 'instrument', name: 'Created-2' }]
  });
  check('two tracks get two distinct indices',
    JSON.stringify(data.createdIndices) === '[3,4]', JSON.stringify(data.createdIndices));
  check('  ...both named correctly',
    bridge.state.tracks[2].name === 'Created-1' && bridge.state.tracks[3].name === 'Created-2',
    bridge.state.tracks.map(t => t.name).join(', '));
}
{
  const { data } = await run(handleBatchCreateTracks, {
    tracks: [{ type: 'instrument' }]
  });
  check('a create with no name still reports its index',
    data.createdIndices?.[0] === 3 && data.completed === 1);
  check('  ...and no nameConfirmed field, since none was asked for',
    data.created[0].nameConfirmed === undefined);
}

// --- the failure shapes that used to be reported as success --------------
{
  const { data } = await run(handleBatchCreateTracks, {
    tracks: [{ type: 'instrument', name: 'Created-1' }]
  }, { renameWorks: false });
  check('a rename that does not take is NOT reported as success',
    data.success === false, `success=${data.success}`);
  check('  ...it is counted as unconfirmed, not completed',
    data.unconfirmed === 1 && data.completed === 0,
    `completed=${data.completed} unconfirmed=${data.unconfirmed}`);
  check('  ...and the real name is reported next to the requested one',
    data.created[0].requestedName === 'Created-1' && data.created[0].name !== 'Created-1',
    JSON.stringify(data.created[0]));
}
{
  const { data } = await run(handleBatchCreateTracks, {
    tracks: [{ type: 'instrument', name: 'Created-1' }]
  }, { createWorks: false });
  check('a create that silently does nothing is a failure, not a success',
    data.success === false && data.failed === 1, JSON.stringify({ s: data.success, f: data.failed }));
  check('  ...with no invented index', (data.createdIndices ?? []).length === 0);
}
{
  // Bank slower than the timeout - must not guess an index and rename blind
  const { data } = await run(handleBatchCreateTracks, {
    tracks: [{ type: 'instrument', name: 'Created-1' }]
  }, { settleMs: 100000 });
  check('a bank that never catches up fails loudly', data.failed === 1 && data.success === false);
}

// --- bug 2: arm and pan reach the bridge ---------------------------------
{
  const { bridge } = await run(handleBatchSetTrackProperties, {
    tracks: [{ trackIndex: 1, arm: true, pan: 0.25, volume: 0.5, mute: false, solo: true, name: 'X' }]
  });
  const methods = bridge.state.sent.map(s => s.method);
  check('arm is sent', methods.includes('track.setArm'));
  check('pan is sent', methods.includes('track.setPan'));
  check('  ...alongside the properties that already worked',
    ['track.setName', 'track.setVolume', 'track.setMute', 'track.setSolo']
      .every(m => methods.includes(m)), methods.join(', '));
  const arm = bridge.state.sent.find(s => s.method === 'track.setArm');
  check('  ...with the 1-based index converted to 0-based', arm.p.trackIndex === 0,
    `trackIndex=${arm.p.trackIndex}`);
}

// --- name addressing on the track tools ----------------------------------
{
  const { bridge } = await run(handleBatchSetTrackProperties, {
    tracks: [{ track: 'FX 1', mute: true }]
  });
  const mute = bridge.state.sent.find(s => s.method === 'track.setMute');
  check('a track can be addressed by name', mute?.p.trackIndex === 2, `trackIndex=${mute?.p.trackIndex}`);
}
{
  const { data } = await run(handleBatchSetTrackProperties, {
    tracks: [{ track: 'Bass', mute: true }]
  }, { tracks: DUPLICATE_TRACKS });
  check('a duplicate name is refused, not picked',
    data.failed === 1 && data.errors[0].error.error === 'ambiguous_track_name',
    JSON.stringify(data.errors?.[0]?.error?.matches));
}
{
  const { bridge, data } = await run(handleBatchSetTrackProperties, {
    tracks: [{ track: 'Bass', group: 'Synths', mute: true }]
  }, { tracks: DUPLICATE_TRACKS });
  const mute = bridge.state.sent.find(s => s.method === 'track.setMute');
  check('group disambiguates it', mute?.p.trackIndex === 0 && data.completed === 1,
    `trackIndex=${mute?.p.trackIndex}`);
  check('  ...and the response says which track it touched',
    data.applied[0].track === 'Bass' && data.applied[0].group === 'Synths',
    JSON.stringify(data.applied));
}
{
  const { data, bridge } = await run(handleBatchSetTrackProperties, {
    tracks: [{ trackIndex: 1, track: 'FX 1', mute: true }]
  });
  check('index and name that disagree is an error',
    data.failed === 1 && data.errors[0].error.error === 'track_name_index_mismatch');
  check('  ...and nothing was written', !bridge.state.sent.some(s => s.method === 'track.setMute'));
}

// --- delete by name: all-or-nothing --------------------------------------
{
  const { data, bridge } = await run(handleBatchDeleteTracks, {
    tracks: [{ track: 'Test-1' }, { track: 'FX 1' }]
  });
  check('delete by name removes the right tracks',
    bridge.state.tracks.map(t => t.name).join(',') === 'Test-2,Master',
    bridge.state.tracks.map(t => t.name).join(','));
  check('  ...and reports what it targeted', data.deleted?.length === 2,
    JSON.stringify(data.deleted));
}
{
  const { data, bridge } = await run(handleBatchDeleteTracks, {
    tracks: [{ track: 'Lead' }, { track: 'Bass' }]
  }, { tracks: DUPLICATE_TRACKS });
  check('an ambiguous name aborts the WHOLE delete',
    bridge.state.tracks.length === DUPLICATE_TRACKS.length,
    `${bridge.state.tracks.length} tracks left`);
  check('  ...deleting nothing, and saying so', data.error === 'ambiguous_track_name',
    JSON.stringify(data).slice(0, 80));
}
{
  const { data, bridge } = await run(handleBatchDeleteTracks, {
    tracks: [{ track: 'Test-1' }, { trackIndex: 1 }]
  });
  check('naming the same track twice aborts the delete',
    data.error === 'duplicate_track_in_request' && bridge.state.tracks.length === 4,
    `${bridge.state.tracks.length} tracks left`);
}
{
  const { bridge } = await run(handleBatchDeleteTracks, { trackIndices: [1, 2, 3] });
  check('deleting by index still works, descending, no wrong targets',
    bridge.state.tracks.map(t => t.name).join(',') === 'Master',
    bridge.state.tracks.map(t => t.name).join(','));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
