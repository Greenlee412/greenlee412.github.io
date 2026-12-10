import { createDetector, noteToMidi, midiToFreq, prettyName } from './pitch.js';
import { createTracker } from './tracker.js';

const TUNINGS = [
  { id: 'standard', name: 'Standard', notes: ['E2', 'A2', 'D3', 'G3', 'B3', 'E4'] },
  { id: 'dropd', name: 'Drop D', notes: ['D2', 'A2', 'D3', 'G3', 'B3', 'E4'] },
  { id: 'halfdown', name: 'Half step down', notes: ['Eb2', 'Ab2', 'Db3', 'Gb3', 'Bb3', 'Eb4'] },
  { id: 'fulldown', name: 'Whole step down', notes: ['D2', 'G2', 'C3', 'F3', 'A3', 'D4'] },
  { id: 'dadgad', name: 'DADGAD', notes: ['D2', 'A2', 'D3', 'G3', 'A3', 'D4'] },
  { id: 'openg', name: 'Open G', notes: ['D2', 'G2', 'D3', 'G3', 'B3', 'D4'] },
  { id: 'opend', name: 'Open D', notes: ['D2', 'A2', 'D3', 'F#3', 'A3', 'D4'] },
  { id: 'bass', name: 'Bass', notes: ['E1', 'A1', 'D2', 'G2'] },
  { id: 'ukulele', name: 'Ukulele', notes: ['G4', 'C4', 'E4', 'A4'] },
  { id: 'chromatic', name: 'Chromatic', notes: [] },
];

const IN_TUNE_CENTS = 4;      // needle turns green inside this
const SIGNAL_HOLD_MS = 1500;  // keep the last reading on screen this long
const ANALYSE_EVERY_MS = 40;
const BUFFER = 4096;
const MAX_ANGLE = 38;         // needle swing in degrees at ±50 cents
const PIVOT = { x: 160, y: 205 };
const RADIUS = 160;

const $ = (id) => document.getElementById(id);
const app = $('app');
const el = {
  tuning: $('tuning'), a4: $('a4'), a4down: $('a4down'), a4up: $('a4up'),
  needle: $('needle'), letter: $('letter'), octave: $('octave'),
  hint: $('hint'), detail: $('detail'), level: $('level'),
  strings: $('strings'), mode: $('mode'), error: $('error'), start: $('start'),
};

const saved = (() => {
  try { return JSON.parse(localStorage.getItem('tuner') || '{}'); } catch { return {}; }
})();
const state = {
  tuning: TUNINGS.find((t) => t.id === saved.tuning) || TUNINGS[0],
  a4: saved.a4 >= 420 && saved.a4 <= 460 ? saved.a4 : 440,
  locked: null,           // string index the user pinned, or null for automatic
  running: false,
};
const tracker = createTracker({ inTuneCents: IN_TUNE_CENTS });
let targets = [];         // [{ name, midi, freq }] for the current tuning

function save() {
  try { localStorage.setItem('tuner', JSON.stringify({ tuning: state.tuning.id, a4: state.a4 })); } catch { /* private mode */ }
}

// ---------- gauge ----------
function polar(cents, radius) {
  const a = (cents / 50) * MAX_ANGLE * Math.PI / 180;
  return [PIVOT.x + radius * Math.sin(a), PIVOT.y - radius * Math.cos(a)];
}
function arc(from, to) {
  const [x1, y1] = polar(from, RADIUS);
  const [x2, y2] = polar(to, RADIUS);
  return `M${x1.toFixed(1)} ${y1.toFixed(1)} A${RADIUS} ${RADIUS} 0 0 1 ${x2.toFixed(1)} ${y2.toFixed(1)}`;
}
function buildGauge() {
  $('track').setAttribute('d', arc(-50, 50));
  $('zone').setAttribute('d', arc(-IN_TUNE_CENTS, IN_TUNE_CENTS));
  let html = '';
  for (let c = -50; c <= 50; c += 5) {
    const major = c % 25 === 0;
    const [x1, y1] = polar(c, RADIUS - 10);
    const [x2, y2] = polar(c, RADIUS - (major ? 24 : 17));
    html += `<line class="tick${major ? ' major' : ''}" x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}"/>`;
    if (c % 50 === 0) {
      const [tx, ty] = polar(c, RADIUS + 16);
      html += `<text x="${tx.toFixed(1)}" y="${(ty + 4).toFixed(1)}">${c === 0 ? '0' : (c > 0 ? '+' : '−') + Math.abs(c)}</text>`;
    }
  }
  $('ticks').innerHTML = html;
}
let needleAngle = 0;
function setNeedle(cents) {
  const want = Math.max(-1.12, Math.min(1.12, cents / 50)) * MAX_ANGLE;
  needleAngle += (want - needleAngle) * 0.3;
  el.needle.setAttribute('transform', `rotate(${needleAngle.toFixed(2)} ${PIVOT.x} ${PIVOT.y})`);
}

// ---------- settings ----------
function buildTargets() {
  targets = state.tuning.notes.map((name) => {
    const midi = noteToMidi(name);
    return { name, midi, freq: midiToFreq(midi, state.a4), ...prettyName(name) };
  });
}
function renderStrings() {
  el.strings.innerHTML = '';
  targets.forEach((t, i) => {
    const b = document.createElement('button');
    b.innerHTML = `${t.letter}<sub>${t.octave}</sub>`;
    b.setAttribute('aria-label', `String ${targets.length - i}, ${t.letter}${t.octave}`);
    b.addEventListener('click', () => {
      state.locked = state.locked === i ? null : i;
      renderMode();
    });
    el.strings.appendChild(b);
  });
  renderMode();
}
function renderMode() {
  [...el.strings.children].forEach((b, i) => {
    b.classList.toggle('locked', state.locked === i);
    b.classList.toggle('tuned', tracker.tuned.has(i));
    b.setAttribute('aria-pressed', String(state.locked === i));
  });
  if (!targets.length) el.mode.textContent = 'Shows the nearest note';
  else if (state.locked !== null) el.mode.textContent = `Locked on ${targets[state.locked].letter}${targets[state.locked].octave} · tap it again for automatic`;
  else if (tracker.tuned.size === targets.length) el.mode.textContent = `All ${targets.length} strings in tune ✓`;
  else el.mode.textContent = 'Finds the string automatically · tap one to lock it';
}
function setTuning(id) {
  state.tuning = TUNINGS.find((t) => t.id === id) || TUNINGS[0];
  state.locked = null;
  tracker.tuned.clear();
  tracker.clear();
  buildTargets();
  renderStrings();
  save();
}
function setA4(value) {
  state.a4 = Math.max(420, Math.min(460, value));
  el.a4.innerHTML = `A = <b>${state.a4}</b>`;
  tracker.tuned.clear();
  tracker.clear();
  buildTargets();
  renderMode();
  save();
}

// ---------- audio ----------
let ctx = null;
let stream = null;
let analyser = null;
let detect = null;
let wakeLock = null;
const buf = new Float32Array(BUFFER);

function showError(msg) { el.error.textContent = msg || ''; }

async function start() {
  showError('');
  if (!navigator.mediaDevices?.getUserMedia) {
    showError(window.isSecureContext ? 'This browser has no microphone access.' : 'The microphone only works over HTTPS. Open the https:// address.');
    return;
  }
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
  } catch (err) {
    showError(err && err.name === 'NotAllowedError'
      ? 'Microphone access is blocked. Allow it for this site in Settings › Apps › Safari › Microphone, then tap Start.'
      : 'Could not open the microphone (' + (err && err.name || 'error') + ').');
    return;
  }
  const AC = window.AudioContext || window.webkitAudioContext;
  ctx = new AC({ latencyHint: 'interactive' });
  if (ctx.state !== 'running') await ctx.resume().catch(() => {});
  const source = ctx.createMediaStreamSource(stream);
  analyser = ctx.createAnalyser();
  analyser.fftSize = BUFFER;
  analyser.smoothingTimeConstant = 0;
  const mute = ctx.createGain();
  mute.gain.value = 0;
  // Older Safari only pulls audio through nodes that reach the output.
  source.connect(analyser);
  analyser.connect(mute);
  mute.connect(ctx.destination);
  detect = createDetector(ctx.sampleRate);
  stream.getAudioTracks()[0].addEventListener('ended', stop);

  state.running = true;
  el.start.textContent = 'Stop';
  el.start.classList.add('running');
  el.hint.textContent = 'Pluck a string';
  requestWakeLock();
  requestAnimationFrame(frame);
}

function stop() {
  state.running = false;
  stream?.getTracks().forEach((t) => t.stop());
  ctx?.close().catch(() => {});
  ctx = stream = analyser = detect = null;
  wakeLock?.release().catch(() => {});
  wakeLock = null;
  tracker.clear();
  el.start.textContent = 'Start';
  el.start.classList.remove('running');
  app.dataset.state = 'idle';
  app.dataset.signal = 'off';
  el.hint.textContent = 'Tap Start, then pluck a string';
  el.detail.textContent = '';
  el.level.style.width = '0';
  [...el.strings.children].forEach((b) => b.classList.remove('active'));
}

async function requestWakeLock() {
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* not critical */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !state.running) return;
  if (ctx && ctx.state !== 'running') ctx.resume().catch(() => {});
  requestWakeLock();
});

// ---------- tuning loop ----------
let lastAnalysis = 0;

function analyse(now) {
  analyser.getFloatTimeDomainData(buf);
  const result = detect(buf);

  let peak = 0;
  for (let i = 0; i < buf.length; i += 8) peak = Math.max(peak, Math.abs(buf[i]));
  el.level.style.width = Math.min(100, Math.round(Math.sqrt(peak) * 140)) + '%';

  if (!result) return;
  const changed = tracker.hear(result.freq, now, { targets, locked: state.locked, a4: state.a4 });
  if (changed) renderMode();
}

function render(now) {
  const current = tracker.current;
  const live = current && now - tracker.lastHeard < SIGNAL_HOLD_MS;
  app.dataset.signal = live ? 'on' : 'off';
  if (!current) { setNeedle(0); return; }

  const { freq, index, target, cents } = current;
  const abs = Math.abs(cents);
  setNeedle(live ? cents : 0);
  app.dataset.state = !live ? 'idle' : abs <= IN_TUNE_CENTS ? 'ok' : abs <= 20 ? 'near' : 'far';
  el.letter.textContent = target.letter;
  el.octave.textContent = target.octave;
  [...el.strings.children].forEach((b, i) => b.classList.toggle('active', live && i === index));
  if (!live) {
    el.hint.textContent = 'Pluck a string';
    el.detail.textContent = '';
    return;
  }
  el.hint.textContent = abs <= IN_TUNE_CENTS ? 'In tune' : cents < 0 ? 'Too low · tune up ↑' : 'Too high · tune down ↓';
  const rounded = Math.round(cents);
  el.detail.textContent = `${freq.toFixed(1)} Hz · ${rounded > 0 ? '+' : rounded < 0 ? '−' : ''}${Math.abs(rounded)} cents`;
}

function frame(now) {
  if (!state.running) return;
  if (now - lastAnalysis >= ANALYSE_EVERY_MS) {
    lastAnalysis = now;
    analyse(now);
  }
  render(now);
  requestAnimationFrame(frame);
}

// ---------- wiring ----------
for (const t of TUNINGS) el.tuning.add(new Option(t.name, t.id));
el.tuning.value = state.tuning.id;
el.tuning.addEventListener('change', () => setTuning(el.tuning.value));
el.a4down.addEventListener('click', () => setA4(state.a4 - 1));
el.a4up.addEventListener('click', () => setA4(state.a4 + 1));
el.start.addEventListener('click', () => (state.running ? stop() : start()));

buildGauge();
buildTargets();
renderStrings();
el.a4.innerHTML = `A = <b>${state.a4}</b>`;
setNeedle(0);

if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
