/**
 * Clip handlers: batch_list_clips, batch_create_clips, batch_delete_clips, set_clip_length
 */

import { HandlerContext, ToolResult, successResult, errorResult } from './types.js';
import { toInternal, toUser, resolveClipIndices, slotHasContent, findEmptySlots, selectClipIfNeeded } from '../helpers/index.js';
import { DAWClient } from '../daw-client.js';
import { Config } from '../config.js';

/**
 * Find empty slots with auto-scene-creation.
 * If not enough empty slots are found, creates the needed scenes and retries.
 */
async function findEmptySlotsWithAutoCreate(
  client: DAWClient,
  trackIndex: number,
  startSlot: number,
  count: number
): Promise<{
  emptySlots: number[];
  found: number;
  requested: number;
  sceneCount: number;
  scenesCreated: number;
}> {
  let emptyResult = await findEmptySlots(client, trackIndex, startSlot, count);
  let scenesCreated = 0;

  if (emptyResult.found < count) {
    // Calculate how many more scenes we need
    const scenesNeeded = count - emptyResult.found;

    try {
      const createResult = await client.send('clip.createScene', {
        count: scenesNeeded
      }) as { success: boolean; created: number; sceneCount: number };

      if (createResult.success) {
        scenesCreated = createResult.created;
        // Small delay to allow Bitwig's observer to update scene count
        await new Promise(resolve => setTimeout(resolve, 50));
        // Retry finding empty slots with the new scene count
        emptyResult = await findEmptySlots(client, trackIndex, startSlot, count);
      }
    } catch {
      // Scene creation failed - continue with what we have
    }
  }

  return {
    ...emptyResult,
    scenesCreated
  };
}

/** Handle batch_list_clips (multi-track, single track, or cursor track) */
export async function handleBatchListClips(ctx: HandlerContext): Promise<ToolResult> {
  const { client, args } = ctx;

  try {
    // Resolve trackIndices: explicit array > single trackIndex > cursor track
    let trackIndices: number[];
    if (args.trackIndices && (args.trackIndices as number[]).length > 0) {
      trackIndices = args.trackIndices as number[];
    } else if (args.trackIndex !== undefined) {
      trackIndices = [args.trackIndex as number];
    } else {
      // Get cursor track
      const selection = await client.send('clip.getSelection', {}) as { trackIndex: number };
      if (selection.trackIndex === -1) {
        return errorResult('No track selected. Select a track in Bitwig or provide trackIndex/trackIndices (1-based).');
      }
      // selection.trackIndex is 0-based internal, convert to 1-based for processing
      trackIndices = [toUser(selection.trackIndex)];
    }

    const results: Array<{ trackIndex: number; clips: unknown }> = [];
    const errors: Array<{ index: number; error: string }> = [];

    for (let i = 0; i < trackIndices.length; i++) {
      // Convert 1-based user input to 0-based internal
      const internalTrack = toInternal(trackIndices[i]);
      try {
        const clipsResult = await client.send('clip.list', { trackIndex: internalTrack }) as {
          clips: Array<{ slotIndex: number; [key: string]: unknown }>;
        };
        // Convert slotIndex to 1-based for user
        const convertedClips = clipsResult.clips.map(clip => ({
          ...clip,
          slotIndex: toUser(clip.slotIndex)
        }));
        // Return 1-based index to user
        results.push({
          trackIndex: trackIndices[i],  // Keep original 1-based from user
          clips: convertedClips
        });
      } catch (e) {
        errors.push({ index: i, error: e instanceof Error ? e.message : String(e) });
      }
    }

    return successResult({
      success: errors.length === 0,
      completed: results.length,
      failed: errors.length,
      tracks: results,
      ...(errors.length > 0 && { errors })
    });
  } catch (error) {
    return errorResult(error instanceof Error ? error.message : String(error));
  }
}

/** Poll interval while waiting for the clip cursor to follow a selection */
const SELECTION_POLL_MS = 10;

/**
 * Select a clip and name it, or report that it could not be done safely.
 *
 * `clip.setName` renames whatever the cursor is on - the API offers no way to
 * name a slot directly, since `ClipLauncherSlot.name()` is read-only. So the
 * cursor has to be moved first, and a rename issued before it arrives lands on
 * the previously selected clip.
 *
 * Waiting for the selection to *report* the target beats sleeping a fixed
 * 400ms: it is faster when the cursor is quick and, more importantly, it does
 * not quietly rename a bystander when the cursor is slow. The coordinates are
 * passed to setName as well, so the extension refuses the write if the cursor
 * still disagrees - the guard sits where the write happens, not only here.
 *
 * Returns the name the DAW reports afterwards, which is not always the one
 * that was asked for.
 */
async function selectAndNameClip(
  client: DAWClient,
  config: Config,
  trackIndex: number,
  slotIndex: number,
  name: string
): Promise<{ name: string; confirmed: boolean }> {
  await client.send('clip.select', { trackIndex, slotIndex });

  const deadline = Date.now() + config.mcp.selectionDelayMs;
  let selection = await client.send('clip.getSelection', {}) as {
    trackIndex: number; slotIndex: number; clipName: string;
  };
  while ((selection.trackIndex !== trackIndex || selection.slotIndex !== slotIndex)
    && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, SELECTION_POLL_MS));
    selection = await client.send('clip.getSelection', {}) as {
      trackIndex: number; slotIndex: number; clipName: string;
    };
  }

  if (selection.trackIndex !== trackIndex || selection.slotIndex !== slotIndex) {
    throw new Error(
      `Clip was created but not named: the selection did not reach track ${trackIndex + 1}, `
      + `slot ${slotIndex + 1} within ${config.mcp.selectionDelayMs}ms. `
      + `Renaming now would have renamed a different clip.`
    );
  }

  await client.send('clip.setName', { trackIndex, slotIndex, name });

  // Read the name back rather than echoing the request
  const after = await client.send('clip.getSelection', {}) as { clipName: string };
  return { name: after.clipName, confirmed: after.clipName === name };
}

/** Handle batch_create_clips with safe creation (Mode A / Mode B) */
export async function handleBatchCreateClips(ctx: HandlerContext): Promise<ToolResult> {
  const { client, config, args } = ctx;

  try {
    const clips = args.clips as Array<{ trackIndex?: number; slotIndex?: number; lengthInBeats?: number; name?: string }> | undefined;
    const overwrite = (args.overwrite as boolean) ?? false;
    const errors: Array<{ index: number; error: string }> = [];
    const createdClips: Array<{
      trackIndex: number; slotIndex: number; lengthInBeats: number;
      name?: string; requestedName?: string; nameConfirmed?: boolean;
    }> = [];
    let completed = 0;

    // Lazy cursor fetching - only query when needed for Mode A (auto-find empty slots)
    let cursorTrack: number | null = null;
    let cursorSlot: number | null = null;
    let sceneCount: number | null = null;

    async function ensureCursor(): Promise<{ trackIndex: number; slotIndex: number; sceneCount: number }> {
      if (cursorTrack === null) {
        const cursor = await resolveClipIndices(client, undefined, undefined);
        cursorTrack = cursor.trackIndex;  // 0-based internal
        cursorSlot = cursor.slotIndex;    // 0-based internal

        // Get scene count to validate cursor position
        const sceneCountResult = await client.send('clip.getSceneCount', {}) as { sceneCount: number };
        sceneCount = sceneCountResult.sceneCount;

        // Reset cursor to 0 if it points beyond existing scenes (stale cursor edge case)
        if (cursorSlot >= sceneCount) {
          cursorSlot = 0;
        }
      }
      return { trackIndex: cursorTrack, slotIndex: cursorSlot!, sceneCount: sceneCount! };
    }

    // If no clips array or empty, create one clip at first empty slot from cursor
    if (!clips || clips.length === 0) {
      const cursor = await ensureCursor();
      const emptyResult = await findEmptySlotsWithAutoCreate(client, cursor.trackIndex, cursor.slotIndex, 1);
      if (emptyResult.found === 0) {
        return errorResult(`No empty slots available even after attempting to create scenes. Scene count: ${emptyResult.sceneCount}`);
      }
      const targetSlot = emptyResult.emptySlots[0];
      try {
        await client.send('clip.create', { trackIndex: cursor.trackIndex, slotIndex: targetSlot, lengthInBeats: 4 });
        createdClips.push({ trackIndex: toUser(cursor.trackIndex), slotIndex: toUser(targetSlot), lengthInBeats: 4 });
        completed++;
      } catch (e) {
        errors.push({ index: 0, error: e instanceof Error ? e.message : String(e) });
      }
      return successResult({
        success: errors.length === 0,
        completed,
        failed: errors.length,
        createdClips,
        sceneCount: emptyResult.sceneCount,
        ...(emptyResult.scenesCreated > 0 && { scenesCreated: emptyResult.scenesCreated }),
        ...(errors.length > 0 && { errors })
      });
    }

    // Process each clip request
    for (let i = 0; i < clips.length; i++) {
      const clip = clips[i];
      const lengthInBeats = clip.lengthInBeats ?? 4;

      try {
        // Mode B: Both trackIndex and slotIndex provided - no cursor needed
        if (clip.trackIndex !== undefined && clip.slotIndex !== undefined) {
          const trackIndex = toInternal(clip.trackIndex);
          const slotIndex = toInternal(clip.slotIndex);
          const hasContent = await slotHasContent(client, trackIndex, slotIndex);

          if (hasContent && !overwrite) {
            errors.push({
              index: i,
              error: `Slot ${clip.slotIndex} on track ${clip.trackIndex} has content. Use overwrite=true to replace.`
            });
            continue;
          }

          if (hasContent && overwrite) {
            // Delete existing clip first
            await client.send('clip.delete', { trackIndex, slotIndex });
          }

          // Create the clip
          await client.send('clip.create', { trackIndex, slotIndex, lengthInBeats });

          // Set clip name if provided
          let named: { name: string; confirmed: boolean } | undefined;
          if (clip.name) {
            named = await selectAndNameClip(client, config, trackIndex, slotIndex, clip.name);
          }

          createdClips.push({
            trackIndex: clip.trackIndex,
            slotIndex: clip.slotIndex,
            lengthInBeats,
            // The name the DAW reports, plus whether it matches what was asked
            ...(named && { name: named.name, requestedName: clip.name, nameConfirmed: named.confirmed })
          });
          completed++;
          continue;
        }

        // Mode A or mixed: Need cursor for track and/or slot
        const cursor = await ensureCursor();
        const trackIndex = clip.trackIndex !== undefined ? toInternal(clip.trackIndex) : cursor.trackIndex;

        let slotIndex: number;

        if (clip.slotIndex !== undefined) {
          // Explicit slot but cursor track
          slotIndex = toInternal(clip.slotIndex);
          const hasContent = await slotHasContent(client, trackIndex, slotIndex);

          if (hasContent && !overwrite) {
            errors.push({
              index: i,
              error: `Slot ${clip.slotIndex} on track ${clip.trackIndex ?? toUser(cursor.trackIndex)} has content. Use overwrite=true to replace.`
            });
            continue;
          }

          if (hasContent && overwrite) {
            // Delete existing clip first
            await client.send('clip.delete', { trackIndex, slotIndex });
          }
        } else {
          // Mode A: Auto-find empty slot from cursor position (with auto-scene-creation)
          const emptyResult = await findEmptySlotsWithAutoCreate(client, trackIndex, cursorSlot!, 1);
          if (emptyResult.found === 0) {
            errors.push({
              index: i,
              error: `No empty slots available from position ${toUser(cursorSlot!)} even after attempting to create scenes. Scene count: ${emptyResult.sceneCount}`
            });
            continue;
          }
          slotIndex = emptyResult.emptySlots[0];
          // Move cursor forward for next auto-find
          cursorSlot = slotIndex + 1;
        }

        // Create the clip
        await client.send('clip.create', { trackIndex, slotIndex, lengthInBeats });

        // Set clip name if provided
        let named: { name: string; confirmed: boolean } | undefined;
        if (clip.name) {
          named = await selectAndNameClip(client, config, trackIndex, slotIndex, clip.name);
        }

        createdClips.push({
          trackIndex: toUser(trackIndex),
          slotIndex: toUser(slotIndex),
          lengthInBeats,
          // The name the DAW reports, plus whether it matches what was asked
          ...(named && { name: named.name, requestedName: clip.name, nameConfirmed: named.confirmed })
        });
        completed++;
      } catch (e) {
        errors.push({ index: i, error: e instanceof Error ? e.message : String(e) });
      }
    }

    const unconfirmed = createdClips.filter(c => c.nameConfirmed === false).length;
    return successResult({
      // A clip created but not named as asked is not a clean success
      success: errors.length === 0 && unconfirmed === 0,
      completed,
      failed: errors.length,
      unconfirmed,
      createdClips,
      ...(errors.length > 0 && { errors })
    });
  } catch (error) {
    return errorResult(error instanceof Error ? error.message : String(error));
  }
}

/** Handle batch_delete_clips */
export async function handleBatchDeleteClips(ctx: HandlerContext): Promise<ToolResult> {
  const { client, args } = ctx;

  try {
    let clips = args.clips as Array<{ trackIndex?: number; slotIndex?: number }> | undefined;
    const errors: Array<{ index: number; error: string }> = [];
    let completed = 0;

    // If no clips array or empty, delete clip at cursor
    if (!clips || clips.length === 0) {
      // resolveClipIndices returns 0-based for cursor selection
      const { trackIndex, slotIndex } = await resolveClipIndices(client);
      try {
        await client.send('clip.delete', { trackIndex, slotIndex });
        completed++;
      } catch (e) {
        errors.push({ index: 0, error: e instanceof Error ? e.message : String(e) });
      }
      return successResult({
        success: errors.length === 0,
        completed,
        failed: errors.length,
        ...(errors.length > 0 && { errors })
      });
    }

    for (let i = 0; i < clips.length; i++) {
      try {
        const clip = clips[i];
        // resolveClipIndices handles 1-based to 0-based conversion
        const { trackIndex, slotIndex } = await resolveClipIndices(client, clip.trackIndex, clip.slotIndex);
        await client.send('clip.delete', { trackIndex, slotIndex });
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
  } catch (error) {
    return errorResult(error instanceof Error ? error.message : String(error));
  }
}

/** Handle set_clip_length */
export async function handleSetClipLength(ctx: HandlerContext): Promise<ToolResult> {
  const { client, config, args } = ctx;

  try {
    const lengthInBeats = args.lengthInBeats as number;

    // Handle optional clip selection
    const { trackIndex, slotIndex } = await selectClipIfNeeded(client, config, args);

    await client.send('clip.setLength', { lengthInBeats });

    // Report which clip was changed. Operating on the cursor, the caller did
    // not specify it - and with two clips the same length there is no way to
    // work out afterwards which one moved.
    return successResult({
      success: true,
      trackIndex: toUser(trackIndex),
      slotIndex: toUser(slotIndex),
      lengthInBeats
    });
  } catch (error) {
    return errorResult(error instanceof Error ? error.message : String(error));
  }
}
