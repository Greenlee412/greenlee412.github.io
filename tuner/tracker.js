// Turns a stream of detected frequencies into "which string, how far off,
// and is it done". Time is passed in, so this runs the same in Node tests.
import { midiToFreq, freqToMidi, centsBetween, midiName } from './pitch.js';

function median(values) {
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export function createTracker(opts = {}) {
  const inTuneCents = opts.inTuneCents ?? 4;   // counts as in tune inside this
  const holdMs = opts.holdMs ?? 450;           // time in tune before a string is ticked off
  const untuneCents = opts.untuneCents ?? 10;  // a ticked string heard this far off loses its tick
  const history = [];                          // recent raw frequencies of the note being heard
  const tuned = new Set();                     // indexes of strings ticked off
  let current = null;                          // { freq, index, target, cents }
  let lastHeard = 0;
  let inTuneSince = 0;
  let offSince = 0;

  function pickTarget(freq, { targets, locked, a4 }) {
    if (!targets.length) {
      const midi = Math.round(freqToMidi(freq, a4));
      return { index: -1, target: { midi, freq: midiToFreq(midi, a4), ...midiName(midi) } };
    }
    if (locked !== null && locked !== undefined) return { index: locked, target: targets[locked] };
    let index = 0;
    let best = Infinity;
    targets.forEach((t, i) => {
      const d = Math.abs(centsBetween(freq, t.freq));
      if (d < best) { best = d; index = i; }
    });
    return { index, target: targets[index] };
  }

  return {
    tuned,
    get current() { return current; },
    get lastHeard() { return lastHeard; },

    /** Forget the note being heard (ticks are kept). */
    clear() {
      history.length = 0;
      current = null;
      inTuneSince = 0;
      offSince = 0;
    },

    /**
     * Feed one detected frequency. `setup` is { targets, locked, a4 }.
     * Returns true when the set of ticked strings changed.
     */
    hear(freq, now, setup) {
      // A jump of most of a semitone means a new note: start its history afresh.
      if (history.length && Math.abs(centsBetween(freq, median(history))) > 80) history.length = 0;
      history.push(freq);
      if (history.length > 5) history.shift();
      if (history.length < 2) return false; // ignore one-frame blips

      const smooth = median(history);
      const { index, target } = pickTarget(smooth, setup);
      const cents = centsBetween(smooth, target.freq);
      if (!current || current.index !== index || current.target.midi !== target.midi) {
        inTuneSince = 0;
        offSince = 0;
      }
      current = { freq: smooth, index, target, cents };
      lastHeard = now;

      const abs = Math.abs(cents);
      if (abs <= inTuneCents) {
        offSince = 0;
        if (!inTuneSince) inTuneSince = now;
        if (index >= 0 && now - inTuneSince >= holdMs && !tuned.has(index)) {
          tuned.add(index);
          return true;
        }
      } else {
        inTuneSince = 0;
        if (index >= 0 && abs > untuneCents && tuned.has(index)) {
          if (!offSince) offSince = now;
          if (now - offSince >= holdMs) {
            tuned.delete(index);
            return true;
          }
        } else {
          offSince = 0;
        }
      }
      return false;
    },
  };
}
