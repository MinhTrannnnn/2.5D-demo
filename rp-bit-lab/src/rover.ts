import type { Point } from './model';

export type RoverPose = { point: Point; heading: number };

export function track(points: Point[]) {
  const segments: { from: Point; dx: number; dy: number; meters: number; start: number; end: number }[] = [];
  let length = 0;
  for (let i = 1; i < points.length; i++) {
    const from = points[i - 1];
    const to = points[i];
    const dx = to[0] - from[0];
    const dy = to[1] - from[1];
    const meters = Math.hypot(dx, dy);
    if (meters === 0) continue;
    segments.push({ from, dx, dy, meters, start: length, end: length + meters });
    length += meters;
  }
  return {
    length,
    at(distance: number): RoverPose | undefined {
      if (!points.length) return undefined;
      if (!segments.length) return { point: points[0], heading: 0 };
      const position = Math.max(0, Math.min(distance, length));
      const segment = segments.find(item => position < item.end) ?? segments[segments.length - 1];
      const ratio = (position - segment.start) / segment.meters;
      return {
        point: [segment.from[0] + ratio * segment.dx, segment.from[1] + ratio * segment.dy],
        heading: Math.atan2(-segment.dy, segment.dx),
      };
    },
  };
}

export function drawRover(ctx: CanvasRenderingContext2D, point: Point, heading: number, color: string, scale: number,
                          footprint?: { radius: number; body?: number }) {
  ctx.save();
  ctx.translate(...point);
  if (footprint) {
    ctx.beginPath();
    ctx.arc(0, 0, footprint.radius * scale, 0, 2 * Math.PI);
    ctx.fillStyle = color + '32';
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.8;
    ctx.setLineDash([3, 2]);
    ctx.stroke();
    ctx.setLineDash([]);
    if (footprint.body) {
      ctx.beginPath();
      ctx.arc(0, 0, footprint.body * scale, 0, 2 * Math.PI);
      ctx.stroke();
    }
    ctx.rotate(heading);
    ctx.beginPath();
    ctx.moveTo(footprint.radius * scale + 11, 0);
    ctx.lineTo(footprint.radius * scale + 5, -4);
    ctx.lineTo(footprint.radius * scale + 5, 4);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.restore();
    return;
  }
  ctx.rotate(heading);
  const rounded = (x: number, y: number, width: number, height: number, radius: number, fill: string) => {
    ctx.beginPath();
    ctx.roundRect(x, y, width, height, radius);
    ctx.fillStyle = fill;
    ctx.fill();
  };
  ctx.shadowColor = '#1225364a';
  ctx.shadowBlur = 7;
  ctx.shadowOffsetY = 2;
  rounded(-16, -14, 32, 28, 9, '#ffffff');
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  for (const x of [-12, 5]) for (const y of [-11, 7]) {
    rounded(x, y, 8, 4, 1.5, '#16243a');
  }
  rounded(-13, -8, 27, 16, 4, color);
  rounded(-10, -4, 11, 8, 3, '#14243e');
  rounded(-9, -3, 5, 2, 1, '#afdad7');
  ctx.beginPath();
  ctx.moveTo(4, -4);
  ctx.lineTo(9, 0);
  ctx.lineTo(4, 4);
  ctx.lineWidth = 1.9;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
  ctx.restore();
}
