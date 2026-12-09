'use client';

import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { Component, useEffect, useMemo, useRef, type ReactNode } from 'react';
import {
  BufferGeometry, Color, CurvePath, Float32BufferAttribute, LineCurve3, PerspectiveCamera, TubeGeometry, Vector3,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { DEFENSE_COLORS } from '../../rp-bit-lab/src/terrain';
import type { Paths } from '../../rp-bit-lab/src/model';
import type { RoverPose } from '../../rp-bit-lab/src/rover';
import type { Point, Terrain } from './types';

export type SceneProps = {
  terrain: Terrain;
  layer: 'risk' | 'elevation';
  paths: Paths;
  rovers: Partial<Record<keyof Paths, RoverPose>>;
  radius?: number;
  view: 'three' | 'top';
  onPoint?: (point: Point) => void;
};

type Surface = ReturnType<typeof surfaceLayout>;

function surfaceLayout(terrain: Terrain) {
  const { elevation, cellSize } = terrain;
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

  function height([x, y]: Point) {
    const u = Math.max(0, Math.min(cols - 1, x / cellSize));
    const v = Math.max(0, Math.min(rows - 1, y / cellSize));
    const i = Math.min(cols - 2, Math.floor(u));
    const j = Math.min(rows - 2, Math.floor(v));
    const a = u - i;
    const b = v - j;
    const h00 = elevation[j][i];
    const h11 = elevation[j + 1][i + 1];
    return (a >= b
      ? (1 - a) * h00 + (a - b) * elevation[j][i + 1] + b * h11
      : (1 - b) * h00 + (b - a) * elevation[j + 1][i] + a * h11) - datum;
  }

  return {
    cols, rows, width, depth, low: low - datum, high: high - datum, height,
    position: ([x, y]: Point, lift = 0): [number, number, number] =>
      [x - width / 2, height([x, y]) + lift, depth / 2 - y],
  };
}

const green = new Color('#c8e5d3');
const deep = new Color('#478979');
const pale = new Color('#ddeddb');
const amber = new Color('#f5bf70');
const clay = new Color('#d87545');
const obstacle = new Color('#36475c');
const noData = new Color('#a3b1be');

function terrainMesh(data: Terrain, surface: Surface, layer: SceneProps['layer']) {
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const overlay = data.overlay;
  const color = new Color();
  for (let j = 0; j < surface.rows; j++) for (let i = 0; i < surface.cols; i++) {
    const x = i * data.cellSize;
    const y = j * data.cellSize;
    const position = surface.position([x, y]);
    positions.push(...position);
    if (data.blocked[j][i]) color.copy(obstacle);
    else if (layer === 'risk' && overlay) {
      const sample = overlay.values[Math.floor((y - overlay.y) / overlay.step)]?.[Math.floor((x - overlay.x) / overlay.step)];
      if (sample == null) color.copy(noData);
      else {
        const normalized = Math.sqrt(Math.max(0, Math.min(1, sample / (overlay.rangeMax ?? 40))));
        if (normalized <= 0.52) color.copy(pale).lerp(amber, normalized / 0.52);
        else color.copy(amber).lerp(clay, (normalized - 0.52) / 0.48);
      }
    } else {
      color.copy(green).lerp(deep, (position[1] - surface.low) / Math.max(0.1, surface.high - surface.low));
    }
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
  mesh.computeVertexNormals();
  return mesh;
}

function Camera({ surface, top }: { surface: Surface; top: boolean }) {
  const { camera, gl, size } = useThree();
  const controls = useRef<OrbitControls | null>(null);
  const span = Math.max(surface.width, surface.depth);

  useEffect(() => {
    const orbit = new OrbitControls(camera, gl.domElement);
    orbit.enableDamping = true;
    orbit.minDistance = span * 0.4;
    orbit.maxDistance = span * 4;
    orbit.maxPolarAngle = Math.PI / 2.15;
    orbit.enableRotate = !top;
    const fit = Math.max(1, 1.2 / (size.width / size.height));
    if (top) camera.position.set(0, span * 1.68 * fit, 0.001);
    else camera.position.set(span * 0.80 * fit, span * 0.92 * fit, span * 1.06 * fit);
    orbit.target.set(0, top ? 0 : -span * 0.085, 0);
    if (camera instanceof PerspectiveCamera) camera.updateProjectionMatrix();
    orbit.update();
    controls.current = orbit;
    return () => { controls.current = null; orbit.dispose(); };
  }, [camera, gl, span, top, size.width, size.height]);

  useFrame(() => controls.current?.update());
  return null;
}

function Route({ points, surface, color }: { points?: Point[]; surface: Surface; color: string }) {
  const mesh = useMemo(() => {
    if (!points || points.length < 2) return null;
    const route = new CurvePath<Vector3>();
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1];
      const b = points[i];
      const count = Math.ceil(Math.hypot(a[0] - b[0], a[1] - b[1]) / 0.3);
      let cursor = new Vector3(...surface.position(a, 0.14));
      for (let j = 1; j <= count; j++) {
        const t = j / count;
        const next = new Vector3(...surface.position([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], 0.14));
        route.add(new LineCurve3(cursor, next));
        cursor = next;
      }
    }
    return route.curves.length ? new TubeGeometry(route, Math.min(520, route.curves.length * 2), 0.10, 6, false) : null;
  }, [points, surface]);
  useEffect(() => () => mesh?.dispose(), [mesh]);
  return mesh && <mesh geometry={mesh}><meshBasicMaterial color={color}/></mesh>;
}

function Endpoint({ point, surface, color }: { point: Point; surface: Surface; color: string }) {
  return <group position={surface.position(point, 0.16)}>
    <mesh rotation-x={-Math.PI / 2}><ringGeometry args={[0.42, 0.63, 32]}/><meshBasicMaterial color={color} side={2}/></mesh>
    <mesh position-y={0.3}><cylinderGeometry args={[0.13, 0.13, 0.57, 14]}/><meshStandardMaterial color={color}/></mesh>
    <mesh position-y={0.66}><sphereGeometry args={[0.23, 18, 12]}/><meshStandardMaterial color={color}/></mesh>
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

function World({ terrain, layer, paths, rovers, radius, view, onPoint }: SceneProps) {
  const surface = useMemo(() => surfaceLayout(terrain), [terrain.elevation, terrain.cellSize]);
  const mesh = useMemo(() => terrainMesh(terrain, surface, layer), [terrain.elevation, terrain.overlay, terrain.blocked, terrain.cellSize, surface, layer]);
  useEffect(() => () => mesh.dispose(), [mesh]);

  function choose(event: ThreeEvent<MouseEvent>) {
    if (event.delta > 4 || !onPoint) return;
    event.stopPropagation();
    const point = (n: number, limit: number) => Math.min(limit, Math.max(0, Math.round(n * 100) / 100));
    onPoint([point(event.point.x + surface.width / 2, surface.width), point(surface.depth / 2 - event.point.z, surface.depth)]);
  }

  return <>
    <color attach="background" args={['#f0f2e9']}/>
    <ambientLight intensity={1.65}/>
    <directionalLight position={[-12, 21, 11]} intensity={2.1} color="#ffffff"/>
    <Camera surface={surface} top={view === 'top'}/>
    <mesh position-y={surface.low - 0.56}>
      <boxGeometry args={[surface.width + 0.14, 0.95, surface.depth + 0.14]}/>
      <meshStandardMaterial color="#bac5b2" roughness={1}/>
    </mesh>
    <mesh geometry={mesh} onClick={choose}><meshStandardMaterial vertexColors roughness={0.93}/></mesh>
    <gridHelper args={[Math.max(surface.width, surface.depth) * 1.65, 20, '#bbc7b4', '#dce3d5']} position-y={surface.low - 1.1}/>
    <Route points={paths.sem} color={DEFENSE_COLORS.sem} surface={surface}/>
    <Route points={paths.rp} color={DEFENSE_COLORS.rp} surface={surface}/>
    <Endpoint point={terrain.start} color="#234fd2" surface={surface}/>
    <Endpoint point={terrain.goal} color="#b4511b" surface={surface}/>
    {rovers.sem && <Robot pose={rovers.sem} color={DEFENSE_COLORS.sem} surface={surface} radius={radius}/>}
    {rovers.rp && <Robot pose={rovers.rp} color={DEFENSE_COLORS.rp} surface={surface} radius={radius}/>}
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
  return <SceneBoundary><Canvas camera={{ fov: 39, near: 0.1, far: 230 }} dpr={[1, 1.65]}
    fallback={<p className="scene-error">WebGL không sẵn sàng. Chọn 2D để tiếp tục.</p>}>
    <World {...props}/>
  </Canvas></SceneBoundary>;
}
