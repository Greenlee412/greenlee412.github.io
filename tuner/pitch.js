// Pitch detection (McLeod Pitch Method) and note math. No DOM use, so the
// same file runs in the browser and in the Node tests.

const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const LETTER_SEMITONE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** "E2", "F#3", "Bb3" -> MIDI note number. */
export function noteToMidi(name) {
  const m = /^([A-G])([#b♯♭]?)(-?\d)$/.exec(name);
  if (!m) throw new Error('Bad note name: ' + name);
  const accidental = m[2] === '#' || m[2] === '♯' ? 1 : m[2] === 'b' || m[2] === '♭' ? -1 : 0;
  return (Number(m[3]) + 1) * 12 + LETTER_SEMITONE[m[1]] + accidental;
}

export function midiToFreq(midi, a4 = 440) {
  return a4 * Math.pow(2, (midi - 69) / 12);
}

export function freqToMidi(freq, a4 = 440) {
  return 69 + 12 * Math.log2(freq / a4);
}

/** Signed distance in cents from `target` up to `freq`. */
export function centsBetween(freq, target) {
  return 1200 * Math.log2(freq / target);
}

export function midiName(midi) {
  return { letter: NOTE_NAMES[((midi % 12) + 12) % 12], octave: Math.floor(midi / 12) - 1 };
}

/** "Bb3" -> { letter: "B♭", octave: 3 } for display. */
export function prettyName(name) {
  const m = /^([A-G])([#b♯♭]?)(-?\d)$/.exec(name);
  const acc = m[2] === '#' || m[2] === '♯' ? '♯' : m[2] === 'b' || m[2] === '♭' ? '♭' : '';
  return { letter: m[1] + acc, octave: Number(m[3]) };
}

/**
 * Detector for one sample rate. detect(buffer) returns
 * { freq, clarity, rms } or null when there is no clear pitch.
 */
export function createDetector(sampleRate, opts = {}) {
  const minFreq = opts.minFreq ?? 36;
  const maxFreq = opts.maxFreq ?? 1400;
  const peakRatio = opts.peakRatio ?? 0.93; // first peak this close to the best one wins
  const minClarity = opts.minClarity ?? 0.88;
  const minRms = opts.minRms ?? 0.004;
  const tauMin = Math.max(2, Math.floor(sampleRate / maxFreq));
  let nsdf = new Float32Array(0);

  return function detect(buf) {
    const n = buf.length;
    const tauMax = Math.min(Math.ceil(sampleRate / minFreq), Math.floor(n / 2));
    if (nsdf.length < tauMax + 2) nsdf = new Float32Array(tauMax + 2);

    // Remove DC, measure level.
    let mean = 0;
    for (let i = 0; i < n; i++) mean += buf[i];
    mean /= n;
    let energy = 0;
    for (let i = 0; i < n; i++) {
      const v = buf[i] - mean;
      energy += v * v;
    }
    const rms = Math.sqrt(energy / n);
    if (rms < minRms) return null;

    // Normalised square difference function, with the energy term updated
    // incrementally: m(tau) = m(tau-1) - x[tau-1]^2 - x[n-tau]^2.
    let m = 2 * energy;
    nsdf[0] = 1;
    for (let tau = 1; tau <= tauMax + 1; tau++) {
      const a = buf[tau - 1] - mean;
      const b = buf[n - tau] - mean;
      m -= a * a + b * b;
      let acf = 0;
      const end = n - tau;
      for (let i = 0; i < end; i++) acf += (buf[i] - mean) * (buf[i + tau] - mean);
      nsdf[tau] = m > 0 ? (2 * acf) / m : 0;
    }

    // Key maxima: the highest point of each positive lobe after the first
    // zero crossing.
    let tau = 1;
    while (tau <= tauMax && nsdf[tau] > 0) tau++;
    const peaks = [];
    let best = 0;
    while (tau <= tauMax) {
      while (tau <= tauMax && nsdf[tau] <= 0) tau++;
      let peakTau = -1;
      let peakVal = 0;
      while (tau <= tauMax && nsdf[tau] > 0) {
        if (nsdf[tau] > peakVal && nsdf[tau] >= nsdf[tau - 1] && nsdf[tau] >= nsdf[tau + 1]) {
          peakVal = nsdf[tau];
          peakTau = tau;
        }
        tau++;
      }
      if (peakTau >= tauMin) {
        peaks.push(peakTau);
        if (peakVal > best) best = peakVal;
      }
    }
    if (!peaks.length || best < minClarity) return null;

    const threshold = best * peakRatio;
    for (const p of peaks) {
      if (nsdf[p] < threshold) continue;
      // Parabolic interpolation around the peak.
      const y0 = nsdf[p - 1];
      const y1 = nsdf[p];
      const y2 = nsdf[p + 1];
      const denom = y0 - 2 * y1 + y2;
      const shift = denom !== 0 ? (0.5 * (y0 - y2)) / denom : 0;
      const clarity = y1 - 0.25 * (y0 - y2) * shift;
      return { freq: sampleRate / (p + shift), clarity, rms };
    }
    return null;
  };
}
