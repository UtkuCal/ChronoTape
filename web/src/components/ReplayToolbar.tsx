export type ReplaySpeed = 1 | 5 | 10 | 25 | 100;

export const REPLAY_SPEEDS: readonly ReplaySpeed[] = [1, 5, 10, 25, 100];

export interface ReplayToolbarProps {
  totalBars: number;
  visibleCount: number;
  isPlaying: boolean;
  isReplayActive: boolean;
  speed: ReplaySpeed;
  currentTimestamp: number | null;
  currentEquity: number | null;
  disabled?: boolean;
  onTogglePlay: () => void;
  onStep: (delta: number) => void;
  onSeek: (barCount: number) => void;
  onJumpStart: () => void;
  onExitReplay: () => void;
  onChangeSpeed: (speed: ReplaySpeed) => void;
}

function formatReplayUtc(unixSeconds: number): string {
  const d = new Date(unixSeconds * 1000);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const min = String(d.getUTCMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
}

export function ReplayToolbar({
  totalBars,
  visibleCount,
  isPlaying,
  isReplayActive,
  speed,
  currentTimestamp,
  currentEquity,
  disabled = false,
  onTogglePlay,
  onStep,
  onSeek,
  onJumpStart,
  onExitReplay,
  onChangeSpeed,
}: ReplayToolbarProps) {
  const progressPct = totalBars > 0 ? (visibleCount / totalBars) * 100 : 100;

  return (
    <footer
      aria-label="Market Replay Controls"
      className="flex h-9 shrink-0 items-center gap-3 border-t border-[#1e222b] bg-[#101217] px-3 font-mono text-[10px]"
    >
      {/* Left Label & Status */}
      <div className="flex shrink-0 items-center gap-1.5 tracking-wider">
        <span
          className={`h-1.5 w-1.5 ${
            isPlaying
              ? 'animate-pulse bg-amber-400'
              : isReplayActive
                ? 'bg-amber-500/70'
                : 'bg-[#363e52]'
          }`}
        />
        <span className="font-semibold text-[#e5e7eb]">REPLAY</span>
      </div>

      {/* Transport Buttons */}
      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          disabled={disabled || totalBars < 2}
          onClick={onJumpStart}
          title="Jump to start of series"
          className="border border-[#1e222b] bg-[#090a0d] px-1.5 py-0.5 text-[#8b93a6] transition-colors hover:border-[#2c3240] hover:text-[#e5e7eb] disabled:opacity-40"
        >
          ⏮
        </button>
        <button
          type="button"
          disabled={disabled || visibleCount <= 2}
          onClick={() => onStep(-1)}
          title="Step back 1 bar (Left Arrow)"
          className="border border-[#1e222b] bg-[#090a0d] px-1.5 py-0.5 text-[#8b93a6] transition-colors hover:border-[#2c3240] hover:text-[#e5e7eb] disabled:opacity-40"
        >
          ◀
        </button>
        <button
          type="button"
          disabled={disabled || totalBars < 2}
          onClick={onTogglePlay}
          title="Play / Pause Market Replay (Space)"
          className={`min-w-[66px] border px-2.5 py-0.5 font-semibold tracking-wider transition-colors disabled:opacity-40 ${
            isPlaying
              ? 'border-amber-400 bg-amber-500/25 text-amber-200'
              : 'border-amber-500/60 bg-amber-500/12 text-amber-300 hover:bg-amber-500/20'
          }`}
        >
          {isPlaying ? '⏸ PAUSE' : '▶ PLAY'}
        </button>
        <button
          type="button"
          disabled={disabled || visibleCount >= totalBars}
          onClick={() => onStep(1)}
          title="Step forward 1 bar (Right Arrow)"
          className="border border-[#1e222b] bg-[#090a0d] px-1.5 py-0.5 text-[#8b93a6] transition-colors hover:border-[#2c3240] hover:text-[#e5e7eb] disabled:opacity-40"
        >
          ▶
        </button>
        <button
          type="button"
          disabled={disabled || !isReplayActive}
          onClick={onExitReplay}
          title="Show full dataset (Esc)"
          className={`border px-2 py-0.5 tracking-wider transition-colors disabled:opacity-40 ${
            !isReplayActive
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
              : 'border-[#1e222b] bg-[#090a0d] text-[#8b93a6] hover:border-[#2c3240] hover:text-[#e5e7eb]'
          }`}
        >
          FULL
        </button>
      </div>

      {/* Speed Selector */}
      <div className="hidden shrink-0 items-center border border-[#1e222b] bg-[#090a0d] sm:flex">
        {REPLAY_SPEEDS.map((s, idx) => (
          <button
            key={s}
            type="button"
            disabled={disabled}
            onClick={() => onChangeSpeed(s)}
            className={`px-1.5 py-0.5 transition-colors ${idx > 0 ? 'border-l border-[#1e222b]' : ''} ${
              speed === s
                ? 'bg-amber-500/18 font-semibold text-amber-300'
                : 'text-[#8b93a6] hover:text-[#e5e7eb]'
            }`}
          >
            {s}x
          </button>
        ))}
      </div>

      {/* Interactive Scrubber */}
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        <input
          type="range"
          aria-label="Replay bar timeline"
          className="ct-slider min-w-[80px] flex-1"
          min={Math.min(2, Math.max(1, totalBars))}
          max={Math.max(2, totalBars)}
          step={1}
          value={Math.min(Math.max(2, visibleCount), Math.max(2, totalBars))}
          disabled={disabled || totalBars < 2}
          onChange={(e) => onSeek(Number(e.target.value))}
        />
        <span className="shrink-0 text-[#9aa3b5]">
          {visibleCount.toLocaleString('en-US')}{' '}
          <span className="text-[#555d70]">/ {totalBars.toLocaleString('en-US')}</span>
        </span>
        <span className="hidden shrink-0 text-[#737c91] md:inline">
          ({progressPct.toFixed(0)}%)
        </span>
      </div>

      {/* Right Current Bar Timestamp, Equity Readout & Subtle Shortcuts */}
      <div className="hidden shrink-0 items-center gap-3 border-l border-[#1e222b] pl-3 lg:flex">
        {currentTimestamp !== null && (
          <span className="text-[#8b93a6]">{formatReplayUtc(currentTimestamp)} UTC</span>
        )}
        {currentEquity !== null && Number.isFinite(currentEquity) && (
          <span className="text-[#8b93a6]">
            EQ{' '}
            <span className="font-semibold text-amber-400">
              $
              {currentEquity.toLocaleString('en-US', {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })}
            </span>
          </span>
        )}
        <span className="hidden border-l border-[#1e222b] pl-3 text-[9px] tracking-wider text-[#636c80] xl:inline">
          Space Play · H Heatmap · E WASM/JS · ? Guide
        </span>
      </div>
    </footer>
  );
}
