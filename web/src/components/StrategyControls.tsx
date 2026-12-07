import {
  DEFAULT_STRATEGY_CONFIG,
  type StrategyConfig,
  type StrategyType,
} from '../types/engine';

export interface StrategyControlsProps {
  config: StrategyConfig;
  disabled?: boolean;
  onChange: (next: StrategyConfig) => void;
}

const STRATEGY_TABS: readonly { id: StrategyType; label: string; desc: string }[] = [
  { id: 'ma_crossover', label: 'MA CROSS', desc: 'Fast / Slow SMA crossover' },
  { id: 'rsi_reversion', label: 'RSI REV', desc: 'Wilder RSI mean reversion' },
  { id: 'bollinger_breakout', label: 'BB BREAK', desc: 'Bollinger Band breakout' },
];

function defaultsForStrategy(type: StrategyType, current: StrategyConfig): StrategyConfig {
  const base: StrategyConfig = {
    ...DEFAULT_STRATEGY_CONFIG,
    type,
    initialCapital: current.initialCapital,
    commissionRate: current.commissionRate,
    slippageRate: current.slippageRate,
    stopLossPct: current.stopLossPct,
    takeProfitPct: current.takeProfitPct,
  };

  if (type === 'rsi_reversion') {
    return { ...base, fastPeriod: 14, thresholdLow: 30, thresholdHigh: 70 };
  }
  if (type === 'bollinger_breakout') {
    return { ...base, fastPeriod: 20, bbStdDev: 2.0 };
  }
  return { ...base, fastPeriod: 14, slowPeriod: 50 };
}

export function StrategyControls({ config, disabled = false, onChange }: StrategyControlsProps) {
  const update = (patch: Partial<StrategyConfig>) => {
    const next: StrategyConfig = { ...config, ...patch };

    // Keep parameter invariants valid while dragging sliders so live WASM updates stay smooth.
    if (next.type === 'ma_crossover') {
      if (patch.fastPeriod !== undefined && next.fastPeriod >= next.slowPeriod) {
        next.slowPeriod = Math.min(300, next.fastPeriod + 1);
      } else if (patch.slowPeriod !== undefined && next.slowPeriod <= next.fastPeriod) {
        next.fastPeriod = Math.max(2, next.slowPeriod - 1);
      }
    } else if (next.type === 'rsi_reversion') {
      if (patch.thresholdLow !== undefined && next.thresholdLow >= next.thresholdHigh) {
        next.thresholdHigh = Math.min(95, next.thresholdLow + 1);
      } else if (patch.thresholdHigh !== undefined && next.thresholdHigh <= next.thresholdLow) {
        next.thresholdLow = Math.max(5, next.thresholdHigh - 1);
      }
    }

    onChange(next);
  };

  const handleStrategySwitch = (type: StrategyType) => {
    if (type === config.type) return;
    onChange(defaultsForStrategy(type, config));
  };

  const handleReset = () => {
    onChange(defaultsForStrategy(config.type, DEFAULT_STRATEGY_CONFIG));
  };

  const activeMeta = STRATEGY_TABS.find((t) => t.id === config.type);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      {/* Strategy Selector */}
      <div className="border-b border-[#1e222b] p-2.5">
        <div className="mb-1.5 flex items-center justify-between font-mono text-[10px] tracking-[0.12em] text-[#8b93a6]">
          <span>STRATEGY</span>
          <button
            type="button"
            disabled={disabled}
            onClick={handleReset}
            className="border border-[#1e222b] bg-[#090a0d] px-1.5 py-0.5 text-[9px] text-[#8b93a6] transition-colors hover:border-amber-500/50 hover:text-amber-300 disabled:opacity-40"
          >
            RESET
          </button>
        </div>

        <div className="grid grid-cols-3 gap-1">
          {STRATEGY_TABS.map((tab) => {
            const active = tab.id === config.type;
            return (
              <button
                key={tab.id}
                type="button"
                disabled={disabled}
                onClick={() => handleStrategySwitch(tab.id)}
                className={`border py-1.5 font-mono text-[10px] font-semibold tracking-wider transition-colors disabled:opacity-50 ${
                  active
                    ? 'border-amber-500/70 bg-amber-500/15 text-amber-300'
                    : 'border-[#1e222b] bg-[#090a0d] text-[#8b93a6] hover:border-[#2c3240] hover:text-[#e5e7eb]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
        {activeMeta && (
          <div className="mt-1.5 font-mono text-[10px] text-[#737c91]">{activeMeta.desc}</div>
        )}
      </div>

      {/* Strategy Signal Parameters */}
      <div className="space-y-2 border-b border-[#1e222b] p-2.5">
        <div className="font-mono text-[10px] tracking-[0.12em] text-[#8b93a6]">
          SIGNAL PARAMETERS
        </div>

        {config.type === 'ma_crossover' && (
          <>
            <SliderRow
              label="FAST SMA PERIOD"
              tooltip="Short-term moving average window. Buys when Fast SMA crosses above Slow SMA."
              valueDisplay={`${config.fastPeriod} bars`}
              min={2}
              max={100}
              step={1}
              value={config.fastPeriod}
              disabled={disabled}
              onChange={(v) => update({ fastPeriod: v })}
            />
            <SliderRow
              label="SLOW SMA PERIOD"
              tooltip="Long-term trend moving average window. Sells when Fast SMA crosses below Slow SMA."
              valueDisplay={`${config.slowPeriod} bars`}
              min={5}
              max={250}
              step={1}
              value={config.slowPeriod}
              disabled={disabled}
              onChange={(v) => update({ slowPeriod: v })}
            />
          </>
        )}

        {config.type === 'rsi_reversion' && (
          <>
            <SliderRow
              label="RSI PERIOD"
              tooltip="Wilder Relative Strength Index lookback window (0–100 momentum oscillator)."
              valueDisplay={`${config.fastPeriod} bars`}
              min={2}
              max={50}
              step={1}
              value={config.fastPeriod}
              disabled={disabled}
              onChange={(v) => update({ fastPeriod: v })}
            />
            <SliderRow
              label="OVERSOLD (BUY)"
              tooltip="Enters long on the next bar open whenever RSI drops to or below this level."
              valueDisplay={`${config.thresholdLow.toFixed(0)}`}
              min={5}
              max={49}
              step={1}
              value={config.thresholdLow}
              disabled={disabled}
              onChange={(v) => update({ thresholdLow: v })}
            />
            <SliderRow
              label="OVERBOUGHT (SELL)"
              tooltip="Exits position on the next bar open whenever RSI rises to or above this level."
              valueDisplay={`${config.thresholdHigh.toFixed(0)}`}
              min={51}
              max={95}
              step={1}
              value={config.thresholdHigh}
              disabled={disabled}
              onChange={(v) => update({ thresholdHigh: v })}
            />
          </>
        )}

        {config.type === 'bollinger_breakout' && (
          <>
            <SliderRow
              label="BOLLINGER PERIOD"
              tooltip="Rolling SMA and volatility window used to construct upper and lower price bands."
              valueDisplay={`${config.fastPeriod} bars`}
              min={5}
              max={100}
              step={1}
              value={config.fastPeriod}
              disabled={disabled}
              onChange={(v) => update({ fastPeriod: v })}
            />
            <SliderRow
              label="STD DEV MULTIPLIER"
              tooltip="Band width in standard deviations (σ). Higher σ requires stronger breakouts to trigger."
              valueDisplay={`${config.bbStdDev.toFixed(1)}σ`}
              min={0.5}
              max={4.0}
              step={0.1}
              value={config.bbStdDev}
              disabled={disabled}
              onChange={(v) => update({ bbStdDev: Math.round(v * 10) / 10 })}
            />
          </>
        )}
      </div>

      {/* Risk & Execution Controls */}
      <div className="space-y-2 p-2.5">
        <div className="font-mono text-[10px] tracking-[0.12em] text-[#8b93a6]">
          RISK &amp; EXECUTION
        </div>

        <SliderRow
          label="INITIAL CAPITAL"
          tooltip="Starting cash balance invested in full on each entry signal."
          valueDisplay={`$${config.initialCapital.toLocaleString('en-US')}`}
          min={1000}
          max={100000}
          step={1000}
          value={config.initialCapital}
          disabled={disabled}
          onChange={(v) => update({ initialCapital: v })}
        />

        <SliderRow
          label="STOP-LOSS"
          tooltip="Automatic exit if intra-bar low drops by this % below entry price (evaluated before Take-Profit)."
          valueDisplay={config.stopLossPct > 0 ? `${(config.stopLossPct * 100).toFixed(1)}%` : 'OFF'}
          valueAccent={config.stopLossPct > 0 ? 'text-rose-400' : 'text-[#737c91]'}
          min={0}
          max={25}
          step={0.5}
          value={Math.round(config.stopLossPct * 1000) / 10}
          disabled={disabled}
          onChange={(v) => update({ stopLossPct: Math.round(v * 10) / 1000 })}
        />

        <SliderRow
          label="TAKE-PROFIT"
          tooltip="Automatic exit if intra-bar high rises by this % above entry price."
          valueDisplay={
            config.takeProfitPct > 0 ? `${(config.takeProfitPct * 100).toFixed(1)}%` : 'OFF'
          }
          valueAccent={config.takeProfitPct > 0 ? 'text-emerald-400' : 'text-[#737c91]'}
          min={0}
          max={50}
          step={0.5}
          value={Math.round(config.takeProfitPct * 1000) / 10}
          disabled={disabled}
          onChange={(v) => update({ takeProfitPct: Math.round(v * 10) / 1000 })}
        />

        <SliderRow
          label="COMMISSION / SIDE"
          tooltip="Exchange trading fee charged on both entry and exit fills."
          valueDisplay={`${(config.commissionRate * 100).toFixed(2)}%`}
          min={0}
          max={0.5}
          step={0.01}
          value={Math.round(config.commissionRate * 10000) / 100}
          disabled={disabled}
          onChange={(v) => update({ commissionRate: Math.round(v * 100) / 10000 })}
        />

        <SliderRow
          label="SLIPPAGE / SIDE"
          tooltip="Simulated adverse price fill impact on market orders (buys higher, sells lower)."
          valueDisplay={`${(config.slippageRate * 100).toFixed(2)}%`}
          min={0}
          max={0.5}
          step={0.01}
          value={Math.round(config.slippageRate * 10000) / 100}
          disabled={disabled}
          onChange={(v) => update({ slippageRate: Math.round(v * 100) / 10000 })}
        />
      </div>
    </div>
  );
}

interface SliderRowProps {
  label: string;
  tooltip: string;
  valueDisplay: string;
  valueAccent?: string;
  min: number;
  max: number;
  step: number;
  value: number;
  disabled?: boolean;
  onChange: (value: number) => void;
}

function SliderRow({
  label,
  tooltip,
  valueDisplay,
  valueAccent = 'text-amber-300',
  min,
  max,
  step,
  value,
  disabled,
  onChange,
}: SliderRowProps) {
  return (
    <div title={tooltip}>
      <div className="mb-0.5 flex items-center justify-between font-mono text-[10px]">
        <span className="cursor-help tracking-wider text-[#9aa3b5]">{label}</span>
        <span className={`font-semibold ${valueAccent}`}>{valueDisplay}</span>
      </div>
      <input
        type="range"
        className="ct-slider"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </div>
  );
}
