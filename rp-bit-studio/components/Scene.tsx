'use client';

import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { Component, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import {
  BufferAttribute, BufferGeometry, CanvasTexture, Color, CurvePath, Float32BufferAttribute, LineCurve3,
  OrthographicCamera, SRGBColorSpace, TubeGeometry, Vector3,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { DEFENSE_COLORS, MAP_COLORS, MAP_PALETTES, riskIntensity, samplePalette, type MapPalette } from '../../rp-bit-lab/src/terrain';
import type { Paths, Surface as HeightField } from '../../rp-bit-lab/src/model';
import type { RoverPose } from '../../rp-bit-lab/src/rover';
import type { Point, Terrain } from './types';

export type SceneProps = {
  terrain: Terrain;
  layer: 'risk' | 'elevation';
  palette: MapPalette;
  paths: Paths;
  rovers: Partial<Record<keyof Paths, RoverPose>>;
  radius?: number;
  view: 'three' | 'top';
  onPoint?: (point: Point) => void;
};

type Surface = ReturnType<typeof surfaceLayout>;

function hillshade(elevation: HeightField) {
  // Match the 2.5D showcase's northwest light and soft-light blend.
  const azimuth = (90 - 320) * Math.PI / 180;
  const altitude = 48 * Math.PI / 180;
  const east = Math.cos(azimuth) * Math.cos(altitude);
  const north = Math.sin(azimuth) * Math.cos(altitude);
  const up = Math.sin(altitude);
  let minimum = Infinity;
  let maximum = -Infinity;
  const shade = elevation.map((row, y) => row.map((_, x) => {
    const x0 = Math.max(0, x - 1);
    const x1 = Math.min(row.length - 1, x + 1);
    const y0 = Math.max(0, y - 1);
    const y1 = Math.min(elevation.length - 1, y + 1);
    const dx = 1.25 * (row[x1] - row[x0]) / (x1 - x0);
    const dy = 1.25 * (elevation[y1][x] - elevation[y0][x]) / (y1 - y0);
    const light = (up - dx * east + dy * north) / Math.hypot(dx, dy, 1);
    minimum = Math.min(minimum, light);
    maximum = Math.max(maximum, light);
    return light;
  }));
  const range = maximum - minimum;
  return shade.map(row => row.map(light => range > 1e-6 ? (light - minimum) / range : .5));
}

function surfaceLayout(elevation: HeightField, cellSize: number) {
  const cols = elevation[0].length;
  const rows = elevation.length;
  const width = (cols - 1) * cellSize;
  const depth = (rows - 1) * cellSize;
  let low = Infinity;
  let high = -Infinity;
  for (const row of elevation) for (const z of row) {
    low = Math.min(low, z);
    high = Math.max(high, z);
  }
  const datum = (low + high) / 2;
  const relief = Math.max(1, Math.min(2.6, .25 * Math.min(width, depth) / (high - low || 1)));

  function height([x, y]: Point) {
    const u = Math.max(0, Math.min(cols - 1, x / cellSize));
    const v = Math.max(0, Math.min(rows - 1, y / cellSize));
    const i = Math.min(cols - 2, Math.floor(u));
    const j = Math.min(rows - 2, Math.floor(v));
    const a = u - i;
    const b = v - j;
    const h00 = elevation[j][i];
    const h11 = elevation[j + 1][i + 1];
    const altitude = a >= b
      ? (1 - a) * h00 + (a - b) * elevation[j][i + 1] + b * h11
      : (1 - b) * h00 + (b - a) * elevation[j + 1][i] + a * h11;
    return (altitude - datum) * relief;
  }

  return {
    cols, rows, width, depth, low: (low - datum) * relief, high: (high - datum) * relief,
    light: hillshade(elevation),
    position: ([x, y]: Point, lift = 0): [number, number, number] =>
      [x - width / 2, height([x, y]) + lift, depth / 2 - y],
  };
}

const noData = new Color(MAP_COLORS.noData).convertLinearToSRGB();

function terrainMesh(data: Terrain, surface: Surface, layer: SceneProps['layer'], palette: MapPalette) {
  const { elevation, risk, blocked, blockedAlpha } = MAP_PALETTES[palette];
  const elevationColors = elevation.map(value => new Color(value).convertLinearToSRGB());
  const riskColors = risk.map(value => new Color(value).convertLinearToSRGB());
  const obstacle = new Color(blocked).convertLinearToSRGB();
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const overlay = layer === 'risk' ? data.overlay : null;
  const color = new Color();
  const lerp = (a: Color, b: Color, t: number) => color.copy(a).lerp(b, t);
  for (let j = 0; j < surface.rows; j++) for (let i = 0; i < surface.cols; i++) {
    const x = i * data.cellSize;
    const y = j * data.cellSize;
    const position = surface.position([x, y]);
    positions.push(...position);
    if (overlay) {
      const sample = overlay.values[Math.floor((y - overlay.y) / overlay.step)]?.[Math.floor((x - overlay.x) / overlay.step)];
      if (sample == null) color.copy(noData);
      else samplePalette(riskColors, riskIntensity(sample, overlay.rangeMax), lerp);
    } else {
      samplePalette(elevationColors, (position[1] - surface.low) / (surface.high - surface.low || 1), lerp);
      const light = surface.light[j][i];
      const softLight = (channel: number) => 2 * light * channel + (1 - 2 * light) * channel ** 2;
      color.setRGB(softLight(color.r), softLight(color.g), softLight(color.b));
    }
    if (data.blocked[j][i]) color.lerp(obstacle, overlay ? 1 : blockedAlpha);
    color.convertSRGBToLinear();
    colors.push(color.r, color.g, color.b);
    if (i < surface.cols - 1 && j < surface.rows - 1) {
      const a = j * surface.cols + i;
      indices.push(a, a + 1, a + surface.cols + 1, a, a + surface.cols + 1, a + surface.cols);
    }
  }
  const mesh = new BufferGeometry();
  mesh.setIndex(indices);
  mesh.setAttribute('position', new Float32BufferAttribute(positions, 3));
  mesh.setAttribute('color', new Float32BufferAttribute(colors, 3));
  return mesh;
}

function TerrainGrid({ surface, step, wire, top }: { surface: Surface; step: number; wire: string; top: boolean }) {
  const geometry = useMemo(() => {
    const vertices: number[] = [];
    for (let y = 0; y < surface.rows; y++) for (let x = 0; x < surface.cols; x++) {
      const horizontal = x + 1 < surface.cols && (y % 8 === 0 || y === surface.rows - 1);
      const vertical = y + 1 < surface.rows && (x % 8 === 0 || x === surface.cols - 1);
      if (horizontal) vertices.push(...surface.position([x * step, y * step], .012), ...surface.position([(x + 1) * step, y * step], .012));
      if (vertical) vertices.push(...surface.position([x * step, y * step], .012), ...surface.position([x * step, (y + 1) * step], .012));
    }
    return new BufferGeometry().setAttribute('position', new Float32BufferAttribute(vertices, 3));
  }, [surface, step]);
  const frame = useMemo(() => {
    const x = surface.width / 2;
    const z = surface.depth / 2;
    const low = surface.low - .08;
    const high = surface.high + 1.4;
    const vertices: number[] = [];
    for (let a = -x; a <= x; a += 5) vertices.push(a, low, z, a, low, -z, a, low, -z, a, high, -z);
    for (let b = -z; b <= z; b += 5) vertices.push(-x, low, b, x, low, b, x, low, b, x, high, b);
    for (let y = low; y <= high; y += (high - low) / 4) vertices.push(-x, y, -z, x, y, -z, x, y, -z, x, y, z);
    return new BufferGeometry().setAttribute('position', new Float32BufferAttribute(vertices, 3));
  }, [surface]);
  useEffect(() => () => { geometry.dispose(); frame.dispose(); }, [geometry, frame]);
  return <>
    <lineSegments geometry={geometry}><lineBasicMaterial color={wire} transparent opacity={.2} depthWrite={false}/></lineSegments>
    {!top && <lineSegments geometry={frame}><lineBasicMaterial color="#62777d" transparent opacity={.22} depthWrite={false}/></lineSegments>}
  </>;
}

function Camera({ surface, top }: { surface: Surface; top: boolean }) {
  const { camera, gl, size } = useThree();
  const controls = useRef<OrbitControls | null>(null);
  const span = Math.max(surface.width, surface.depth);

  useLayoutEffect(() => {
    if (!(camera instanceof OrthographicCamera)) return;
    const orbit = new OrbitControls(camera, gl.domElement);
    orbit.enableDamping = true;
    orbit.minZoom = .65;
    orbit.maxZoom = 6;
    orbit.maxPolarAngle = Math.PI / 2.15;
    orbit.enableRotate = !top;
    const aspect = size.width / Math.max(1, size.height) || 1;
    const inclination = 38 * Math.PI / 180;
    const azimuth = -132 * Math.PI / 180;
    const horizontal = span * 2 * Math.cos(inclination);
    const diagonal = Math.hypot(surface.width, surface.depth) / 2;
    const halfWidth = top ? surface.width / 2 : diagonal;
    const halfHeight = top ? surface.depth / 2
      : diagonal * Math.sin(inclination) + (surface.high - surface.low) / 2 * Math.cos(inclination);
    const fit = Math.max(halfHeight, halfWidth / aspect) * 1.15;
    camera.left = -fit * aspect;
    camera.right = fit * aspect;
    camera.top = fit;
    camera.bottom = -fit;
    camera.zoom = 1;
    if (top) camera.position.set(0, span * 2, .001);
    else camera.position.set(horizontal * Math.cos(azimuth), span * 2 * Math.sin(inclination), -horizontal * Math.sin(azimuth));
    orbit.target.set(0, 0, 0);
    camera.updateProjectionMatrix();
    orbit.update();
    camera.updateMatrixWorld();
    controls.current = orbit;
    return () => { controls.current = null; orbit.dispose(); };
  }, [camera, gl, span, surface, top, size.width, size.height]);

  useFrame(() => controls.current?.update());
  return null;
}

const routeStyles = {
  rp: { lift: .17, radius: .14, spacing: 0, mark: 0 },
  sem: { lift: .24, radius: .14, spacing: 1.5, mark: .78 },
  putn: { lift: .31, radius: .16, spacing: .92, mark: .23 },
};

function Route({ points, surface, kind }: { points?: Point[]; surface: Surface; kind: keyof Paths }) {
  const mesh = useMemo(() => {
    if (!points || points.length < 2) return null;
    const { lift, radius, spacing, mark } = routeStyles[kind];
    const route = new CurvePath<Vector3>();
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1];
      const b = points[i];
      const count = Math.ceil(Math.hypot(a[0] - b[0], a[1] - b[1]) / 0.3);
      let cursor = new Vector3(...surface.position(a, lift));
      for (let j = 1; j <= count; j++) {
        const t = j / count;
        const next = new Vector3(...surface.position([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], lift));
        route.add(new LineCurve3(cursor, next));
        cursor = next;
      }
    }
    if (!route.curves.length) return null;
    const length = route.getLength();
    const segments = Math.max(2, Math.ceil(length / .12));
    const sides = 6;
    const geometry = new TubeGeometry(route, segments, radius, sides, false);
    const index = geometry.getIndex();
    if (spacing && index) {
      const indicesPerSegment = 6 * sides;
      const kept = index.array.filter((_, i) => {
        const distance = (Math.floor(i / indicesPerSegment) + .5) * length / segments;
        return distance % spacing < mark;
      });
      geometry.setIndex(new BufferAttribute(kept, 1));
    }
    return geometry;
  }, [points, surface, kind]);
  useEffect(() => () => mesh?.dispose(), [mesh]);
  return mesh && <mesh geometry={mesh}><meshBasicMaterial color={DEFENSE_COLORS[kind]} toneMapped={false}/></mesh>;
}

function Endpoint({ point, surface, color, label }: { point: Point; surface: Surface; color: string; label: string }) {
  const marker = useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.beginPath();
    ctx.arc(32, 32, 26, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = '#fff';
    ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 31px system-ui';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, 32, 33);
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    return texture;
  }, [color, label]);
  useEffect(() => () => marker?.dispose(), [marker]);
  return <group position={surface.position(point, .13)}>
    <mesh position-y={.4}><cylinderGeometry args={[.032, .032, .8, 8]}/><meshBasicMaterial color="#263746"/></mesh>
    {marker && <sprite position-y={.92} scale={[1.55, 1.55, 1]} renderOrder={2}>
      <spriteMaterial map={marker} transparent depthTest={false} depthWrite={false} toneMapped={false}/>
    </sprite>}
  </group>;
}

function Robot({ pose, surface, color, radius }: { pose: RoverPose; surface: Surface; color: string; radius?: number }) {
  return <group position={surface.position(pose.point, 0.07)} rotation-y={-pose.heading}>
    {radius && <mesh position-y={0.11} rotation-x={-Math.PI / 2}>
      <ringGeometry args={[radius * 0.92, radius, 48]}/><meshBasicMaterial color={color} side={2}/>
    </mesh>}
    <group scale={radius ? 0.72 : 1.95}>
      <mesh position-y={0.28}><boxGeometry args={[1.05, 0.28, 0.65]}/><meshStandardMaterial color={color} roughness={0.48}/></mesh>
      <mesh position={[-0.12, 0.46, 0]}><boxGeometry args={[0.52, 0.18, 0.40]}/><meshStandardMaterial color="#18283c"/></mesh>
      <mesh position={[0.18, 0.57, 0]}><sphereGeometry args={[0.12, 16, 12]}/><meshStandardMaterial color="#ffffff"/></mesh>
      {[-0.33, 0.33].flatMap(x => [-0.34, 0.34].map(z => <mesh key={`${x},${z}`} position={[x, 0.19, z]} rotation-x={Math.PI / 2}>
        <cylinderGeometry args={[0.19, 0.19, 0.16, 18]}/><meshStandardMaterial color="#192432"/>
      </mesh>))}
      {[-0.20, 0.20].map(z => <mesh key={z} position={[0.54, 0.29, z]}>
        <sphereGeometry args={[0.055, 12, 10]}/><meshStandardMaterial color="#ffffff" emissive="#d5f7ff" emissiveIntensity={0.55}/>
      </mesh>)}
    </group>
  </group>;
}

function World({ terrain, layer, palette, paths, rovers, radius, view, onPoint }: SceneProps) {
  const visualElevation = terrain.surfaceElevation ?? terrain.elevation;
  const surface = useMemo(() => surfaceLayout(visualElevation, terrain.cellSize), [visualElevation, terrain.cellSize]);
  const mesh = useMemo(() => terrainMesh(terrain, surface, layer, palette),
    [terrain.elevation, terrain.overlay, terrain.blocked, terrain.cellSize, surface, layer, palette]);
  useEffect(() => () => mesh.dispose(), [mesh]);

  function choose(event: ThreeEvent<MouseEvent>) {
    if (event.delta > 4 || !onPoint) return;
    event.stopPropagation();
    const point = (n: number, limit: number) => Math.min(limit, Math.max(0, Math.round(n * 100) / 100));
    onPoint([point(event.point.x + surface.width / 2, surface.width), point(surface.depth / 2 - event.point.z, surface.depth)]);
  }

  return <>
    <color attach="background" args={[MAP_PALETTES[palette].background]}/>
    <ambientLight intensity={1.6}/>
    <directionalLight position={[-12, 21, 11]} intensity={1.4} color="#ffffff"/>
    <Camera surface={surface} top={view === 'top'}/>
    <mesh geometry={mesh} onClick={choose}><meshBasicMaterial vertexColors toneMapped={false}/></mesh>
    <TerrainGrid surface={surface} step={terrain.cellSize} wire={MAP_PALETTES[palette].wire} top={view === 'top'}/>
    {(['rp', 'sem', 'putn'] as const).map(key => <Route key={key} points={paths[key]} kind={key} surface={surface}/>)}
    <Endpoint point={terrain.start} color={MAP_COLORS.start} label="S" surface={surface}/>
    <Endpoint point={terrain.goal} color={MAP_COLORS.goal} label="G" surface={surface}/>
    {(['rp', 'sem', 'putn'] as const).map(key => {
      const pose = rovers[key];
      return pose && <Robot key={key} pose={pose} color={DEFENSE_COLORS[key]} surface={surface} radius={radius}/>;
    })}
  </>;
}

class SceneBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed ? <p className="scene-error">Cảnh 3D không mở được trên trình duyệt này. Chọn 2D để tiếp tục.</p> : this.props.children;
  }
}

export default function Scene(props: SceneProps) {
  return <SceneBoundary><Canvas flat orthographic camera={{ manual: true, near: .1, far: 230 }} dpr={[1, 1.65]}
    fallback={<p className="scene-error">WebGL không sẵn sàng. Chọn 2D để tiếp tục.</p>}>
    <World {...props}/>
  </Canvas></SceneBoundary>;
}
