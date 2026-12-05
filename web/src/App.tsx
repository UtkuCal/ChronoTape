import { useEffect, useState } from 'react';

import { WasmEngineClient } from './engines/wasmClient';
import {
  DEFAULT_STRATEGY_CONFIG,
  exitReasonLabel,
  type BacktestResponse,
  type DatasetMeta,
} from './types/engine';

export default function App() {
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [engineVersion, setEngineVersion] = useState<string>('');
  const [meta, setMeta] = useState<DatasetMeta | null>(null);
  const [result, setResult] = useState<BacktestResponse | null>(null);

  useEffect(() => {
    let cancelled = false;
    const client = new WasmEngineClient();

    async function bootstrap() {
      try {
        const { version } = await client.init();
        if (cancelled) return;
        setEngineVersion(version);

        const resp = await fetch('./samples/btc_usdt_1h.csv');
        if (!resp.ok) {
          throw new Error(`Failed to fetch sample dataset (${resp.status})`);
        }
        const csvText = await resp.text();
        const loaded = await client.loadCsv(csvText);
        if (cancelled) return;
        setMeta(loaded.meta);

        const bt = await client.runBacktest(DEFAULT_STRATEGY_CONFIG);
        if (cancelled) return;
        setResult(bt);
        setStatus('ready');
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
          setStatus('error');
        }
      }
    }

    void bootstrap();
    return () => {
      cancelled = true;
      client.dispose();
    };
  }, []);

  const m = result?.metrics;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800/80 bg-slate-900/60 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-3">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/15 font-mono text-sm font-bold text-emerald-400 ring-1 ring-emerald-500/30">
              CT
            </span>
            <div>
              <h1 className="text-lg font-semibold tracking-tight">ChronoTape</h1>
              <p className="text-xs text-slate-400">
                C++20 / WebAssembly Backtesting &amp; Market Replay Studio
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs font-mono">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 ring-1 ${
                status === 'ready'
                  ? 'bg-emerald-500/10 text-emerald-300 ring-emerald-500/30'
                  : status === 'error'
                    ? 'bg-rose-500/10 text-rose-300 ring-rose-500/30'
                    : 'bg-amber-500/10 text-amber-300 ring-amber-500/30'
              }`}
            >
              <span className="h-1.5 w-1.5 rounded-full bg-current" />
              {status === 'ready'
                ? `WASM Core v${engineVersion}`
                : status === 'error'
                  ? 'WASM Error'
                  : 'Initializing WASM...'}
            </span>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-6 py-8">
        {status === 'error' && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-950/30 p-4 font-mono text-sm text-rose-200">
            {error}
          </div>
        )}

        {status === 'loading' && (
          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-8 text-center text-sm text-slate-400">
            Loading C++20 WebAssembly engine and sample BTC/USDT dataset in Web Worker...
          </div>
        )}

        {status === 'ready' && meta && m && result && (
          <>
            <section className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <MetricCard
                label="Final Equity"
                value={`$${m.finalEquity.toLocaleString(undefined, { maximumFractionDigits: 2 })}`}
                sub={`Net ${m.netReturnPct >= 0 ? '+' : ''}${m.netReturnPct.toFixed(2)}%`}
                accent={m.netReturnPct >= 0 ? 'emerald' : 'rose'}
              />
              <MetricCard
                label="Max Drawdown"
                value={`-${m.maxDrawdownPct.toFixed(2)}%`}
                sub={`Sharpe ${m.sharpeRatio.toFixed(2)}`}
                accent="slate"
              />
              <MetricCard
                label="Win Rate"
                value={`${m.winRatePct.toFixed(1)}%`}
                sub={`${m.totalTrades} trades · PF ${m.profitFactor.toFixed(2)}`}
                accent="slate"
              />
              <MetricCard
                label="C++ WASM Latency"
                value={`${m.computeTimeMs.toFixed(3)} ms`}
                sub={`${meta.barCount.toLocaleString()} bars · parse ${meta.parseTimeMs.toFixed(2)} ms`}
                accent="cyan"
              />
            </section>

            <section className="rounded-xl border border-slate-800 bg-slate-900/50 p-5">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-200">
                  Executed Trades — MA Crossover (14 / 50)
                </h2>
                <span className="font-mono text-xs text-slate-400">
                  SoA Heap: {(meta.memoryBytes / 1024).toFixed(1)} KB
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left font-mono text-xs">
                  <thead className="border-b border-slate-800 text-slate-400">
                    <tr>
                      <th className="py-2 pr-4">#</th>
                      <th className="py-2 pr-4">Entry Bar</th>
                      <th className="py-2 pr-4">Exit Bar</th>
                      <th className="py-2 pr-4">Entry Price</th>
                      <th className="py-2 pr-4">Exit Price</th>
                      <th className="py-2 pr-4">PnL</th>
                      <th className="py-2 pr-4">Return</th>
                      <th className="py-2">Exit Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {result.trades.map((tr, idx) => (
                      <tr key={idx} className="hover:bg-slate-800/30">
                        <td className="py-2 pr-4 text-slate-500">{idx + 1}</td>
                        <td className="py-2 pr-4">{tr.entryIndex}</td>
                        <td className="py-2 pr-4">{tr.exitIndex}</td>
                        <td className="py-2 pr-4">${tr.entryPrice.toFixed(2)}</td>
                        <td className="py-2 pr-4">${tr.exitPrice.toFixed(2)}</td>
                        <td
                          className={`py-2 pr-4 ${tr.pnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}
                        >
                          {tr.pnl >= 0 ? '+' : ''}${tr.pnl.toFixed(2)}
                        </td>
                        <td
                          className={`py-2 pr-4 ${tr.returnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}
                        >
                          {tr.returnPct >= 0 ? '+' : ''}
                          {tr.returnPct.toFixed(2)}%
                        </td>
                        <td className="py-2 text-slate-300">{exitReasonLabel(tr.exitReason)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}
      </main>
    </div>
  );
}

function MetricCard({
  label,
  value,
  sub,
  accent,
}: {
  label: string;
  value: string;
  sub: string;
  accent: 'emerald' | 'rose' | 'cyan' | 'slate';
}) {
  const valueClass =
    accent === 'emerald'
      ? 'text-emerald-400'
      : accent === 'rose'
        ? 'text-rose-400'
        : accent === 'cyan'
          ? 'text-cyan-400'
          : 'text-slate-100';

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
      <div className="text-xs font-medium text-slate-400">{label}</div>
      <div className={`mt-1 font-mono text-2xl font-semibold ${valueClass}`}>{value}</div>
      <div className="mt-1 font-mono text-xs text-slate-500">{sub}</div>
    </div>
  );
}
