import type { Point, Terrain } from '../../rp-bit-lab/src/model';

export type { Point, Terrain };
export type MapInfo = { id: string; name: string; description: string; seed: number; footprintRadius: number };
export type MapData = MapInfo & { terrain: Terrain };
export type Method = 'rp_bit' | 'sem_rrtstar';
export type Snapshot = { ms: number; cost: number; path: Point[] };
export type Trace = {
  status?: string; termination: string; validated?: boolean;
  apl: number | null; pri: number | null; time_ms: number | null; ttfs_ms: number | null; prep_ms?: number;
  snapshots: Snapshot[]; finalPath: Point[];
};
export type Results = Partial<Record<Method, Trace>>;
export type ReplayData = MapData & { results: Results };
export type Plan = { map: string; seed: number; start: Point; goal: Point; budget_s: number; source: string; results: Results };

export async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, options);
  if (response.ok) return response.json() as Promise<T>;
  const detail = await response.json().then(body => body.detail).catch(() => null);
  throw new Error(typeof detail === 'string' ? detail : 'Không nhận được dữ liệu hợp lệ từ API.');
}

export const formatter = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 });
export const milliseconds = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 3 });
export const number = (n?: number | null) => n == null ? '—' : formatter.format(n);
export const seconds = (ms?: number | null) => ms == null ? '—' : milliseconds.format(ms / 1000) + ' s';
