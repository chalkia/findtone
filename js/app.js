import { analyze, newState, pushAudio, conclude, recentNotes, liveChord, newChordLog } from './key-audio.js';

const $ = id => document.getElementById(id);
const RATE = 22050, SECONDS = 60, FIRST = 8, EVERY = 3;
const SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];
const GREEK = { C: 'Ντο', D: 'Ρε', E: 'Μι', F: 'Φα', G: 'Σολ', A: 'Λα', B: 'Σι' };
const MINOR = /^(aeolian|dorian|phrygian|harmonic_minor|melodic_minor|hungarian_minor|altered_dorian)$/;
const MODE = { phrygian_dominant: 'Χιτζάζ', double_harmonic: 'Χιτζασκιάρ', phrygian: 'Ουσάκ' };
const PARENT = { phrygian: 8, phrygian_dominant: 8, double_harmonic: 8, mixolydian: 5, dorian: 10, lydian: 7 };
let ctx, live = null, shown = null;

/* ── Ονόματα ── */
const isMinor = h => MINOR.test(h.scaleId);
const parentOf = h => (h.tonic + (PARENT[h.scaleId] ?? (isMinor(h) ? 3 : 0))) % 12;
function noteOf(pc, h) {
  if (pc === 10 || pc === 3) return FLAT[pc];
  const parent = parentOf(h);
  if ((pc === 6 || pc === 1) && (parent === 5 || parent === 10)) return SHARP[pc];
  return ([5, 10, 3, 8, 1].includes(parent) ? FLAT : SHARP)[pc];
}
const symbol = h => noteOf(h.tonic, h) + (isMinor(h) ? 'm' : '');
function greek(h) {
  const n = noteOf(h.tonic, h);
  return GREEK[n[0]] + (n[1] === '#' ? ' δίεση' : n[1] === '♭' ? ' ύφεση' : '') + (isMinor(h) ? ' μινόρε' : ' ματζόρε');
}
function chordName(sym, h) { const m = /^([A-G]#?)(.*)$/.exec(sym); return noteOf(SHARP.indexOf(m[1]), h) + m[2]; }

/* ── Οθόνη ── */
$('notes').replaceChildren(...SHARP.map(n => {
  const d = document.createElement('div'), i = document.createElement('i'), b = document.createElement('b');
  b.textContent = n; d.append(i, b); return d;
}));
const bars = [...document.querySelectorAll('#notes i')];
function drawNotes(v) { const top = Math.max(...v, .01); bars.forEach((b, i) => { b.style.height = 3 + 108 * (v[i] / top) ** 1.5 + 'px'; }); }
function say(text, bad) { $('msg').textContent = text; $('msg').className = bad ? 'bad' : ''; }

function show(r) {
  const best = r.best, second = r.all.find(h => h.tonic !== best.tonic || isMinor(h) !== isMinor(best));
  shown = r; $('out').hidden = false;
  $('key').textContent = symbol(best); $('name').textContent = greek(best);
  const mode = r.level !== 'lo' && MODE[best.scaleId];
  $('mode').hidden = !mode; $('mode').textContent = mode ? 'Πιθανός δρόμος: ' + mode : '';
  $('sure').className = r.level;
  $('sure').textContent = r.level === 'hi' ? 'Καθαρό αποτέλεσμα' : r.level === 'mid' ? 'Πιθανό. Έλεγξέ το με το αυτί.'
    : r.clarity < .3 ? 'Δεν ακούω καθαρά τις νότες. Δυνάμωσε ή πλησίασε.' : 'Αμφίβολο. Δοκίμασε και την επόμενη πρόταση.';
  $('altbox').hidden = !second;
  if (second) {
    const b = document.createElement('button'); b.textContent = `▶ ${symbol(second)}`; b.onclick = () => playChord(second);
    const s = document.createElement('span'); s.textContent = greek(second); $('second').replaceChildren(b, s);
  }
  $('tune').hidden = Math.abs(r.cents) < 12;
  $('tune').textContent = `Η ηχογράφηση είναι περίπου ${Math.abs(r.cents)} σεντς πιο ${r.cents > 0 ? 'ψηλά' : 'χαμηλά'} από το κανονικό κούρδισμα.`;
  drawNotes(r.chroma);
}

/* Συγχορδίες: η τωρινή μεγάλη, και λίστα με τις τελευταίες ή όλες */
let log = newChordLog(), current = null, view = 'last', drawn = '';
try { if (localStorage.getItem('findtone-view') === 'all') view = 'all'; } catch {}
const liveName = sym => shown ? chordName(sym, shown.best) : sym.replace('A#', 'B♭').replace('D#', 'E♭');
function drawChords() {
  $('viewLast').setAttribute('aria-pressed', view === 'last'); $('viewAll').setAttribute('aria-pressed', view === 'all');
  const list = view === 'all' ? log.all() : log.last(8), names = list.map(liveName);
  const on = !live || !current ? -1 : list.lastIndexOf(current), key = view + on + names.join();
  if (key === drawn) return; drawn = key;
  $('chords').replaceChildren(...names.map((n, i) => { const s = document.createElement('span'); s.textContent = n; if (i === on) s.className = 'now'; return s; }));
}
function showChord(sym, sec) {
  log.add(sym, sec); current = sym; $('chord').textContent = sym ? liveName(sym) : '–'; drawChords();
}
function resetChords() { log = newChordLog(); current = null; $('chord').textContent = '–'; $('heard').hidden = false; drawChords(); }
function setView(v) { view = v; try { localStorage.setItem('findtone-view', v); } catch {} drawChords(); }

/* ── Ήχος ── */
function audio() { ctx ??= new (window.AudioContext || window.webkitAudioContext)(); if (ctx.state === 'suspended') ctx.resume(); return ctx; }
function playChord(h) {
  const a = audio(), t = a.currentTime + .05, base = 48 + h.tonic;
  for (const m of [base, base + 7, base + 12, base + 12 + (isMinor(h) ? 3 : 4)]) {
    const o = a.createOscillator(), g = a.createGain(); o.type = 'triangle';
    o.frequency.value = 440 * 2 ** ((m - 69 + (shown ? shown.cents : 0) / 100) / 12);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.13, t + .03); g.gain.exponentialRampToValueAtTime(.001, t + 3);
    o.connect(g).connect(a.destination); o.start(t); o.stop(t + 3.1);
  }
}
const RAW = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };

async function fromMic() {
  audio();
  if (!navigator.mediaDevices?.getUserMedia) return say('Ο browser δεν δίνει μικρόφωνο σε αυτή τη σελίδα.', true);
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: RAW }); }
  catch (e) { return say(e.name === 'NotFoundError' ? 'Δεν βρέθηκε μικρόφωνο.' : 'Χρειάζομαι άδεια για το μικρόφωνο. Δώσε την από τις ρυθμίσεις του browser.', true); }
  listen(stream, 'mic');
}
async function fromTab() {
  audio(); let stream;
  try { stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: { ...RAW, suppressLocalAudioPlayback: false }, systemAudio: 'include', selfBrowserSurface: 'exclude' }); }
  catch { return say('Δεν δόθηκε πρόσβαση στον ήχο.', true); }
  if (!stream.getAudioTracks().length) { stream.getTracks().forEach(t => t.stop()); return say('Δεν ήρθε ήχος. Διάλεξε καρτέλα και άνοιξε τον διακόπτη κοινής χρήσης ήχου.', true); }
  listen(stream, 'tab');
}
const LABEL = { mic: 'Άκου', tab: 'Ήχος από καρτέλα' };
function listen(stream, id) {
  live?.stop();
  const a = audio(), src = a.createMediaStreamSource(new MediaStream(stream.getAudioTracks()));
  const low = a.createBiquadFilter(), node = a.createScriptProcessor(4096, 1, 1);
  low.type = 'lowpass'; low.frequency.value = 5000; src.connect(low).connect(node); node.connect(a.destination);
  const step = Math.max(1, Math.round(a.sampleRate / RATE)), rate = a.sampleRate / step, state = newState();
  let buf = new Float32Array(0), phase = 0, secs = 0, next = FIRST;
  const me = live = { id, stop(text) {
    node.onaudioprocess = null; node.disconnect(); src.disconnect(); stream.getTracks().forEach(t => t.stop());
    if (live === me) live = null;
    $(id).textContent = LABEL[id]; $(id).classList.remove('on'); $('now').hidden = true; current = null; drawChords(); if (text) say(text);
  } };
  stream.getTracks().forEach(t => t.addEventListener('ended', () => { if (live === me) me.stop('Ο ήχος σταμάτησε.'); }));
  shown = null; $('out').hidden = true; $(id).textContent = 'Σταμάτα'; $(id).classList.add('on'); resetChords(); $('now').hidden = false; say('Ακούω… Ο τόνος θέλει περίπου 10 δευτερόλεπτα.');
  node.onaudioprocess = e => {
    const d = e.inputBuffer.getChannelData(0), part = []; let i = phase;
    for (; i < d.length; i += step) part.push(d[i]); phase = i - d.length;
    const joined = new Float32Array(buf.length + part.length); joined.set(buf); joined.set(part, buf.length); buf = joined; secs += part.length / rate;
    let fresh = false;
    while (buf.length >= 8192) { pushAudio(state, buf.subarray(0, 8192), rate); buf = buf.slice(4096); fresh = true; }
    if (fresh) showChord(liveChord(state, shown).sym, part.length / rate);
    if (secs >= next) {
      next += EVERY; const r = conclude(state, rate, false);
      if (r) show(r); else say('Δεν ακούω αρκετή μουσική. Δυνάμωσε ή πλησίασε.');
      if (r) say(`Ακούω ακόμα, ${Math.round(secs)} από ${SECONDS} δευτερόλεπτα. Η πρόταση μπορεί να αλλάξει.`);
    } else if (fresh) drawNotes(recentNotes(state));
    if (secs >= SECONDS) me.stop(shown ? 'Έτοιμο.' : 'Δεν άκουσα αρκετή μουσική. Δοκίμασε ξανά.');
  };
}
async function fromFile(file) {
  live?.stop(); say(`Αναλύω: ${file.name}`); $('out').hidden = $('heard').hidden = true; await new Promise(r => setTimeout(r, 40));
  try {
    const Off = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const b = await new Off(1, 1, RATE).decodeAudioData(await file.arrayBuffer()), x = new Float32Array(b.length);
    for (let c = 0; c < b.numberOfChannels; c++) { const d = b.getChannelData(c); for (let i = 0; i < x.length; i++) x[i] += d[i] / b.numberOfChannels; }
    const r = analyze(x, b.sampleRate, true);
    if (r) { show(r); resetChords(); for (const c of r.chords) log.add(c.sym, c.sec); drawChords(); say(file.name); } else say('Δεν βρήκα αρκετή μουσική σε αυτό το αρχείο.', true);
  } catch (e) { console.warn(e); say('Ο browser δεν μπορεί να διαβάσει αυτό το αρχείο. Δοκίμασε mp3, wav ή m4a.', true); }
}

/* ── Χειρισμός ── */
$('mic').onclick = () => live?.id === 'mic' ? live.stop('Σταμάτησα.') : fromMic();
$('tab').onclick = () => live?.id === 'tab' ? live.stop('Σταμάτησα.') : fromTab();
$('file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) fromFile(f); };
$('viewLast').onclick = () => setView('last'); $('viewAll').onclick = () => setView('all');
$('play').onclick = () => { if (shown) playChord(shown.best); };
$('tab').hidden = !navigator.mediaDevices?.getDisplayMedia || /Android|iPhone|iPad/i.test(navigator.userAgent);
