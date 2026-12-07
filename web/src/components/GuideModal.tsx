export interface GuideModalProps {
  open: boolean;
  onClose: () => void;
}

const SHORTCUTS: readonly { key: string; desc: string }[] = [
  { key: 'Space', desc: 'Play / Pause Market Replay (auto-starts from beginning at full view)' },
  { key: '← / →', desc: 'Step 1 bar backward / forward while Replay is paused' },
  { key: '1 / 2 / 3', desc: 'Switch strategy: MA Crossover / RSI Reversion / Bollinger Breakout' },
  { key: 'H', desc: 'Toggle Candlestick Chart ↔ 2D Optimization Heatmap' },
  { key: 'E', desc: 'Toggle compute engine: C++20 (WASM) ↔ Pure JS' },
  { key: '?', desc: 'Open or close this Guide & Shortcuts panel' },
  { key: 'Esc', desc: 'Close modal or exit Replay back to full dataset' },
];

export function GuideModal({ open, onClose }: GuideModalProps) {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="ChronoTape Quick Guide"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#090a0d]/80 p-4 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl border border-[#2c3240] bg-[#101217] font-mono text-[#e5e7eb] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#1e222b] bg-[#151820] px-4 py-2.5">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-4 w-4 items-center justify-center border border-amber-500/60 bg-amber-500/15 text-[9px] font-bold text-amber-400">
              ?
            </span>
            <span className="text-xs font-semibold tracking-[0.14em]">
              CHRONOTAPE · QUICK GUIDE &amp; SHORTCUTS
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="border border-[#2c3240] bg-[#090a0d] px-2 py-0.5 text-[10px] text-[#8b93a6] transition-colors hover:border-amber-500/50 hover:text-[#e5e7eb]"
          >
            ESC
          </button>
        </div>

        {/* Plain-Language Overview */}
        <div className="space-y-4 p-4 text-xs leading-relaxed">
          <div className="space-y-1.5 border-b border-[#1e222b] pb-3.5">
            <div className="text-[10px] font-semibold tracking-[0.12em] text-amber-400">
              WHAT DOES THIS APP DO?
            </div>
            <p className="font-sans text-[13px] text-[#d1d5db]">
              ChronoTape simulates automated buy/sell rules on historical price bars inside your
              browser — answering{' '}
              <span className="text-amber-300">
                &ldquo;If I started with $10,000, how much would this rule make or lose after fees
                and slippage?&rdquo;
              </span>
            </p>
            <p className="font-sans text-[12px] text-[#9aa3b5]">
              All math runs locally in a dual-target <strong className="text-[#e5e7eb]">C++20 WebAssembly</strong>{' '}
              Web Worker and can be switched live to a mathematically identical{' '}
              <strong className="text-sky-300">Pure JS</strong> engine (
              <code className="font-mono text-[11px] text-[#cbd5e1]">≤ 1e-6</code> parity) to
              compare raw compute latency.
            </p>
          </div>

          {/* 15-Second Try-It Steps */}
          <div className="space-y-1.5 border-b border-[#1e222b] pb-3.5">
            <div className="text-[10px] font-semibold tracking-[0.12em] text-amber-400">
              TRY IT IN 15 SECONDS
            </div>
            <ol className="space-y-1 font-sans text-[12px] text-[#cbd5e1]">
              <li>
                <span className="font-mono text-amber-400">1.</span> Drag any slider on the left —
                green <span className="font-mono text-emerald-400">BUY</span> / red{' '}
                <span className="font-mono text-rose-400">SELL</span> markers and KPIs recalculate
                in milliseconds.
              </li>
              <li>
                <span className="font-mono text-amber-400">2.</span> Open{' '}
                <span className="font-mono text-amber-300">HEATMAP</span> (
                <kbd className="border border-[#2c3240] bg-[#151820] px-1 font-mono text-[10px] text-amber-300">
                  H
                </kbd>
                ) to sweep 400 parameter combinations at once, then click any green/amber cell to
                apply it.
              </li>
              <li>
                <span className="font-mono text-amber-400">3.</span> Click{' '}
                <span className="font-mono text-amber-300">100K BENCH</span> and toggle{' '}
                <span className="font-mono text-amber-300">C++ WASM</span> ↔{' '}
                <span className="font-mono text-sky-300">PURE JS</span> (
                <kbd className="border border-[#2c3240] bg-[#151820] px-1 font-mono text-[10px] text-amber-300">
                  E
                </kbd>
                ) to inspect the live speedup sparkline.
              </li>
              <li>
                <span className="font-mono text-amber-400">4.</span> Press{' '}
                <kbd className="border border-[#2c3240] bg-[#151820] px-1 font-mono text-[10px] text-amber-300">
                  Space
                </kbd>{' '}
                to watch Market Replay step through historical bars at{' '}
                <span className="font-mono text-[#e5e7eb]">1x–100x</span>.
              </li>
            </ol>
          </div>

          {/* Keyboard Shortcuts Table */}
          <div>
            <div className="mb-2 text-[10px] font-semibold tracking-[0.12em] text-amber-400">
              KEYBOARD SHORTCUTS
            </div>
            <div className="divide-y divide-[#1a1e27] border border-[#1e222b] bg-[#090a0d]">
              {SHORTCUTS.map((item) => (
                <div
                  key={item.key}
                  className="flex items-center justify-between gap-4 px-3 py-1.5 text-[11px]"
                >
                  <kbd className="shrink-0 border border-[#2c3240] bg-[#151820] px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                    {item.key}
                  </kbd>
                  <span className="text-right font-sans text-[12px] text-[#9aa3b5]">
                    {item.desc}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
