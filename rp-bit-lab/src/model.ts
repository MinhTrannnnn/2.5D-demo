export type Point = readonly [number, number];
export type Surface = number[][];
export type Mask = (number | boolean)[][];
export type Layer = 'elevation' | 'risk' | 'potential';
export type Overlay = {
  x: number;
  y: number;
  step: number;
  values: (number | null)[][];
  rangeMax?: number;
  cutoff?: number | null;
};
export type Terrain = {
  cellSize: number;
  elevation: Surface;
  surfaceElevation?: Surface;
  blocked: Mask;
  start: Point;
  goal: Point;
  overlay?: Overlay | null;
};
export type GridMap = Terrain & { name: string; risk: Surface };
export type Paths = { rp?: Point[]; sem?: Point[]; putn?: Point[] };
export const methods = ['rp_bit', 'sem_rrtstar'] as const;
export type Method = typeof methods[number];
export const methodNames: Record<Method, string> = { rp_bit: 'RP-BIT* A5', sem_rrtstar: 'SEM-RRT*' };
export const methodClass: Record<Method, string> = { rp_bit: 'method-rp', sem_rrtstar: 'method-sem' };
export const families = {
  smooth_obstacles: 'Địa hình phẳng có vật cản', rolling: 'Đồi thoải', mountain: 'Núi',
  rugged: 'Địa hình gồ ghề', plateau: 'Cao nguyên',
};
export const difficulties = { easy: 'Dễ', medium: 'Vừa', hard: 'Khó' };
export type Family = keyof typeof families;
export type Difficulty = keyof typeof difficulties;
export type MapEntry = { id: string; group: string; family: Family; difficulty: Difficulty; seeds: number[] };
export const metricKeys = ['apl', 'pri', 'sti', 'time_ms', 'ttfs_ms', 'prep_ms', 'query_total_ms'] as const;
export type Metric = typeof metricKeys[number];
export type Trial = Record<Metric, number | null> & {
  map: string;
  seed: number;
  method: Method;
  status: string;
  termination: string;
};
export type Snapshot = { ms: number; cost: number; path: Point[] };
export type Batch = { batch: number; elapsed_s: number; random_samples: number; stale_samples: number; published_J: number | null };
export type Trace = Trial & { snapshots: Snapshot[]; finalPath: Point[]; batches: Batch[]; seedStatus: string | null };
export type Case = Terrain & { risk: Overlay | null; results: Record<Method, Trace> };
export type Catalog = { maps: MapEntry[]; rows: Trial[]; source: string };
export type TrialPair = { map: MapEntry; seed: number; trials: Partial<Record<Method, Trial>> };

export const format = (value: number | null | undefined, digits = 2) => value != null && Number.isFinite(value)
  ? value.toLocaleString('vi-VN', { maximumFractionDigits: digits }) : '—';
const statuses: Record<string, string> = {
  SUCCESS: 'Thành công', NATIVE_MODEL_REJECTED: 'Bị loại ở bước kiểm tra',
  TIMEOUT_NO_SOLUTION: 'Hết giờ, chưa có đường',
};
export const statusLabel = (status?: string) => status ? statuses[status] ?? status : '—';

export function caseURL(map: string, seed: number) {
  return '/replay?' + new URLSearchParams({ map, seed: String(seed) });
}

export async function dataRequest<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.detail ?? 'Không tải được dữ liệu.');
  return payload;
}

export function download(name: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
