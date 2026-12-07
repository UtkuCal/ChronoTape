/**
 * Deterministically generates a realistic multi-regime synthetic OHLCV CSV string
 * for benchmarking C++20 WebAssembly vs Pure JS at scale (e.g. 100,000 bars).
 */
export function generateSyntheticBenchmarkCsv(barCount: number): string {
  const lines = new Array<string>(barCount + 1);
  lines[0] = 'timestamp,open,high,low,close,volume';

  const startTs = 1704067200; // 2024-01-01 00:00:00 UTC
  const stepSec = 60; // 1-minute bars

  // Deterministic LCG PRNG for reproducible benchmark waves
  let seed = 0x5f3759df;
  const nextRand = (): number => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  let price = 42000.0;
  for (let i = 0; i < barCount; i++) {
    const t = i;
    const regimeWave =
      18.0 * Math.sin(t * 0.00075) +
      9.5 * Math.cos(t * 0.0031) +
      4.2 * Math.sin(t * 0.019);
    const noise = (nextRand() - 0.5) * 42.0;
    const open = price;
    const close = Math.max(2500.0, open + regimeWave + noise);
    const wickUp = 6.0 + nextRand() * 26.0;
    const wickDown = 6.0 + nextRand() * 26.0;
    const high = Math.max(open, close) + wickUp;
    const low = Math.max(1000.0, Math.min(open, close) - wickDown);
    const volume = 20.0 + nextRand() * 480.0;

    lines[i + 1] = `${startTs + i * stepSec},${open.toFixed(2)},${high.toFixed(2)},${low.toFixed(2)},${close.toFixed(2)},${volume.toFixed(2)}`;
    price = close;
  }

  return lines.join('\n');
}
