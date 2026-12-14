// Mel spectrogram from raw audio samples, written from scratch.
//
//   samples ──frames of 1024──▶ Hann window ──FFT──▶ power per frequency bin
//           ──mel filter bank──▶ 80 bands ──log (dB)──▶ 0..1 per pixel
//
// The mel scale squeezes high frequencies together, roughly like our ears do,
// and it is the same input that bird-ID models such as BirdNET look at.
// Pure functions, no DOM, so they can be tested in Node.

// In-place iterative radix-2 FFT. re and im are Float64Arrays whose length is
// a power of two. Cooley-Tukey: reorder by bit reversal, then combine
// butterflies of size 2, 4, 8 ... n.
export function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const step = (-2 * Math.PI) / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < half; k++) {
        const cos = Math.cos(step * k);
        const sin = Math.sin(step * k);
        const a = start + k;
        const b = a + half;
        const tr = re[b] * cos - im[b] * sin;
        const ti = re[b] * sin + im[b] * cos;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
      }
    }
  }
}

export const hzToMel = (hz) => 2595 * Math.log10(1 + hz / 700);
export const melToHz = (mel) => 700 * (10 ** (mel / 2595) - 1);

// Triangular filters spaced evenly on the mel scale. Returns one array of
// [bin, weight] pairs per band.
export function melFilterBank(fftSize, sampleRate, bands, minHz, maxHz) {
  const lo = hzToMel(minHz);
  const hi = hzToMel(maxHz);
  const edges = Array.from({ length: bands + 2 }, (_, i) =>
    (melToHz(lo + ((hi - lo) * i) / (bands + 1)) * fftSize) / sampleRate);
  const filters = [];
  for (let b = 0; b < bands; b++) {
    const [left, centre, right] = [edges[b], edges[b + 1], edges[b + 2]];
    const weights = [];
    for (let bin = Math.floor(left); bin <= Math.ceil(right); bin++) {
      const w = bin < centre ? (bin - left) / (centre - left) : (right - bin) / (right - centre);
      if (w > 0) weights.push([bin, w]);
    }
    // Very narrow low bands can fall between two bins: use the nearest one.
    if (weights.length === 0) weights.push([Math.round(centre), 1]);
    filters.push(weights);
  }
  return filters;
}

// Returns { frames, bands, values } where values[frame * bands + band] is the
// loudness in 0..1 (0 = `floorDb` below the loudest point, 1 = loudest).
// Band 0 is the lowest frequency.
export function melSpectrogram(samples, sampleRate, {
  fftSize = 1024, hop = 256, bands = 80, minHz = 150, maxHz = 11000, floorDb = 70,
} = {}) {
  const frames = Math.max(1, Math.floor((samples.length - fftSize) / hop) + 1);
  const window = Float64Array.from({ length: fftSize },
    (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (fftSize - 1)));
  const filters = melFilterBank(fftSize, sampleRate, bands, minHz, Math.min(maxHz, sampleRate / 2));
  const values = new Float32Array(frames * bands);
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  let maxDb = -Infinity;

  for (let f = 0; f < frames; f++) {
    const offset = f * hop;
    for (let i = 0; i < fftSize; i++) {
      re[i] = (samples[offset + i] || 0) * window[i];
      im[i] = 0;
    }
    fft(re, im);
    for (let b = 0; b < bands; b++) {
      let energy = 1e-12;
      for (const [bin, w] of filters[b]) energy += w * (re[bin] ** 2 + im[bin] ** 2);
      const db = 10 * Math.log10(energy);
      values[f * bands + b] = db;
      if (db > maxDb) maxDb = db;
    }
  }
  for (let i = 0; i < values.length; i++) {
    values[i] = Math.min(1, Math.max(0, 1 - (maxDb - values[i]) / floorDb));
  }
  return { frames, bands, values };
}

// A "magma"-like colour map: black → purple → orange → pale yellow.
const STOPS = [
  [0.0, [8, 6, 20]],
  [0.3, [74, 16, 104]],
  [0.55, [181, 54, 122]],
  [0.78, [251, 136, 97]],
  [1.0, [252, 245, 190]],
];

export function colour(t) {
  for (let i = 1; i < STOPS.length; i++) {
    const [t1, c1] = STOPS[i];
    if (t <= t1) {
      const [t0, c0] = STOPS[i - 1];
      const k = (t - t0) / (t1 - t0);
      return c0.map((c, j) => Math.round(c + (c1[j] - c) * k));
    }
  }
  return STOPS[STOPS.length - 1][1];
}
