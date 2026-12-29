type Degrees = { good: number; normal: number; bad: number; very_bad: number };

function mean(arr: number[]) {
  if (!arr.length) return 0;
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

function std(arr: number[]) {
  if (!arr.length) return 0;
  const m = mean(arr);
  const v = arr.reduce((s, x) => s + (x - m) * (x - m), 0) / arr.length;
  return Math.sqrt(v);
}

function clamp(v: number, a = 0, b = 1) {
  return Math.max(a, Math.min(b, v));
}

// Triangular membership helper
function tri(x: number, a: number, b: number, c: number) {
  if (x <= a || x >= c) return 0;
  if (x === b) return 1;
  if (x > a && x < b) return (x - a) / (b - a || 1);
  return (c - x) / (c - b || 1);
}

// Classify predicted value into fuzzy categories using historic distribution
export function classifyFuzzy(predicted: number, history: number[]) {
  // If no history, use basic thresholds
  if (!history || history.length === 0) {
    const degrees: Degrees = { good: 0, normal: 0, bad: 0, very_bad: 0 };
    // fallback: everything normal
    degrees.normal = 1;
    return { label: "normal", degrees };
  }

  const m = mean(history);
  const s = std(history) || 1;

  // define fuzzy support using mean and std
  // good: centered at mean, narrow (±0.5*s)
  const a_good = m - 1.5 * s;
  const b_good = m;
  const c_good = m + 1.5 * s;

  // normal: wider than baik
  const a_normal = m - 3 * s;
  const b_normal = m;
  const c_normal = m + 3 * s;

  // bad: values far from mean (either side)
  // We'll treat bad left/right combined using absolute distance
  const dist = Math.abs(predicted - m);

  // very bad: extreme deviations > 3*s
  const veryBadDegree = clamp((dist - 3 * s) / (4 * s || 1));

  const goodDeg = tri(predicted, a_good, b_good, c_good);
  const normalDeg = tri(predicted, a_normal, b_normal, c_normal);
  const badDeg = clamp(Math.max(0, 1 - normalDeg));

  const degrees: Degrees = {
    good: Number(goodDeg),
    normal: Number(normalDeg),
    bad: Number(badDeg),
    very_bad: Number(veryBadDegree),
  };

  // pick the highest degree label
  const entries = Object.entries(degrees) as [keyof Degrees, number][];
  entries.sort((a, b) => b[1] - a[1]);
  const best = entries[0];

  return { label: best[0].replace(/_/g, " "), degrees };
}

export default classifyFuzzy;
