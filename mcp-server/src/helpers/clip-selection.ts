/**
 * Clip selection helpers.
 * Handles resolving clip positions from user input or cursor selection.
 */

import { DAWClient } from '../daw-client.js';
import { Config } from '../config.js';
import { toInternal } from './indices.js';

/**
 * Resolve clip indices (use provided or get from cursor selection).
 * User input is 1-based, returns 0-based internal indices.
 */
export async function resolveClipIndices(
  client: DAWClient,
  trackIndex?: number,
  slotIndex?: number
): Promise<{ trackIndex: number; slotIndex: number }> {
  if (trackIndex !== undefined && slotIndex !== undefined) {
    // Convert 1-based user input to 0-based internal
    return { trackIndex: toInternal(trackIndex), slotIndex: toInternal(slotIndex) };
  }

  const selection = await client.send('clip.getSelection', {}) as {
    trackIndex: number;
    slotIndex: number;
    hasContent: boolean;
    trackName: string;
    clipName: string;
  };

  if (selection.trackIndex === -1 || selection.slotIndex === -1) {
    throw new Error('No clip slot selected. Select a slot in Bitwig or provide trackIndex/slotIndex (1-based).');
  }

  // Selection from cursor is already 0-based (internal format)
  return { trackIndex: selection.trackIndex, slotIndex: selection.slotIndex };
}

/** Check if a specific slot has content (uses 0-based internal indices) */
export async function slotHasContent(
  client: DAWClient,
  trackIndex: number,
  slotIndex: number
): Promise<boolean> {
  const result = await client.send('clip.hasContent', { trackIndex, slotIndex }) as { hasContent: boolean };
  return result.hasContent;
}

/** Find N empty slots starting from startSlot (uses 0-based internal indices) */
export async function findEmptySlots(
  client: DAWClient,
  trackIndex: number,
  startSlot: number,
  count: number
): Promise<{
  emptySlots: number[];
  found: number;
  requested: number;
  sceneCount: number;
}> {
  return await client.send('clip.findEmptySlots', { trackIndex, startSlot, count }) as {
    emptySlots: number[];
    found: number;
    requested: number;
    sceneCount: number;
  };
}

/** Select clip if needed (resolve indices and select if provided) */
export async function selectClipIfNeeded(
  client: DAWClient,
  config: Config,
  args: Record<string, unknown>
): Promise<{ trackIndex: number; slotIndex: number }> {
  const indices = await resolveClipIndices(
    client,
    args.trackIndex as number | undefined,
    args.slotIndex as number | undefined
  );

  // Only select if indices were explicitly provided (not from cursor)
  if (args.trackIndex !== undefined && args.slotIndex !== undefined) {
    await client.send('clip.select', {
      trackIndex: indices.trackIndex,
      slotIndex: indices.slotIndex
    });
    // Delay to ensure cursor clip follows the selection
    await new Promise(resolve => setTimeout(resolve, config.mcp.selectionDelayMs));
  }

  // Returned so callers can report which clip they actually acted on. Cursor
  // operations do not know their own coordinates otherwise, which makes a
  // response impossible to verify against intent.
  return indices;
}
