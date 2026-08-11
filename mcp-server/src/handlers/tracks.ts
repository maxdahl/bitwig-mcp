/**
 * Track handlers: list_tracks, batch_create_tracks, batch_delete_tracks, batch_set_track_properties
 */

import { HandlerContext, ToolResult, successResult, errorResult } from './types.js';
import { toInternal, toUser } from '../helpers/index.js';

/** Handle list_tracks */
export async function handleListTracks(ctx: HandlerContext): Promise<ToolResult> {
  const { client } = ctx;

  try {
    const result = await client.send('track.list', {}) as {
      tracks?: Array<{ index: number; [key: string]: unknown }>
    } | Array<{ index: number; [key: string]: unknown }>;

    const tracks = Array.isArray(result) ? result : (result.tracks ?? []);

    // Convert indices to 1-based for user
    const userTracks = tracks.map(track => ({
      ...track,
      index: toUser(track.index)
    }));

    return successResult(userTracks);
  } catch (error) {
    return errorResult(error instanceof Error ? error.message : String(error));
  }
}

/** Poll interval while waiting for the track bank to catch up */
const SETTLE_POLL_MS = 5;

/** Give up waiting after this long. Measured settle is ~20ms. */
const SETTLE_TIMEOUT_MS = 500;

interface ListedTrack {
  index: number;
  name: string;
  type: string;
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function listTracks(client: HandlerContext['client']): Promise<ListedTrack[]> {
  const result = await client.send('track.list', {}) as { tracks?: ListedTrack[] } | ListedTrack[];
  return Array.isArray(result) ? result : (result.tracks ?? []);
}

/**
 * Where a newly created track landed, by comparing the bank before and after.
 *
 * `Application.createInstrumentTrack(int)` returns void - Bitwig hands back no
 * reference to what it just made - so the index has to be discovered. Diffing
 * finds it wherever it went, which matters because "end" does not mean last:
 * a new instrument track lands before the effect and master tracks.
 *
 * Returns null when the lists do not differ by exactly one inserted track,
 * rather than guessing an index that would then be used to rename something.
 */
function findInsertedIndex(before: ListedTrack[], after: ListedTrack[]): number | null {
  if (after.length !== before.length + 1) {
    return null;
  }
  for (let i = 0; i < before.length; i++) {
    if (before[i].name !== after[i].name || before[i].type !== after[i].type) {
      return i;
    }
  }
  return before.length;   // appended at the end
}

/** Wait for the bank to show one more track than it did, or give up */
async function waitForNewTrack(
  client: HandlerContext['client'],
  before: ListedTrack[]
): Promise<ListedTrack[] | null> {
  const start = Date.now();
  let after = await listTracks(client);
  while (after.length !== before.length + 1 && Date.now() - start < SETTLE_TIMEOUT_MS) {
    await sleep(SETTLE_POLL_MS);
    after = await listTracks(client);
  }
  return after.length === before.length + 1 ? after : null;
}

/**
 * Handle batch_create_tracks.
 *
 * Creating a track and naming it are two calls, and the second needs the index
 * of the first. Bitwig does not report that index, so it is discovered by
 * diffing the track bank - after waiting for the bank to actually show the new
 * track, since a create is not observable immediately.
 *
 * Previously the index was read from the create response, where it never
 * existed: `createdIndices` came back empty and the rename was skipped, while
 * the call still reported complete success.
 */
export async function handleBatchCreateTracks(ctx: HandlerContext): Promise<ToolResult> {
  const { client, args } = ctx;

  const tracks = args.tracks as Array<{ type: string; name?: string; position?: number }>;
  if (!tracks || tracks.length === 0) {
    return errorResult('Missing required parameter: tracks (array of tracks to create)');
  }

  const errors: Array<{ index: number; error: string }> = [];
  const created: Array<{ trackIndex: number; name: string; requestedName?: string; nameConfirmed?: boolean }> = [];
  let completed = 0;
  let unconfirmed = 0;

  for (let i = 0; i < tracks.length; i++) {
    const request = tracks[i];
    try {
      const before = await listTracks(client);

      // Convert position from 1-based to 0-based (but -1 stays as -1 for "end")
      await client.send('track.create', {
        type: request.type,
        ...(request.position !== undefined && {
          position: request.position === -1 ? -1 : toInternal(request.position)
        })
      });

      const after = await waitForNewTrack(client, before);
      if (!after) {
        errors.push({
          index: i,
          error: `Track was not created, or the track bank did not report it within ${SETTLE_TIMEOUT_MS}ms`
        });
        continue;
      }

      const internalIndex = findInsertedIndex(before, after);
      if (internalIndex === null) {
        errors.push({
          index: i,
          error: 'Could not determine where the new track landed - the track list changed in more than one place'
        });
        continue;
      }

      const entry: typeof created[number] = {
        trackIndex: toUser(internalIndex),
        name: after[internalIndex].name
      };

      if (request.name) {
        await client.send('track.setName', { index: internalIndex, name: request.name });

        // Read the name back. A rename that did not take must not be reported
        // as a track created with the requested name.
        const start = Date.now();
        let seen = after[internalIndex].name;
        while (seen !== request.name && Date.now() - start < SETTLE_TIMEOUT_MS) {
          await sleep(SETTLE_POLL_MS);
          const now = await listTracks(client);
          seen = now[internalIndex]?.name ?? seen;
        }

        entry.requestedName = request.name;
        entry.name = seen;
        entry.nameConfirmed = seen === request.name;
        if (!entry.nameConfirmed) {
          unconfirmed++;
        }
      }

      created.push(entry);
      if (request.name === undefined || entry.nameConfirmed) {
        completed++;
      }
    } catch (e) {
      errors.push({ index: i, error: e instanceof Error ? e.message : String(e) });
    }
  }

  return successResult({
    // Only a run where every requested part applied is a success. A track
    // created but not renamed is neither a success nor a plain failure.
    success: errors.length === 0 && unconfirmed === 0,
    completed,
    failed: errors.length,
    unconfirmed,
    createdIndices: created.map(c => c.trackIndex),
    created,
    ...(errors.length > 0 && { errors })
  });
}

/** Handle batch_set_track_properties */
export async function handleBatchSetTrackProperties(ctx: HandlerContext): Promise<ToolResult> {
  const { client, args } = ctx;

  const tracks = args.tracks as Array<{
    index: number;
    name?: string;
    volume?: number;
    pan?: number;
    mute?: boolean;
    solo?: boolean;
    arm?: boolean;
  }>;
  const errors: Array<{ index: number; error: string }> = [];
  let completed = 0;

  for (let i = 0; i < tracks.length; i++) {
    const track = tracks[i];
    // Convert 1-based user input to 0-based internal
    const internalIndex = toInternal(track.index);
    try {
      if (track.name !== undefined) {
        await client.send('track.setName', { index: internalIndex, name: track.name });
      }
      if (track.volume !== undefined) {
        await client.send('track.setVolume', { index: internalIndex, volume: track.volume });
      }
      // pan and arm were dispatched in the Java handler all along and simply
      // never sent from here, so list_tracks reported both while nothing could
      // change them. Pan is 0..1 with 0.5 centre - not the -1..1 that note pan
      // uses elsewhere in this tool surface.
      if (track.pan !== undefined) {
        await client.send('track.setPan', { index: internalIndex, pan: track.pan });
      }
      if (track.mute !== undefined) {
        await client.send('track.setMute', { index: internalIndex, mute: track.mute });
      }
      if (track.solo !== undefined) {
        await client.send('track.setSolo', { index: internalIndex, solo: track.solo });
      }
      if (track.arm !== undefined) {
        await client.send('track.setArm', { index: internalIndex, arm: track.arm });
      }
      completed++;
    } catch (e) {
      errors.push({ index: i, error: e instanceof Error ? e.message : String(e) });
    }
  }

  return successResult({
    success: errors.length === 0,
    completed,
    failed: errors.length,
    ...(errors.length > 0 && { errors })
  });
}

/** Handle batch_delete_tracks (delete in reverse order to preserve indices) */
export async function handleBatchDeleteTracks(ctx: HandlerContext): Promise<ToolResult> {
  const { client, args } = ctx;

  const trackIndices = args.trackIndices as number[];
  const errors: Array<{ index: number; error: string }> = [];
  let completed = 0;

  // Convert 1-based user input to 0-based internal, then sort in descending order
  const internalIndices = trackIndices.map(toInternal);
  const sortedIndices = [...internalIndices].sort((a, b) => b - a);

  for (let i = 0; i < sortedIndices.length; i++) {
    try {
      await client.send('track.delete', { index: sortedIndices[i] });
      completed++;
    } catch (e) {
      // Report error with 1-based index for user
      errors.push({ index: toUser(sortedIndices[i]), error: e instanceof Error ? e.message : String(e) });
    }
  }

  return successResult({
    success: errors.length === 0,
    completed,
    failed: errors.length,
    ...(errors.length > 0 && { errors })
  });
}
