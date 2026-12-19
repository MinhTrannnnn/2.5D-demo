import type { Layer, Paths, Point, Surface, Terrain } from './model';
import { drawRover, type RoverPose } from './rover';

type Box = { x: number; y: number; w: number; h: number };
type Project = (point: Point) => Point;

const RP = '#d9fa83';
const SEM = '#8fceff';
export const DEFENSE_COLORS = { rp: '#00695f', sem: '#6136b7', putn: '#a61849' };
// Natural uses the 2.5D showcase colors. Amber restores Studio's original heat scale.
export const MAP_PALETTES = {
  natural: {
    label: 'Tự nhiên 2.5D', background: '#f2f4f3', blocked: '#3f3f46', blockedAlpha: .66, wire: '#263f47',
    elevation: ['#365f5b', '#68847a', '#9aa68a', '#c9bc91', '#a68168', '#725d55', '#dedbd2'],
    risk: ['#fde725', '#8ed645', '#35b779', '#21918c', '#31688e', '#443983', '#440154'],
  },
  amber: {
    label: 'Cam cổ điển', background: '#eef1f4', blocked: '#232d39', blockedAlpha: .84, wire: '#655545',
    elevation: ['#f8f4e9', '#efbd70', '#bf582e'],
    risk: ['#f8f4e9', '#efbd70', '#bf582e'],
  },
  softBlue: {
    label: 'Xanh dịu', background: '#f2f5f7', blocked: '#283847', blockedAlpha: .88, wire: '#475e70',
    elevation: ['#eef7fb', '#c8e2ef', '#95b9ce'],
    risk: ['#f1f8fc', '#bedcec', '#638eaa'],
  },
} as const;
export type MapPalette = keyof typeof MAP_PALETTES;
export const DEFAULT_MAP_PALETTE: MapPalette = 'natural';
export const MAP_COLORS = {
  noData: '#aeb7c0',
  start: '#0072b2',
  goal: '#a66b00',
} as const;
export function riskIntensity(value: number, rangeMax = 60) {
  return Math.sqrt(Math.max(0, Math.min(1, value / Math.max(1, rangeMax))));
}
type Rovers = Partial<Record<keyof Paths, RoverPose>>;
type Footprint = { radius: number; body?: number };

function mix(low: number[], high: number[], ratio: number) {
  return `rgb(${low.map((value, i) => Math.round(value + (high[i] - value) * ratio)).join(',')})`;
}

export function samplePalette<T, R>(stops: readonly T[], level: number, interpolate: (a: T, b: T, t: number) => R) {
  const index = Math.max(0, Math.min(1, level)) * (stops.length - 1);
  const low = Math.min(stops.length - 2, Math.floor(index));
  return interpolate(stops[low], stops[low + 1], index - low);
}

function rgb(hex: string) {
  return [1, 3, 5].map(start => parseInt(hex.slice(start, start + 2), 16));
}

function shade(field: Surface, x: number, y: number, range: number) {
  const row = field[y];
  const left = row[Math.max(0, x - 1)];
  const right = row[Math.min(row.length - 1, x + 1)];
  const above = field[Math.min(field.length - 1, y + 1)][x];
  const below = field[Math.max(0, y - 1)][x];
  return Math.atan((left - right + below - above) * row.length / range) / Math.PI;
}

function raster<T>(ctx: CanvasRenderingContext2D, field: T[][], box: Box, color: (value: T, x: number, y: number) => string | null) {
  const cols = field[0].length;
  const rows = field.length;
  const dx = box.w / cols;
  const dy = box.h / rows;
  field.forEach((row, y) => row.forEach((value, x) => {
    const fill = color(value, x, y);
    if (!fill) return;
    ctx.fillStyle = fill;
    ctx.fillRect(box.x + x * dx, box.y + box.h - (y + 1) * dy, dx + .35, dy + .35);
  }));
}

function drawContours(ctx: CanvasRenderingContext2D, elevation: Surface, project: Project, step: number, lo: number, hi: number, light: boolean) {
  const interval = (hi - lo) / 14;
  if (interval <= 0) return;
  ctx.beginPath();
  for (let y = 0; y < elevation.length - 1; y++) {
    for (let x = 0; x < elevation[y].length - 1; x++) {
      const sw = [x, y, elevation[y][x]];
      const se = [x + 1, y, elevation[y][x + 1]];
      const ne = [x + 1, y + 1, elevation[y + 1][x + 1]];
      const nw = [x, y + 1, elevation[y + 1][x]];
      for (const points of [[sw, se, ne], [sw, ne, nw]]) {
        const first = Math.floor((Math.min(...points.map(p => p[2])) - lo) / interval) + 1;
        const last = Math.floor((Math.max(...points.map(p => p[2])) - lo) / interval);
        for (let k = first; k <= last; k++) {
          const level = lo + interval * k;
          const hits: Point[] = [];
          points.forEach((p, i) => {
            const q = points[(i + 1) % 3];
            if ((p[2] < level) === (q[2] < level)) return;
            const f = (level - p[2]) / (q[2] - p[2]);
            hits.push(project([(p[0] + f * (q[0] - p[0])) * step, (p[1] + f * (q[1] - p[1])) * step]));
          });
          if (hits.length === 2) {
            ctx.moveTo(...hits[0]);
            ctx.lineTo(...hits[1]);
          }
        }
      }
    }
  }
  ctx.strokeStyle = light ? '#264e5352' : '#b8e5ce52';
  ctx.lineWidth = .62;
  ctx.stroke();
}

function bounds(field: (number | null)[][]) {
  let lo = Infinity;
  let hi = -Infinity;
  for (const row of field) for (const value of row) {
    if (value === null) continue;
    lo = Math.min(lo, value);
    hi = Math.max(hi, value);
  }
  return [lo, hi];
}

function terrainBase(ctx: CanvasRenderingContext2D, data: Terrain, layer: Layer, box: Box, project: Project, light: boolean, palette: MapPalette) {
  const { elevation, risk, blocked, blockedAlpha } = MAP_PALETTES[palette];
  const elevationColors = elevation.map(rgb);
  const riskColors = risk.map(rgb);
  const rasterData = data.overlay;
  const [lo, hi] = bounds(data.elevation);
  const range = hi - lo || 1;
  raster(ctx, data.elevation, box, (value, x, y) => {
    const level = (value - lo) / range;
    const shadeLevel = Math.max(0, Math.min(1, .2 + .62 * level + .3 * shade(data.elevation, x, y, range)));
    return light ? samplePalette(elevationColors, level + .12 * shade(data.elevation, x, y, range), mix)
      : mix([15, 34, 34], [103, 143, 116], shadeLevel);
  });
  if (layer === 'elevation' || !rasterData) {
    drawContours(ctx, data.elevation, project, data.cellSize, lo, hi, light);
  } else {
    const [min, max] = bounds(rasterData.values);
    const top = Math.max(1, rasterData.rangeMax ?? max);
    ctx.save();
    ctx.beginPath();
    ctx.rect(box.x, box.y, box.w, box.h);
    ctx.clip();
    const dx = rasterData.step * rasterData.values[0].length;
    const dy = rasterData.step * rasterData.values.length;
    const bottomLeft = project([rasterData.x, rasterData.y]);
    const topRight = project([rasterData.x + dx, rasterData.y + dy]);
    raster(ctx, rasterData.values, { x: bottomLeft[0], y: topRight[1], w: topRight[0] - bottomLeft[0], h: bottomLeft[1] - topRight[1] }, value => {
      if (value === null) return light ? MAP_COLORS.noData : '#30393b';
      if (layer === 'potential' && rasterData.cutoff != null && value <= rasterData.cutoff + 1e-9)
        return light ? '#9bd3bd' : '#467963';
      const normalized = layer === 'risk' ? value / top : (value - min) / (Math.max(max - min, 1));
      const intensity = Math.sqrt(Math.max(0, Math.min(1, normalized)));
      if (!light) return mix([22, 67, 70], [230, 136, 65], intensity);
      if (layer === 'potential') return mix([235, 238, 252], [137, 137, 190], intensity);
      return samplePalette(riskColors, riskIntensity(value, rasterData.rangeMax), mix);
    });
    ctx.restore();
  }
  ctx.save();
  if (light && (layer === 'elevation' || !rasterData)) ctx.globalAlpha = blockedAlpha;
  raster(ctx, data.blocked, box, value => value ? light ? blocked : '#10191cc9' : null);
  ctx.restore();
  ctx.strokeStyle = light ? '#8ca5ad' : '#718783';
  ctx.lineWidth = 1;
  ctx.strokeRect(box.x, box.y, box.w, box.h);
}

function drawPath(ctx: CanvasRenderingContext2D, project: Project, path: Point[] | undefined, color: string, dash: number[], light: boolean) {
  if (!path?.length) return;
  ctx.beginPath();
  path.forEach((point, index) => {
    const [x, y] = project(point);
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  if (light) ctx.setLineDash(dash);
  ctx.strokeStyle = light ? '#ffffffee' : '#0b191cdd';
  ctx.lineWidth = light ? 7 : 6;
  ctx.stroke();
  if (!light) ctx.setLineDash(dash);
  ctx.lineWidth = light ? 3.8 : 2.8;
  ctx.strokeStyle = color;
  ctx.stroke();
  ctx.setLineDash([]);
}

function drawPoint(ctx: CanvasRenderingContext2D, project: Project, point: Point, label: string, color?: string) {
  const [x, y] = project(point);
  ctx.beginPath();
  ctx.arc(x, y, 10, 0, 2 * Math.PI);
  ctx.fillStyle = color ?? '#edf3ea';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = color ? '#fff' : '#162325';
  ctx.stroke();
  ctx.fillStyle = color ? '#fff' : '#162325';
  ctx.font = 'bold 11px system-ui';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x, y);
}

export function terrainView(canvas: HTMLCanvasElement, theme: 'lab' | 'defense' = 'lab') {
  const cache = document.createElement('canvas');
  const light = theme === 'defense';
  let previous: { data?: Terrain; layer?: Layer; palette?: MapPalette } = {};
  return (data: Terrain, layer: Layer, paths: Paths = {}, rovers: Rovers = {}, footprint?: Footprint, palette: MapPalette = DEFAULT_MAP_PALETTE) => {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!width || !height) return;
    const ratio = window.devicePixelRatio || 1;
    const scaledWidth = Math.round(width * ratio);
    const scaledHeight = Math.round(height * ratio);
    if (canvas.width !== scaledWidth || canvas.height !== scaledHeight) {
      canvas.width = scaledWidth;
      canvas.height = scaledHeight;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const xMax = (data.elevation[0].length - 1) * data.cellSize;
    const yMax = (data.elevation.length - 1) * data.cellSize;
    const scale = Math.min((width - (light ? 46 : 64)) / xMax, (height - (light ? 36 : 48)) / yMax);
    if (scale <= 0) return;
    const box = { x: (width - xMax * scale) / 2, y: (height - yMax * scale) / 2, w: xMax * scale, h: yMax * scale };
    const project: Project = ([x, y]) => [box.x + x * scale, box.y + box.h - y * scale];
    if (data !== previous.data || layer !== previous.layer || palette !== previous.palette ||
        scaledWidth !== cache.width || scaledHeight !== cache.height) {
      previous = { data, layer, palette };
      cache.width = scaledWidth;
      cache.height = scaledHeight;
      const base = cache.getContext('2d');
      if (!base) return;
      base.setTransform(ratio, 0, 0, ratio, 0, 0);
      terrainBase(base, data, layer, box, project, light, palette);
      base.font = '11px monospace';
      base.fillStyle = light ? '#455f72' : '#abbab5';
      base.textAlign = 'center';
      base.textBaseline = 'top';
      for (let i = 0; i <= 4; i++) {
        const x = i * xMax / 4;
        const label = Number(x.toPrecision(3)) + (i === 4 ? ' m' : '');
        base.fillText(label, project([x, 0])[0], box.y + box.h + 6);
      }
      base.textAlign = 'right';
      base.textBaseline = 'middle';
      for (let i = 1; i <= 4; i++) {
        const y = i * yMax / 4;
        base.fillText(`${Number(y.toPrecision(3))}`, box.x - 5, project([0, y])[1]);
      }
    }
    ctx.drawImage(cache, 0, 0, width, height);
    if (light) {
      drawPath(ctx, project, paths.rp, DEFENSE_COLORS.rp, [], true);
      drawPath(ctx, project, paths.sem, DEFENSE_COLORS.sem, [8, 12], true);
      drawPath(ctx, project, paths.putn, DEFENSE_COLORS.putn, [1, 12], true);
    } else {
      drawPath(ctx, project, paths.sem, SEM, [6, 6], false);
      drawPath(ctx, project, paths.rp, RP, [], false);
    }
    drawPoint(ctx, project, data.start, 'S', light ? MAP_COLORS.start : undefined);
    drawPoint(ctx, project, data.goal, 'G', light ? MAP_COLORS.goal : undefined);
    for (const key of ['rp', 'sem', 'putn'] as const) {
      const rover = rovers[key];
      if (rover) drawRover(ctx, project(rover.point), rover.heading, DEFENSE_COLORS[key], scale, footprint);
    }
  };
}
