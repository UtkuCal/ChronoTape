import { useRef, useState, type ChangeEvent, type DragEvent } from 'react';

export interface SampleDatasetOption {
  id: string;
  label: string;
  sublabel: string;
  url: string;
}

export const SAMPLE_DATASETS: readonly SampleDatasetOption[] = [
  {
    id: 'btc_usdt_1h',
    label: 'BTC/USDT 1H',
    sublabel: '2,000 bars',
    url: './samples/btc_usdt_1h.csv',
  },
  {
    id: 'golden_fixture',
    label: 'GOLDEN 120',
    sublabel: '120 bars',
    url: './samples/golden_fixture.csv',
  },
];

const MAX_CSV_BYTES = 150 * 1024 * 1024; // 150 MB guard against browser tab OOM

export interface CsvDropzoneProps {
  activeDatasetId: string;
  activeDatasetLabel: string;
  isLoading: boolean;
  error: string | null;
  onSelectSample: (sample: SampleDatasetOption) => void;
  onGenerateBenchmark: () => void;
  onLoadCsvFile: (fileName: string, csvText: string) => void;
  onReportError: (message: string) => void;
}

export function CsvDropzone({
  activeDatasetId,
  activeDatasetLabel,
  isLoading,
  error,
  onSelectSample,
  onGenerateBenchmark,
  onLoadCsvFile,
  onReportError,
}: CsvDropzoneProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);

  const processFile = async (file: File) => {
    if (file.size === 0) {
      onReportError('Selected CSV file is empty.');
      return;
    }
    if (file.size > MAX_CSV_BYTES) {
      onReportError(
        `CSV exceeds 150 MB browser safety limit (${(file.size / (1024 * 1024)).toFixed(1)} MB).`
      );
      return;
    }
    try {
      const text = await file.text();
      onLoadCsvFile(file.name, text);
    } catch (err) {
      onReportError(err instanceof Error ? err.message : 'Failed to read CSV file.');
    }
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) {
      void processFile(file);
    }
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (!isDragOver) setIsDragOver(true);
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setIsDragOver(false);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setIsDragOver(false);
    const file = event.dataTransfer.files?.[0];
    if (file) {
      void processFile(file);
    }
  };

  return (
    <div className="border-b border-[#1e222b] p-2.5">
      <div className="mb-1.5 flex items-center justify-between font-mono text-[10px] tracking-[0.12em] text-[#8b93a6]">
        <span>MARKET DATA</span>
        <span className="truncate max-w-[125px] text-amber-400" title={activeDatasetLabel}>
          {isLoading ? 'LOADING...' : activeDatasetLabel}
        </span>
      </div>

      {/* Bundled Sample Dataset Buttons */}
      <div className="mb-1.5 grid grid-cols-2 gap-1">
        {SAMPLE_DATASETS.map((sample) => {
          const active = activeDatasetId === sample.id;
          return (
            <button
              key={sample.id}
              type="button"
              disabled={isLoading}
              onClick={() => onSelectSample(sample)}
              className={`border px-2 py-1 text-left font-mono transition-colors disabled:opacity-50 ${
                active
                  ? 'border-amber-500/60 bg-amber-500/12 text-amber-300'
                  : 'border-[#1e222b] bg-[#090a0d] text-[#8b93a6] hover:border-[#2c3240] hover:text-[#e5e7eb]'
              }`}
            >
              <div className="text-[10px] font-semibold tracking-wider">{sample.label}</div>
              <div className="text-[9px] text-[#737c91]">{sample.sublabel}</div>
            </button>
          );
        })}
      </div>

      {/* One-Click 100K Stress Benchmark Dataset */}
      <button
        type="button"
        disabled={isLoading}
        onClick={onGenerateBenchmark}
        className={`mb-1.5 flex w-full items-center justify-between border px-2 py-1 font-mono transition-colors disabled:opacity-50 ${
          activeDatasetId === 'bench_100k'
            ? 'border-amber-400 bg-amber-500/20 text-amber-200'
            : 'border-amber-500/35 bg-amber-500/[0.06] text-amber-300/90 hover:border-amber-500/60 hover:bg-amber-500/12 hover:text-amber-200'
        }`}
        title="Generate a deterministic 100,000-bar 1m dataset to benchmark C++ WASM vs Pure JS live"
      >
        <span className="text-[10px] font-semibold tracking-wider">100K BENCH</span>
        <span className="text-[9px] text-amber-400/75">WASM vs JS · 10×</span>
      </button>

      {/* Drag-and-Drop / File Picker Area */}
      <div
        role="button"
        tabIndex={0}
        onClick={() => inputRef.current?.click()}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`cursor-pointer border border-dashed px-2 py-1.5 text-center font-mono transition-colors ${
          isDragOver
            ? 'border-amber-400 bg-amber-500/15 text-amber-200'
            : 'border-[#2c3240] bg-[#090a0d] text-[#8b93a6] hover:border-amber-500/50 hover:text-[#e5e7eb]'
        }`}
      >
        <div className="text-[10px] font-semibold tracking-wider">
          {isDragOver ? 'RELEASE TO PARSE CSV' : 'DROP OHLCV CSV OR BROWSE'}
        </div>
        <div className="mt-0.5 text-[9px] text-[#737c91]">
          timestamp,open,high,low,close,volume
        </div>
        <input
          ref={inputRef}
          type="file"
          accept=".csv,text/csv,text/plain"
          onChange={handleFileChange}
          className="hidden"
        />
      </div>

      {error && (
        <div className="mt-2 border border-rose-500/40 bg-rose-950/40 px-2 py-1.5 font-mono text-[10px] leading-snug text-rose-200">
          {error}
        </div>
      )}
    </div>
  );
}
