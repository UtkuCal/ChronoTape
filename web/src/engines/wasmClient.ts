import type {
  BacktestResponse,
  GridSearchRequest,
  GridSearchResponse,
  LoadDatasetResponse,
  StrategyConfig,
} from '../types/engine';

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
}

interface WorkerReply {
  id: number;
  ok: boolean;
  payload?: unknown;
  error?: string;
}

export class WasmEngineClient {
  private worker: Worker;
  private nextId = 1;
  private pending = new Map<number, PendingRequest>();

  constructor() {
    this.worker = new Worker(new URL('./worker.ts', import.meta.url), {
      type: 'module',
    });

    this.worker.onmessage = (event: MessageEvent<WorkerReply>) => {
      const { id, ok, payload, error } = event.data;
      const req = this.pending.get(id);
      if (!req) return;
      this.pending.delete(id);
      if (ok) {
        req.resolve(payload);
      } else {
        req.reject(new Error(error ?? 'Unknown WASM worker error'));
      }
    };

    this.worker.onerror = (event) => {
      const err = new Error(event.message || 'WASM Worker crashed');
      for (const req of this.pending.values()) {
        req.reject(err);
      }
      this.pending.clear();
    };
  }

  private call<T>(message: Record<string, unknown>): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: (v) => resolve(v as T),
        reject,
      });
      this.worker.postMessage({ id, ...message });
    });
  }

  init(): Promise<{ version: string }> {
    const baseUrl = new URL('.', window.location.href).href;
    return this.call<{ version: string }>({ type: 'INIT', baseUrl });
  }

  loadCsv(csvText: string): Promise<LoadDatasetResponse> {
    return this.call<LoadDatasetResponse>({ type: 'LOAD_CSV', csvText });
  }

  runBacktest(config: StrategyConfig): Promise<BacktestResponse> {
    return this.call<BacktestResponse>({ type: 'RUN_BACKTEST', config });
  }

  runGridSearch(request: GridSearchRequest): Promise<GridSearchResponse> {
    return this.call<GridSearchResponse>({ type: 'RUN_GRID_SEARCH', request });
  }

  dispose(): void {
    this.worker.terminate();
    this.pending.clear();
  }
}
