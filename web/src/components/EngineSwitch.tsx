import type { EngineMode } from '../types/engine';

export interface LatencySample {
  mode: EngineMode;
  ms: number;
}

export interface EngineSwitchProps {
  mode: EngineMode;
  wasmVersion: string;
  disabled?: boolean;
  history: LatencySample[];
  lastWasmMs: number | null;
  lastJsMs: number | null;
  onChangeMode: (mode: EngineMode) => void;
}

function formatMs(ms: number): string {
  if (ms < 0.05) return '<0.1ms';
  if (ms >= 100) return `${ms.toFixed(0)}ms`;
  if (ms >= 10) return `${ms.toFixed(1)}ms`;
  return `${ms.toFixed(2)}ms`;
}

export function EngineSwitch({
  mode,
  wasmVersion,
  disabled = false,
  history,
  lastWasmMs,
  lastJsMs,
  onChangeMode,
}: EngineSwitchProps) {
  const speedup =
    lastWasmMs !== null && lastJsMs !== null && lastWasmMs > 0.0001
      ? lastJsMs / lastWasmMs
      : null;

  const sparkW = 68;
  const sparkH = 18;
  const maxVal = history.reduce((acc, s) => Math.max(acc, s.ms), 0.1);

  return (
    <div className="flex items-center gap-2 font-mono text-[10px]">
      {/* Live Latency Sparkline (WASM = Amber, JS = Sky) */}
      {history.length > 0 && (
        <div
          className="hidden items-center gap-1.5 border border-[#1e222b] bg-[#090a0d] px-2 py-0.5 lg:flex"
          title="Live execution latency history (amber: C++ WASM, cyan: Pure JS)"
        >
          <svg
            width={sparkW}
            height={sparkH}
            viewBox={`0 0 ${sparkW} ${sparkH}`}
            className="block overflow-visible"
            aria-label="Compute latency sparkline"
          >
            {history.map((sample, idx) => {
              const barW = Math.max(2, Math.floor((sparkW - 2) / Math.max(history.length, 12)));
              const gap = 1;
              const x = idx * (barW + gap);
              if (x + barW > sparkW) return null;
              const h = Math.max(2, Math.round((sample.ms / maxVal) * (sparkH - 2)));
              const y = sparkH - h;
              const fill = sample.mode === 'wasm' ? '#f59e0b' : '#38bdf8';
              return (
                <rect
                  key={idx}
                  x={x}
                  y={y}
                  width={barW}
                  height={h}
                  fill={fill}
                  opacity={idx === history.length - 1 ? 1 : 0.7}
                />
              );
            })}
          </svg>

          {speedup !== null ? (
            <span className="whitespace-nowrap text-[10px] text-[#9aa3b5]">
              <span className="text-amber-400">{formatMs(lastWasmMs!)}</span>
              <span className="mx-1 text-[#555d70]">vs</span>
              <span className="text-sky-400">{formatMs(lastJsMs!)}</span>
              <span className="ml-1.5 border border-amber-500/40 bg-amber-500/12 px-1 py-0 text-[9px] font-semibold text-amber-300">
                {speedup >= 1 ? `${speedup.toFixed(1)}×` : `${(1 / speedup).toFixed(1)}× JS`}
              </span>
            </span>
          ) : (
            <span className="whitespace-nowrap text-[10px] text-[#737c91]">
              {mode === 'wasm' && lastWasmMs !== null
                ? `WASM ${formatMs(lastWasmMs)}`
                : mode === 'js' && lastJsMs !== null
                  ? `JS ${formatMs(lastJsMs)}`
                  : 'READY'}
            </span>
          )}
        </div>
      )}

      {/* Segmented Compute Engine Switch */}
      <div
        className="flex items-center border border-[#1e222b] bg-[#090a0d] tracking-wider"
        title="Switch compute backend live to compare identical math in C++20 WebAssembly vs Pure JavaScript"
      >
        <button
          type="button"
          disabled={disabled}
          onClick={() => onChangeMode('wasm')}
          className={`flex items-center gap-1.5 px-2 py-0.5 transition-colors disabled:opacity-50 ${
            mode === 'wasm'
              ? 'bg-amber-500/18 font-semibold text-amber-300'
              : 'text-[#8b93a6] hover:text-[#e5e7eb]'
          }`}
        >
          <span
            className={`h-1.5 w-1.5 ${mode === 'wasm' ? 'bg-amber-400' : 'bg-[#363e52]'}`}
          />
          <span>C++ WASM{wasmVersion ? ` v${wasmVersion}` : ''}</span>
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => onChangeMode('js')}
          className={`flex items-center gap-1.5 border-l border-[#1e222b] px-2 py-0.5 transition-colors disabled:opacity-50 ${
            mode === 'js'
              ? 'bg-sky-500/18 font-semibold text-sky-300'
              : 'text-[#8b93a6] hover:text-[#e5e7eb]'
          }`}
        >
          <span className={`h-1.5 w-1.5 ${mode === 'js' ? 'bg-sky-400' : 'bg-[#363e52]'}`} />
          <span>PURE JS</span>
        </button>
      </div>
    </div>
  );
}
