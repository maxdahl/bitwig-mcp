/**
 * Music analysis using Tonal.js
 * Provides chord detection, scale suggestion, and key estimation
 */

import { Chord, Scale, Note } from 'tonal';

/**
 * Notes whose onsets lie within this many beats of each other are treated as
 * one chord. 0.02 beats is ~10ms at 120 BPM: enough to absorb float noise,
 * well under a 1/64th note (0.0625 beats), so distinct notes never merge.
 * Live-played chords can spread wider than this and will come back as
 * separate entries - pass a larger tolerance for humanized material.
 */
export const DEFAULT_CHORD_TOLERANCE = 0.02;

interface ChordInfo {
  beat: number;         // real onset of the first note in the group
  midiNotes: number[];
  noteNames: string[];
  chord: string | null;
  type: string | null;
}

export interface MusicAnalysis {
  chords: ChordInfo[];
  suggestedScales: string[];
  suggestedKey: string | null;
  rootNote: string | null;
}

/**
 * Convert MIDI note number to note name (e.g., 60 -> "C4")
 */
function midiToNoteName(midi: number): string {
  return Note.fromMidi(midi) || `${midi}`;
}

/**
 * Convert MIDI note number to pitch class name (e.g., 60 -> "C")
 */
function midiToPitchClass(midi: number): string {
  const noteName = Note.fromMidi(midi);
  return noteName ? Note.pitchClass(noteName) : '';
}

/**
 * Chord types that count as an everyday reading of a set of notes.
 *
 * Tonal returns every technically valid name for a set, ordered with
 * root-position readings first. For a major triad in first inversion that
 * puts an oddity ahead of the obvious answer: E-G-C comes back as
 * ["Em#5", "CM/E"], and taking the first gives "minor augmented" for a plain
 * C major over E. Preferring a common type picks the second one instead.
 * Strings are tonal's own `Chord.get().type` values.
 */
const PREFERRED_CHORD_TYPES = new Set([
  'major', 'minor', 'diminished', 'augmented',
  'dominant seventh', 'major seventh', 'minor seventh',
  'half-diminished', 'diminished seventh',
  'sixth', 'minor sixth',
  'suspended second', 'suspended fourth',
  'dominant ninth', 'major ninth', 'minor ninth'
]);

/**
 * Detect chord from a set of MIDI notes
 */
function detectChord(midiNotes: number[]): { chord: string | null; type: string | null } {
  if (midiNotes.length < 2) {
    return { chord: null, type: null };
  }

  // Get pitch classes (note names without octave)
  const pitchClasses = midiNotes
    .map(midiToPitchClass)
    .filter(pc => pc !== '');

  if (pitchClasses.length < 2) {
    return { chord: null, type: null };
  }

  const detected = Chord.detect(pitchClasses);

  if (detected.length === 0) {
    return { chord: null, type: null };
  }

  // Prefer a common reading; fall back to tonal's own first choice
  const chordName =
    detected.find(name => PREFERRED_CHORD_TYPES.has(Chord.get(name).type)) ?? detected[0];

  const parsed = Chord.get(chordName);
  return {
    chord: chordName,
    type: parsed.type || parsed.quality || null
  };
}

/**
 * Group notes that start at the same time and detect chords.
 *
 * Notes count as simultaneous when their onsets are within `tolerance` beats
 * of the group's first onset. The reported `beat` is the real onset of that
 * first note, never a rounded or truncated one.
 */
function analyzeChords(
  notes: Array<{ x: number; y: number }>,
  tolerance: number = DEFAULT_CHORD_TOLERANCE
): ChordInfo[] {
  if (notes.length === 0) {
    return [];
  }

  // Group by onset: a new group starts as soon as a note falls outside the
  // tolerance window of the current group's onset
  const groups: Array<{ beat: number; midiNotes: number[] }> = [];

  for (const note of [...notes].sort((a, b) => a.x - b.x)) {
    const current = groups[groups.length - 1];
    if (current && note.x - current.beat <= tolerance) {
      current.midiNotes.push(note.y);
    } else {
      groups.push({ beat: note.x, midiNotes: [note.y] });
    }
  }

  return groups.map(({ beat, midiNotes }) => {
    // Remove duplicates and sort
    const uniqueNotes = [...new Set(midiNotes)].sort((a, b) => a - b);
    const noteNames = uniqueNotes.map(midiToNoteName);
    const { chord, type } = detectChord(uniqueNotes);

    return {
      beat,
      midiNotes: uniqueNotes,
      noteNames,
      chord,
      type
    };
  });
}

/**
 * Convert pitch class number to chroma (0-11)
 */
function noteToChroma(noteName: string): number {
  const chroma = Note.chroma(noteName);
  return chroma !== undefined ? chroma : -1;
}

const SCALE_ROOTS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const SCALE_TYPES = ['major', 'minor', 'dorian', 'phrygian', 'lydian', 'mixolydian', 'locrian', 'harmonic minor', 'melodic minor'];

/**
 * Share of a clip's notes a scale must explain before it is called the key.
 *
 * Below this we report no key at all rather than a guess. 0.85 lets a
 * chromatic passing note or two through on a normal melody, while a genuinely
 * chromatic clip - which has no single key - comes back as null.
 */
const MIN_KEY_FIT = 0.85;

/**
 * Distinct pitch classes needed before naming a key at all. One or two notes
 * fit almost every scale, so a "key" read off them says nothing.
 */
const MIN_KEY_PITCH_CLASSES = 3;

interface ScaleFit {
  scale: string;      // "C major"
  root: string;       // "C"
  type: string;       // "major"
  fit: number;        // share of the clip's notes that lie in this scale
  rootWeight: number; // share of the clip's notes sitting on the scale's root
  coverage: number;   // distinct matched pitch classes / scale size
}

/**
 * Count how often each pitch class is played.
 *
 * Weighting by occurrence is what lets one passing note stop outvoting the
 * twenty notes around it. With no notes to count (analysis of a bare pitch
 * class list) every class weighs the same, so there is no tonic signal and
 * ranking falls back to fit alone.
 */
function pitchClassWeights(
  notes: Array<{ y: number }>,
  pitchClasses: number[]
): Map<number, number> {
  const weights = new Map<number, number>();

  if (notes.length > 0) {
    for (const note of notes) {
      const pc = ((note.y % 12) + 12) % 12;
      weights.set(pc, (weights.get(pc) ?? 0) + 1);
    }
    return weights;
  }

  for (const pc of pitchClasses) {
    weights.set(pc, 1);
  }
  return weights;
}

/**
 * Rank every candidate scale by how well it explains what is played.
 *
 * Ordering is lexicographic rather than a blended score, so each step is
 * something you can point at: most of the music explained first, then how
 * much weight sits on the scale's own root (a tonic is played more than the
 * other degrees, and it is the only thing separating modes of the same seven
 * notes), then how much of the scale gets used. Scales that fit only partly
 * are kept and ranked below, not dropped - a melody with one chromatic note
 * should still get a suggestion.
 */
function rankScales(weights: Map<number, number>): ScaleFit[] {
  let total = 0;
  for (const weight of weights.values()) {
    total += weight;
  }
  if (total === 0) {
    return [];
  }

  const ranked: ScaleFit[] = [];

  for (const root of SCALE_ROOTS) {
    for (const type of SCALE_TYPES) {
      const scale = Scale.get(`${root} ${type}`);
      if (scale.notes.length === 0) continue;

      const scaleChromaSet = new Set(scale.notes.map(n => noteToChroma(n)).filter(c => c >= 0));

      let matchedWeight = 0;
      let matchedClasses = 0;
      for (const [pc, weight] of weights) {
        if (scaleChromaSet.has(pc)) {
          matchedWeight += weight;
          matchedClasses++;
        }
      }

      ranked.push({
        scale: `${root} ${type}`,
        root,
        type,
        fit: matchedWeight / total,
        rootWeight: (weights.get(noteToChroma(root)) ?? 0) / total,
        coverage: matchedClasses / scale.notes.length
      });
    }
  }

  return ranked.sort((a, b) =>
    b.fit - a.fit ||
    b.rootWeight - a.rootWeight ||
    b.coverage - a.coverage ||
    a.scale.localeCompare(b.scale)
  );
}

/**
 * Pick the key from ranked scales, or nothing if the evidence is too thin.
 *
 * Prefers plain major and minor over the modes - the conventional way to name
 * a key - but only when the tonic evidence is a dead heat too. A phrygian
 * melody shares its seven notes with a major scale a third below, and the
 * only thing telling them apart is which root the music actually leans on;
 * jumping to the major name would throw that away. The type is compared
 * exactly, so "harmonic minor" stays a mode here, not a minor key.
 */
function pickKey(ranked: ScaleFit[], distinctPitchClasses: number): ScaleFit | null {
  // Two notes cannot establish a key, however well they fit a scale
  if (distinctPitchClasses < MIN_KEY_PITCH_CLASSES) {
    return null;
  }

  const best = ranked[0];
  if (!best || best.fit < MIN_KEY_FIT) {
    return null;
  }

  const plainKey = ranked.find(
    s => s.fit === best.fit && s.rootWeight === best.rootWeight &&
      (s.type === 'major' || s.type === 'minor')
  );

  return plainKey ?? best;
}

/**
 * Full music analysis of notes
 */
export function analyzeMusic(
  notes: Array<{ x: number; y: number }>,
  pitchClasses: number[],
  chordTolerance: number = DEFAULT_CHORD_TOLERANCE
): MusicAnalysis {
  const chords = analyzeChords(notes, chordTolerance);

  // Ranked once and shared: key and root are readings of the same ranking,
  // not separate computations that could disagree with the list above them
  const weights = pitchClassWeights(notes, pitchClasses);
  const ranked = rankScales(weights);
  const key = pickKey(ranked, weights.size);

  return {
    chords,
    suggestedScales: ranked.slice(0, 5).map(s => s.scale),
    suggestedKey: key ? key.scale : null,
    rootNote: key ? key.root : null
  };
}
