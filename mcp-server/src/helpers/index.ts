/**
 * Helper module exports.
 */

export { toInternal, toUser, quantizeForBitwig } from './indices.js';
export {
  resolveClipIndices,
  slotHasContent,
  findEmptySlots,
  selectClipIfNeeded
} from './clip-selection.js';
export {
  listTracks,
  resolveTrack,
  resolveDevice,
  AddressError
} from './addressing.js';
export type { TrackInfo, DeviceInfo, ResolvedTrack, ResolvedDevice } from './addressing.js';
