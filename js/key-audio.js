/* Εύρεση τόνου από ήχο: φάσμα -> φθόγγοι -> συγχορδίες -> Chord Oracle */
import { detectMode, TUNING_BY_TRADITION } from './chord-oracle.js';
import { SCALES } from './harmony-dictionary.js';
const N = 8192, HOP = 4096;
const NAMES = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
export const PARAMS = { stay: 0.35, bassW: 0.35, fitW: 0.9, tonW: 0.35, edge: 1.2, over: 2.5, soft: 2, clear: .3, clear2: .34, hij: -.2, sev: .1 };

const win = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
const cosT = new Float64Array(N / 2), sinT = new Float64Array(N / 2), rev = new Uint32Array(N);
for (let i = 0; i < N / 2; i++) { cosT[i] = Math.cos(2 * Math.PI * i / N); sinT[i] = Math.sin(2 * Math.PI * i / N); }
for (let i = 0, b = Math.log2(N); i < N; i++) { let r = 0; for (let k = 0; k < b; k++) if (i >> k & 1) r |= 1 << (b - 1 - k); rev[i] = r; }
const re = new Float64Array(N), im = new Float64Array(N), mag = new Float64Array(N / 2), cum = new Float64Array(N / 2 + 1), flo = new Float64Array(N / 2);
function spectrum(x, off) {
  for (let i = 0; i < N; i++) { re[rev[i]] = x[off + i] * win[i]; im[i] = 0; }
  for (let s = 2; s <= N; s <<= 1) {
    const h = s >> 1, st = N / s;
    for (let i = 0; i < N; i += s) for (let j = 0, k = 0; j < h; j++, k += st) {
      const a = i + j, b = a + h, tr = re[b] * cosT[k] + im[b] * sinT[k], ti = im[b] * cosT[k] - re[b] * sinT[k];
      re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
    }
  }
  for (let i = 0; i < N / 2; i++) mag[i] = Math.hypot(re[i], im[i]);
}
/** Κορυφές ενός πλαισίου: [ύψος σε ημιτόνια MIDI, ένταση] */
export function framePeaks(x, off, sr) {
  spectrum(x, off);
  const lo = Math.ceil(60 * N / sr), hi = Math.min(N / 2 - 2, Math.floor(2200 * N / sr)), out = [];
  let max = 0; for (let i = lo; i < hi; i++) if (mag[i] > max) max = mag[i];
  if (max < 0.05) return out;                       // σιωπή
  // τοπικό επίπεδο θορύβου: μέσος όρος γειτονικών συχνοτήτων, χωρίς τις κορυφές
  const R = 40; cum[0] = 0; for (let i = 0; i < N / 2; i++) cum[i + 1] = cum[i] + mag[i];
  for (let i = 0; i < N / 2; i++) { const a = Math.max(0, i - R), b = Math.min(N / 2, i + R + 1); flo[i] = (cum[b] - cum[a]) / (b - a); }
  for (let i = 0; i < N / 2; i++) cum[i + 1] = cum[i] + Math.min(mag[i], 2 * flo[i]);
  for (let i = lo; i < hi; i++) {
    const m = mag[i];
    const a0 = Math.max(0, i - R), b0 = Math.min(N / 2, i + R + 1), over = m / ((cum[b0] - cum[a0]) / (b0 - a0) + 1e-9);
    if (over > PARAMS.over && m > max * 0.02 && m > mag[i - 1] && m >= mag[i + 1]) {
      const a = Math.log(mag[i - 1] + 1e-9), b = Math.log(m), c = Math.log(mag[i + 1] + 1e-9);
      const f = (i + 0.5 * (a - c) / (a - 2 * b + c)) * sr / N;
      out.push([69 + 12 * Math.log2(f / 440), Math.sqrt(m / max) * Math.min(1, (over - PARAMS.over) / PARAMS.soft)]);
    }
  }
  return out;
}
const HARM = [[0, 1], [12, .6], [19.02, .4], [24, .3], [27.86, .2]];
function chromaOf(peaks, tune) {
  const c = new Float64Array(12), b = new Float64Array(12);
  for (const [p, w] of peaks) {
    for (const [h, g] of HARM) {
      const q = p - tune - h; if (q < 33) break;
      const n = Math.round(q), d = q - n; c[((n % 12) + 12) % 12] += w * g * Math.exp(-d * d * 12);
    }
    const q = p - tune; if (q < 57) b[((Math.round(q) % 12) + 12) % 12] += w;
  }
  norm(c); norm(b); return { c, b };
}
function norm(v) { let s = 0; for (const x of v) s += x * x; s = Math.sqrt(s); if (s) for (let i = 0; i < v.length; i++) v[i] /= s; }
const TPL = [];
for (let r = 0; r < 12; r++) for (const q of ['', 'm']) {
  const t = new Float64Array(12).fill(0.08); t[r] = 1; t[(r + (q ? 3 : 4)) % 12] = .85; t[(r + 7) % 12] = .85; norm(t);
  TPL.push({ r, q, t, sym: NAMES[r] + q });
}
function corr(a, b) {
  let ma = 0, mb = 0; for (let i = 0; i < 12; i++) { ma += a[i] / 12; mb += b[i] / 12; }
  let n = 0, x = 0, y = 0; for (let i = 0; i < 12; i++) { const u = a[i] - ma, v = b[i] - mb; n += u * v; x += u * u; y += v * v; }
  return x && y ? n / Math.sqrt(x * y) : 0;
}
export function newState() { return { peaks: [] }; }
export function pushAudio(state, x, sr) { for (let o = 0; o + N <= x.length; o += HOP) state.peaks.push(framePeaks(x, o, sr)); }

/** whole=true: ολόκληρο τραγούδι, άρα η πρώτη/τελευταία συγχορδία μετράει */
export function conclude(state, sr, whole = true) {
  const fr = state.peaks.filter(p => p.length > 2);
  if (fr.length < 25) return null;
  let sx = 0, sy = 0;
  for (const f of fr) for (const [p, w] of f) if (p > 50) { sx += w * Math.cos(2 * Math.PI * p); sy += w * Math.sin(2 * Math.PI * p); }
  const tune = Math.atan2(sy, sx) / (2 * Math.PI);
  const ch = fr.map(f => chromaOf(f, tune)), avg = new Float64Array(12), bass = new Float64Array(12);
  for (const { c, b } of ch) for (let i = 0; i < 12; i++) { avg[i] += c[i]; bass[i] += b[i]; }
  norm(avg); norm(bass);
  // Viterbi: η συγχορδία μένει ίδια εκτός αν υπάρχει λόγος να αλλάξει
  let prev = new Float64Array(24); const back = [];
  for (const { c, b } of ch) {
    let bi = 0; for (let i = 1; i < 24; i++) if (prev[i] > prev[bi]) bi = i;
    const cur = new Float64Array(24), bk = new Uint8Array(24);
    TPL.forEach((T, i) => {
      let e = PARAMS.bassW * b[T.r]; for (let k = 0; k < 12; k++) e += c[k] * T.t[k];
      const jump = prev[bi] - PARAMS.stay;
      if (prev[i] >= jump) { cur[i] = prev[i] + e; bk[i] = i; } else { cur[i] = jump + e; bk[i] = bi; }
    });
    back.push(bk); prev = cur;
  }
  let s = 0; for (let i = 1; i < 24; i++) if (prev[i] > prev[s]) s = i;
  const path = []; for (let t = back.length - 1; t >= 0; t--) { path.push(s); s = back[t][s]; } path.reverse();
  const segs = []; path.forEach(i => { const l = segs[segs.length - 1]; if (l && l.i === i) l.n++; else segs.push({ i, n: 1 }); });
  const dt = HOP / sr, merged = [];
  for (const g of segs) if (g.n * dt >= 0.5) { const l = merged[merged.length - 1]; if (l && l.i === g.i) l.n += g.n; else merged.push({ ...g }); }
  if (!merged.length) return null;
  // μια συγχορδία που κρατά πολύ μετράει περισσότερο (μία φορά ανά ~2 s)
  const syms = merged.flatMap(g => Array(Math.min(4, Math.max(1, Math.round(g.n * dt / 2)))).fill(TPL[g.i].sym));
  const old = TUNING_BY_TRADITION.greek.edgeBonus;
  let hits; try { TUNING_BY_TRADITION.greek.edgeBonus = whole ? PARAMS.edge : 0; hits = detectMode(syms, { topN: 40, traditions: ['greek', 'western'], accidentals: undefined }); }
  finally { TUNING_BY_TRADITION.greek.edgeBonus = old; }
  if (!hits.length) return null;
  const top = hits[0].score;
  const res = hits.map(h => {
    const iv = SCALES[h.scaleId].intervals, t = new Float64Array(12);
    iv.forEach((x, d) => { t[(h.tonic + x) % 12] = [1, .5, .65, .6, .85, .5, .5][d]; });
    const fit = corr(avg, t);
    return { ...h, total: h.score / top + PARAMS.fitW * fit + PARAMS.tonW * bass[h.tonic], fit };
  }).sort((a, b) => b.total - a.total);
  // Ματζόρε ή χιτζάζ; Έχουν ίδια τονική συγχορδία, διαφέρουν στη 2η και στην 6η.
  const deg = k => avg[(res[0].tonic + k) % 12], hijazness = deg(1) - deg(2) + deg(8) - deg(9);
  if (/^(ionian|mixolydian|lydian|double_harmonic)$/.test(res[0].scaleId) && hijazness > PARAMS.hij) {
    const i = res.findIndex(h => h.tonic === res[0].tonic && h.scaleId === 'phrygian_dominant');
    if (i > 0) { const [h] = res.splice(i, 1); res.unshift({ ...h, total: res[0].total }); }
  }
  // Χιτζάζ ή Χιτζασκιάρ; Διαφέρουν μόνο στην 7η.
  if (/^(phrygian_dominant|double_harmonic)$/.test(res[0].scaleId)) {
    const want = deg(11) - deg(10) > PARAMS.sev ? 'double_harmonic' : 'phrygian_dominant';
    const i = res.findIndex(h => h.tonic === res[0].tonic && h.scaleId === want);
    if (i > 0) { const [h] = res.splice(i, 1); res.unshift({ ...h, total: res[0].total }); }
  }
  const best = res[0], rival = res.find(r => r.tonic !== best.tonic);
  const margin = rival ? best.total - rival.total : 1;
  // το ιδίωμα μέσα στην ίδια τονική
  const T = 0.09, W = res.map(r => Math.exp((r.total - best.total) / T)), S = W.reduce((a, b) => a + b, 0);
  // καθαρότητα: πόσο ξεχωρίζουν οι νότες μεταξύ τους (θόρυβος = όλες ίσες)
  const clarity = Math.max(...avg) - Math.min(...avg);
  const level = clarity < PARAMS.clear || margin < .07 ? 'lo' : clarity < PARAMS.clear2 || margin < .2 ? "mid" : "hi";
  return { best, margin, clarity, level, hijazness, all: res, list: res.slice(0, 4).map((r, i) => ({ ...r, share: W[i] / S })), chords: merged.map(g => ({ sym: TPL[g.i].sym, sec: g.n * dt })), cents: Math.round(tune * 100), chroma: Array.from(avg), seconds: fr.length * dt };
}
export function analyze(x, sr, whole = true) { const st = newState(); pushAudio(st, x, sr); return conclude(st, sr, whole); }

/** Οι φθόγγοι των τελευταίων δευτερολέπτων, για τη ζωντανή ένδειξη */
export function recentNotes(state, frames = 8) {
  const out = new Float64Array(12);
  for (const f of state.peaks.slice(-frames)) { const { c } = chromaOf(f, 0); for (let i = 0; i < 12; i++) out[i] += c[i]; }
  norm(out); return Array.from(out);
}

/**
 * Η συγχορδία που ακούγεται ΤΩΡΑ. Καλείται μετά από κάθε pushAudio.
 * Κρατά την προηγούμενη ώσπου μια άλλη να υπερισχύσει καθαρά, για να μην τρεμοπαίζει.
 * known: το τελευταίο αποτέλεσμα της conclude (κούρδισμα), αν υπάρχει.
 * Επιστρέφει { sym, since } ή { sym: null } όταν δεν ακούγεται καθαρή συγχορδία.
 */
export function liveChord(state, known = null) {
  const L = state.live ??= { at: 0, score: new Float64Array(24), quiet: 0, sym: null, i: -1 };
  const tune = known ? known.cents / 100 : 0;
  for (; L.at < state.peaks.length; L.at++) {
    const f = state.peaks[L.at];
    if (f.length < 3) { if (++L.quiet > 3) { L.sym = null; L.i = -1; L.score.fill(0); } continue; }
    L.quiet = 0;
    const { c, b } = chromaOf(f, tune);
    let top = 0;
    TPL.forEach((T, i) => {
      let e = PARAMS.bassW * b[T.r]; for (let k = 0; k < 12; k++) e += c[k] * T.t[k];
      L.score[i] = L.score[i] * LIVE.keep + e * (1 - LIVE.keep);
      if (L.score[i] > L.score[top]) top = i;
    });
    if (top !== L.i && (L.i < 0 || L.score[top] > L.score[L.i] + LIVE.lead)) { L.i = top; }
    L.sym = L.score[L.i] > LIVE.min ? TPL[L.i].sym : null;
  }
  return { sym: L.sym };
}
export const LIVE = { keep: .7, lead: .02, min: .35 };

/**
 * Ημερολόγιο συγχορδιών: τι ακούστηκε, με τη σειρά και συνολικά.
 * add(sym, sec): η συγχορδία sym (ή null) κράτησε άλλα sec δευτερόλεπτα.
 */
export function newChordLog() {
  const segs = [];
  const solid = () => {                       // χωρίς στιγμιαία λάθη, ενωμένες οι ίδιες στη σειρά
    const out = [];
    segs.forEach((g, i) => {
      if (!g.sym || (g.sec < .5 && i < segs.length - 1)) return;
      const l = out[out.length - 1]; if (l && l.sym === g.sym) l.sec += g.sec; else out.push({ ...g });
    });
    return out;
  };
  return {
    add(sym, sec) { const l = segs[segs.length - 1]; if (l && l.sym === sym) l.sec += sec; else segs.push({ sym, sec }); },
    /** Οι τελευταίες n, από την παλιότερη στην πιο πρόσφατη */
    last(n = 8) { return solid().slice(-n).map(g => g.sym); },
    /** Κάθε συγχορδία μία φορά, με τη σειρά που πρωτοακούστηκε */
    all() {
      const sum = new Map(), now = segs.length ? segs[segs.length - 1].sym : null;
      for (const g of solid()) sum.set(g.sym, (sum.get(g.sym) || 0) + g.sec);
      return [...sum].filter(([c, t]) => t >= 1 || c === now).map(([c]) => c);
    }
  };
}
