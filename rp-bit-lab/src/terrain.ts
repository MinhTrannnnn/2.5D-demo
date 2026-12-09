import type { Layer, Paths, Point, Surface, Terrain } from './model';
import { drawRover, type RoverPose } from './rover';

type Box = { x: number; y: number; w: number; h: number };
type Project = (point: Point) => Point;

const RP = '#d9fa83';
const SEM = '#8fceff';
export const DEFENSE_COLORS = { rp: '#007e72', sem: '#6941bd' };
type Rovers = Partial<Record<keyof Paths, RoverPose>>;
type Footprint = { radius: number; body?: number };

function mix(low: number[], high: number[], ratio: number) {
  return `rgb(${low.map((value, i) => Math.round(value + (high[i] - value) * ratio)).join(',')})`;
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

function terrainBase(ctx: CanvasRenderingContext2D, data: Terrain, layer: Layer, box: Box, project: Project, light: boolean) {
  const rasterData = data.overlay;
  const [lo, hi] = bounds(data.elevation);
  const range = hi - lo || 1;
  raster(ctx, data.elevation, box, (value, x, y) => {
    const level = (value - lo) / range;
    const shadeLevel = Math.max(0, Math.min(1, .2 + .62 * level + .3 * shade(data.elevation, x, y, range)));
    return light ? mix([231, 244, 231], [99, 158, 146], shadeLevel)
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
      if (value === null) return light ? '#d1dce5' : '#30393b';
      if (layer === 'potential' && rasterData.cutoff != null && value <= rasterData.cutoff + 1e-9)
        return light ? '#9bd3bd' : '#467963';
      const normalized = layer === 'risk' ? value / top : (value - min) / (Math.max(max - min, 1));
      const intensity = Math.sqrt(Math.max(0, Math.min(1, normalized)));
      if (!light) return mix([22, 67, 70], [230, 136, 65], intensity);
      if (layer === 'potential') return mix([235, 238, 252], [137, 137, 190], intensity);
      return intensity < .46 ? mix([225, 241, 230], [251, 218, 159], intensity / .46)
        : mix([251, 218, 159], [224, 122, 64], (intensity - .46) / .54);
    });
    ctx.restore();
  }
  raster(ctx, data.blocked, box, value => value ? light ? '#263449' : '#10191cc9' : null);
  ctx.strokeStyle = light ? '#8ca5ad' : '#718783';
  ctx.lineWidth = 1;
  ctx.strokeRect(box.x, box.y, box.w, box.h);
}

function drawPath(ctx: CanvasRenderingContext2D, project: Project, path: Point[] | undefined, color: string, dashed: boolean, light: boolean) {
  if (!path?.length) return;
  ctx.beginPath();
  path.forEach((point, index) => {
    const [x, y] = project(point);
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  if (dashed && light) ctx.setLineDash([7, 6]);
  ctx.strokeStyle = light ? '#ffffffee' : '#0b191cdd';
  ctx.lineWidth = light ? 7 : 6;
  ctx.stroke();
  if (dashed && !light) ctx.setLineDash([6, 6]);
  ctx.lineWidth = light ? 3.8 : 2.8;
  ctx.strokeStyle = color;
  ctx.stroke();
  ctx.setLineDash([]);
}

function drawPoint(ctx: CanvasRenderingContext2D, project: Project, point: Point, label: string) {
  const [x, y] = project(point);
  ctx.beginPath();
  ctx.arc(x, y, 10, 0, 2 * Math.PI);
  ctx.fillStyle = '#edf3ea';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#162325';
  ctx.stroke();
  ctx.fillStyle = '#162325';
  ctx.font = 'bold 11px system-ui';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x, y);
}

export function terrainView(canvas: HTMLCanvasElement, theme: 'lab' | 'defense' = 'lab') {
  const cache = document.createElement('canvas');
  const light = theme === 'defense';
  let previous: { data?: Terrain; layer?: Layer } = {};
  return (data: Terrain, layer: Layer, paths: Paths = {}, rovers: Rovers = {}, footprint?: Footprint) => {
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
    if (data !== previous.data || layer !== previous.layer || scaledWidth !== cache.width || scaledHeight !== cache.height) {
      previous = { data, layer };
      cache.width = scaledWidth;
      cache.height = scaledHeight;
      const base = cache.getContext('2d');
      if (!base) return;
      base.setTransform(ratio, 0, 0, ratio, 0, 0);
      terrainBase(base, data, layer, box, project, light);
      base.font = '11px monospace';
      base.fillStyle = light ? '#455f72' : '#abbab5';
      base.textAlign = 'center';
      base.textBaseline = 'top';
      for (let i = 0; i <= 4; i++) {
        const x = i * xMax / 4;
        base.fillText(`${Number(x.toPrecision(3))}`, project([x, 0])[0], box.y + box.h + 6);
      }
      base.textAlign = 'right';
      base.textBaseline = 'middle';
      for (let i = 1; i <= 4; i++) {
        const y = i * yMax / 4;
        base.fillText(`${Number(y.toPrecision(3))}`, box.x - 5, project([0, y])[1]);
      }
      base.textAlign = 'left';
      base.fillText('m', box.x + box.w + 7, box.y + box.h + 11);
    }
    ctx.drawImage(cache, 0, 0, width, height);
    if (light) {
      drawPath(ctx, project, paths.rp, DEFENSE_COLORS.rp, false, true);
      drawPath(ctx, project, paths.sem, DEFENSE_COLORS.sem, true, true);
    } else {
      drawPath(ctx, project, paths.sem, SEM, true, false);
      drawPath(ctx, project, paths.rp, RP, false, false);
    }
    drawPoint(ctx, project, data.start, 'S');
    drawPoint(ctx, project, data.goal, 'G');
    for (const key of ['sem', 'rp'] as const) {
      const rover = rovers[key];
      if (rover) drawRover(ctx, project(rover.point), rover.heading, DEFENSE_COLORS[key], scale, footprint);
    }
  };
}
