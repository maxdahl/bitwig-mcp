/**
 * Resolving tracks and devices by name or index.
 *
 * Indices are positional: inserting or deleting a track shifts every index
 * below it, so an index read a moment ago can silently address a *different*
 * existing track. Names survive that but are not unique - Bitwig allows two
 * tracks called "Bass". So both are accepted, neither is guessed at, and an
 * ambiguous name is an error that lists the candidates rather than a pick.
 */

import { DAWClient } from '../daw-client.js';
import { toInternal, toUser } from './indices.js';

/** A track carries its group so a duplicate name can be told apart */
export interface TrackInfo {
  trackIndex: number; // internal, 0-based
  name: string;
  group: string;      // enclosing group, or "top level"
  type: string;
}

export interface DeviceInfo {
  index: number;      // internal, 0-based
  name: string;
}

export interface ResolvedTrack {
  trackIndex: number; // internal, 0-based
  name: string;
  group: string;
}

export interface ResolvedDevice {
  deviceIndex: number; // internal, 0-based
  name: string;
}

/**
 * Thrown when an address does not identify exactly one thing. Carries the
 * candidates so the caller can pick, instead of being told "it failed".
 */
export class AddressError extends Error {
  constructor(readonly payload: Record<string, unknown>) {
    super(JSON.stringify(payload));
    this.name = 'AddressError';
  }
}

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Read the track bank. Exported so a batch can resolve everything against one snapshot. */
export async function listTracks(client: DAWClient): Promise<TrackInfo[]> {
  const result = await client.send('track.list', {}) as { tracks?: TrackInfo[] } | TrackInfo[];
  return Array.isArray(result) ? result : (result.tracks ?? []);
}

/**
 * Resolve a track from `trackIndex`, or from `track` plus optional `group`.
 *
 * Giving both is allowed and checked: the index wins, and a name that does not
 * match what is actually there fails loudly. That combination is the point -
 * it turns a stale index from a silent wrong-target write into an error.
 */
export async function resolveTrack(
  client: DAWClient,
  args: Record<string, unknown>,
  snapshot?: TrackInfo[]
): Promise<ResolvedTrack> {
  const wantedIndex = args.trackIndex as number | undefined;
  const wantedName = args.track as string | undefined;
  const wantedGroup = args.group as string | undefined;

  if (wantedIndex === undefined && wantedName === undefined) {
    throw new AddressError({
      error: 'missing_track_address',
      // `index` used to be the spelling on the track tools. Say so rather than
      // just reporting the field missing - the old name is in old transcripts.
      message: args.index !== undefined
        ? 'Track addressing uses trackIndex, not index. Give trackIndex (1-based) or track (name), optionally with group'
        : 'Give either trackIndex (1-based) or track (name), optionally with group'
    });
  }

  // A caller resolving several addresses at once passes one snapshot, so every
  // name is resolved against the same list. Resolving them one at a time would
  // read a list that its own earlier operations had already changed.
  const tracks = snapshot ?? await listTracks(client);

  if (wantedIndex !== undefined) {
    const internal = toInternal(wantedIndex);
    const found = tracks.find(t => t.trackIndex === internal);
    if (!found) {
      throw new AddressError({
        error: 'track_not_found',
        trackIndex: wantedIndex,
        available: tracks.map(t => ({ trackIndex: toUser(t.trackIndex), name: t.name, group: t.group }))
      });
    }
    if (wantedName !== undefined && !sameName(found.name, wantedName)) {
      throw new AddressError({
        error: 'track_name_index_mismatch',
        message: 'The index and the name disagree - the arrangement probably changed since the index was read',
        trackIndex: wantedIndex,
        expectedName: wantedName,
        actualName: found.name
      });
    }
    return { trackIndex: found.trackIndex, name: found.name, group: found.group };
  }

  let matches = tracks.filter(t => sameName(t.name, wantedName!));
  if (wantedGroup !== undefined) {
    matches = matches.filter(t => sameName(t.group, wantedGroup));
  }

  if (matches.length === 0) {
    throw new AddressError({
      error: 'track_not_found',
      name: wantedName,
      ...(wantedGroup !== undefined ? { group: wantedGroup } : {}),
      available: tracks.map(t => ({ trackIndex: toUser(t.trackIndex), name: t.name, group: t.group }))
    });
  }

  if (matches.length > 1) {
    throw new AddressError({
      error: 'ambiguous_track_name',
      name: wantedName,
      message: 'Several tracks carry this name. Add group, or address by trackIndex.',
      matches: matches.map(t => ({ trackIndex: toUser(t.trackIndex), group: t.group }))
    });
  }

  return { trackIndex: matches[0].trackIndex, name: matches[0].name, group: matches[0].group };
}

/**
 * Resolve a device on an already-resolved track, from `deviceIndex` or
 * `device` (name). Device names collide as readily as track names - two `EQ+`
 * on one chain is normal - so the same rules apply.
 */
export async function resolveDevice(
  client: DAWClient,
  trackIndex: number,
  args: Record<string, unknown>
): Promise<ResolvedDevice> {
  const wantedIndex = args.deviceIndex as number | undefined;
  const wantedName = args.device as string | undefined;

  if (wantedIndex === undefined && wantedName === undefined) {
    throw new AddressError({
      error: 'missing_device_address',
      message: 'Give either deviceIndex (1-based) or device (name)'
    });
  }

  const result = await client.send('device.list', { trackIndex }) as { devices: DeviceInfo[] };
  const devices = result.devices ?? [];

  if (wantedIndex !== undefined) {
    const internal = toInternal(wantedIndex);
    const found = devices.find(d => d.index === internal);
    if (!found) {
      throw new AddressError({
        error: 'device_not_found',
        deviceIndex: wantedIndex,
        available: devices.map(d => ({ deviceIndex: toUser(d.index), name: d.name }))
      });
    }
    if (wantedName !== undefined && !sameName(found.name, wantedName)) {
      throw new AddressError({
        error: 'device_name_index_mismatch',
        deviceIndex: wantedIndex,
        expectedName: wantedName,
        actualName: found.name
      });
    }
    return { deviceIndex: found.index, name: found.name };
  }

  const matches = devices.filter(d => sameName(d.name, wantedName!));

  if (matches.length === 0) {
    throw new AddressError({
      error: 'device_not_found',
      name: wantedName,
      available: devices.map(d => ({ deviceIndex: toUser(d.index), name: d.name }))
    });
  }

  if (matches.length > 1) {
    throw new AddressError({
      error: 'ambiguous_device_name',
      name: wantedName,
      message: 'Several devices on this track carry this name. Address by deviceIndex.',
      matches: matches.map(d => ({ deviceIndex: toUser(d.index), name: d.name }))
    });
  }

  return { deviceIndex: matches[0].index, name: matches[0].name };
}
