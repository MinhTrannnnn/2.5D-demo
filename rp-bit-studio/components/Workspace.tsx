'use client';

import { MapLibrary, SaveMap, personal } from './MapLibrary';
import dynamic from 'next/dynamic';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type MouseEvent } from 'react';
import { DEFAULT_MAP_PALETTE, MAP_PALETTES, terrainView, type MapPalette } from '../../rp-bit-lab/src/terrain';
import { track } from '../../rp-bit-lab/src/rover';
import { difficulties, families, type Difficulty, type Family } from '../../rp-bit-lab/src/model';
import type { SceneProps } from './Scene';
import { methods, number, request, seconds, turnDensity, type MapData, type MapInfo, type Plan, type Point, type ReplayData, type Results, type Trace } from './types';

const Scene = dynamic(() => import('./Scene'), {
  ssr: false,
  loading: () => <p className="scene-error">Đang dựng địa hình 3D…</p>,
});

type Mode = 'live' | 'replay';
type Endpoint = 'start' | 'goal';
type View = SceneProps['view'] | 'flat';
type Layer = SceneProps['layer'];
const durationDrive = 8500;
const paletteStorageKey = 'rpbit-studio-map-palette';
const groupId = (item: MapInfo) => item.group ?? item.family ?? item.id;

export function Workspace({ mode }: { mode: Mode }) {
  const live = mode === 'live';
  const [catalog, setCatalog] = useState<MapInfo[]>([]);
  const [mapId, setMapId] = useState('');
  const [ready, setReady] = useState(false);
  const [catalogError, setCatalogError] = useState('');
  const [mapError, setMapError] = useState('');
  const [retry, setRetry] = useState(0);
  const [data, setData] = useState<MapData | ReplayData | null>(null);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<View>('three');
  const [layer, setLayer] = useState<Layer>('elevation');
  const [palette, setPalette] = useState<MapPalette>(DEFAULT_MAP_PALETTE);
  const generator = useRef<HTMLDialogElement>(null);
  const [generatorFamily, setGeneratorFamily] = useState<Family>('smooth_obstacles');
  const [generatorDifficulty, setGeneratorDifficulty] = useState<Difficulty>('medium');
  const [terrainSeed, setTerrainSeed] = useState('7300');
  const [generating, setGenerating] = useState(false);
  const [generatorError, setGeneratorError] = useState('');
  const locked = busy || generating;
  const selected = catalog.find(item => item.id === mapId);
  const presets = catalog.filter(item => !personal(item));
  const presetGroups = [...new Map(presets.map(item => [groupId(item), item])).values()];
  const [openCount, setOpenCount] = useState(0);
  const group = selected && !personal(selected) ? groupId(selected) : '';
  const variants = presets.filter(item => groupId(item) === group && item.difficulty != null);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(paletteStorageKey);
      if (saved && Object.hasOwn(MAP_PALETTES, saved)) setPalette(saved as MapPalette);
    } catch {
      // The default palette is available when browser storage is disabled.
    }
  }, []);

  function changePalette(next: MapPalette) {
    setPalette(next);
    try {
      localStorage.setItem(paletteStorageKey, next);
    } catch {
      // The selection still applies to the current workspace.
    }
  }

  useEffect(() => {
    let active = true;
    setCatalogError('');
    // Skip the development-only mount that React immediately cleans up.
    queueMicrotask(async () => {
      if (!active) return;
      try {
        const [allMaps, health] = await Promise.all([
          request<MapInfo[]>('/api/maps'),
          request<{ ready: boolean }>('/api/health'),
        ]);
        if (!active) return;
        const items = live ? allMaps : allMaps.filter(item => !personal(item) && !item.liveOnly);
        setCatalog(items);
        const initial = items.find(item => item.difficulty === 'medium') ?? items[0];
        setMapId(current => items.some(item => item.id === current) ? current : initial?.id ?? '');
        setReady(health.ready);
        if (!items.length) setCatalogError('Danh mục bản đồ đang trống.');
      } catch (error) {
        if (active) setCatalogError(error instanceof Error ? error.message : 'Không tải được danh mục bản đồ.');
      }
    });
    return () => { active = false; };
  }, [live, retry]);

  useEffect(() => {
    if (!mapId) return;
    let active = true;
    setMapError('');
    request<MapData | ReplayData>(`/api/${live ? 'maps' : 'replays'}/${encodeURIComponent(mapId)}`)
      .then(data => { if (active) setData(data); })
      .catch(error => { if (active) setMapError(error.message); });
    return () => { active = false; };
  }, [mapId, live, retry]);

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked) return;
    setGenerating(true);
    setGeneratorError('');
    try {
      const map = await request<MapInfo>('/api/maps/generate', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ family: generatorFamily, difficulty: generatorDifficulty, seed: Number(terrainSeed) }),
      });
      setCatalog(items => items.some(item => item.id === map.id) ? items : [...items, map]);
      setMapId(map.id);
      generator.current?.close();
    } catch (failure) {
      setGeneratorError(failure instanceof TypeError ? 'Mất kết nối với Studio. Hãy thử lại với cùng seed và độ khó.'
        : failure instanceof Error ? failure.message : 'Không thể sinh bản đồ.');
    } finally {
      setGenerating(false);
    }
  }

  return <div className="workspace">
    <div className="workspace-header">
      <h1 className="workspace-heading">{live ? 'Tìm đường trên địa hình 2.5D' : 'Phát lại đường đi của robot'}</h1>
      <section className="panel terrain-controls" aria-label="Chọn bản đồ">
        <div className="map-selectors">
          <label><span>Địa hình</span>
            <select value={group} disabled={locked || !presets.length} onChange={event => {
              const maps = presets.filter(item => groupId(item) === event.target.value);
              const next = maps.find(item => item.difficulty === selected?.difficulty) ?? maps[0];
              if (next) setMapId(next.id);
            }}>
              <option value="" disabled>{presets.length ? selected && personal(selected) ? selected.name : 'Chọn bản đồ mẫu' : 'Đang tải danh mục'}</option>
              {presetGroups.map(item => <option key={groupId(item)} value={groupId(item)}>{item.name}</option>)}
            </select>
          </label>
          {variants.length > 0 && <label><span>Độ khó</span>
            <select value={mapId} disabled={locked} onChange={event => setMapId(event.target.value)}>
              {variants.map(item => item.difficulty && <option key={item.id} value={item.id}>{difficulties[item.difficulty]}</option>)}
            </select>
          </label>}
        </div>
        {live && <>
          <MapLibrary maps={catalog} current={mapId} palette={palette} disabled={locked || !selected}
            onOpen={id => { setMapId(id); setOpenCount(n => n + 1); }}
            onDelete={id => {
              setCatalog(items => items.filter(item => item.id !== id));
              if (id === mapId) setMapId(presets.find(m => m.family === selected?.family && m.difficulty === selected?.difficulty)?.id ?? presets[0].id);
            }}/>
          <button type="button" className="generator-toggle" aria-haspopup="dialog"
            disabled={locked} onClick={() => generator.current?.showModal()}>Tự sinh bản đồ</button>
        </>}
      </section>
    </div>
    {live && <dialog ref={generator} className="terrain-generator" aria-labelledby="terrain-generator-title"
      onCancel={event => { if (generating) event.preventDefault(); }}>
      <h2 id="terrain-generator-title">Tự sinh bản đồ</h2>
      <form id="terrain-generator-form" onSubmit={generate}>
        <label>Họ địa hình
          <select value={generatorFamily} disabled={generating} onChange={event => setGeneratorFamily(event.target.value as Family)}>
            {Object.entries(families).map(([family, name]) => <option key={family} value={family}>{name}</option>)}
          </select>
        </label>
        <label>Độ khó
          <select value={generatorDifficulty} disabled={generating} onChange={event => setGeneratorDifficulty(event.target.value as Difficulty)}>
            {Object.entries(difficulties).map(([difficulty, label]) => <option key={difficulty} value={difficulty}>
              {difficulty === 'medium' ? 'Trung bình' : label}
            </option>)}
          </select>
        </label>
        <label>Seed địa hình
          <input type="number" value={terrainSeed} min={1} max={2147483647} required disabled={generating}
            onChange={event => setTerrainSeed(event.target.value)}/>
        </label>
        {generating && <p className="source" role="status">Đang sinh địa hình và chuẩn bị dữ liệu tìm đường.</p>}
        {generatorError && <p className="inline-error" role="alert">{generatorError}</p>}
        <div className="generator-buttons">
          <button type="button" disabled={generating} onClick={() => generator.current?.close()}>Đóng</button>
          <button type="submit" className="primary" disabled={locked}>{generating ? 'Đang sinh bản đồ…' : 'Sinh bản đồ'}</button>
        </div>
      </form>
    </dialog>}
    {catalogError || mapError ? <div className="message error" role="alert">
      <span>{catalogError || mapError}</span><button onClick={() => setRetry(value => value + 1)}>Thử lại</button>
    </div> : data?.id === mapId ?
      <Workbench key={`${mode}:${mapId}:${openCount}`} onSave={map => setCatalog(items => [map, ...items])} data={data} live={live} ready={ready} busy={busy} setBusy={setBusy}
        generating={generating} view={view} setView={setView} layer={layer} setLayer={setLayer}
        palette={palette} setPalette={changePalette}/>
      : <div className="message" role="status">Đang tải bản đồ…</div>}
  </div>;
}

function useClock(duration: number) {
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const value = useRef(0);
  function seek(at: number) {
    value.current = Math.max(0, Math.min(duration, at));
    setTime(value.current);
    setPlaying(false);
  }
  useEffect(() => {
    if (!playing) return;
    const started = performance.now();
    const offset = value.current === duration ? 0 : value.current;
    let frame = 0;
    function tick(now: number) {
      value.current = Math.min(duration, offset + now - started);
      setTime(value.current);
      if (value.current < duration) frame = requestAnimationFrame(tick);
      else setPlaying(false);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [duration, playing]);
  return { time, seek, playing, toggle: () => setPlaying(on => !on) };
}

function Workbench({ data, onSave, live, ready, busy, setBusy, generating, view, setView, layer, setLayer, palette, setPalette }: {
  data: MapData | ReplayData; live: boolean; ready: boolean; busy: boolean; setBusy: (busy: boolean) => void;
  generating: boolean; onSave: (map: MapInfo) => void;
  view: View; setView: (view: View) => void; layer: Layer; setLayer: (layer: Layer) => void;
  palette: MapPalette; setPalette: (palette: MapPalette) => void;
}) {
  const region = useRef<HTMLDivElement>(null);
  const controller = useRef<AbortController | null>(null);
  const [start, setStart] = useState(data.terrain.start);
  const [goal, setGoal] = useState(data.terrain.goal);
  const [placing, setPlacing] = useState<Endpoint | null>(null);
  const [footprint, setFootprint] = useState(false);
  const [compare, setCompare] = useState(data.compare ?? true);
  const [seed, setSeed] = useState(data.seed);
  const [budget, setBudget] = useState(data.budget ?? 3);
  const [result, setResult] = useState<Results>('results' in data ? data.results : {});
  const [error, setError] = useState('');
  const [timeline, setTimeline] = useState<'drive' | 'search'>('drive');
  const [expanded, setExpanded] = useState(false);
  const [immersive, setImmersive] = useState(false);
  const search = timeline === 'search';
  const comparison = live || ('results' in data && data.results.putn_pf_rrtstar != null);
  const methodKeys = (Object.keys(methods) as (keyof typeof methods)[])
    .filter(key => key === 'rp' || (compare && (key !== 'putn' || comparison)));
  const duration = search ? Math.max(1, ...methodKeys.map(key => result[methods[key].id]?.time_ms ?? 0)) : durationDrive;
  const clock = useClock(duration);
  const terrain = useMemo(() => ({ ...data.terrain, start, goal }), [data.terrain, start, goal]);
  const tracks = useMemo(() => ({
    rp: track(result.rp_bit?.finalPath ?? []),
    sem: track(result.sem_rrtstar?.finalPath ?? []),
    putn: track(result.putn_pf_rrtstar?.finalPath ?? []),
  }), [result]);
  const resultAvailable = methodKeys.some(key => result[methods[key].id]);
  const longest = Math.max(...methodKeys.map(key => tracks[key].length));
  const playable = longest > 0;
  const distance = longest * clock.time / durationDrive;

  useEffect(() => () => {
    if (controller.current) {
      controller.current.abort();
      setBusy(false);
    }
  }, [setBusy]);

  useEffect(() => {
    const changed = () => setExpanded(document.fullscreenElement === region.current);
    document.addEventListener('fullscreenchange', changed);
    return () => document.removeEventListener('fullscreenchange', changed);
  }, []);

  async function toggleFullscreen() {
    if (document.fullscreenElement === region.current) await document.exitFullscreen();
    else if (immersive) setImmersive(false);
    else {
      try { await region.current?.requestFullscreen(); }
      catch { setImmersive(true); }
    }
  }

  useEffect(() => {
    function key(event: KeyboardEvent) {
      if (document.querySelector('dialog[open]') || event.repeat || event.ctrlKey || event.altKey || event.metaKey || event.defaultPrevented) return;
      if (event.target instanceof Element && event.target.closest('input, select, textarea, [contenteditable]')) return;
      if (event.key.toLowerCase() === 'f') { event.preventDefault(); void toggleFullscreen(); }
      if (event.key === 'Escape') { setImmersive(false); setPlacing(null); }
    }
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [immersive]);

  function pathAt(trace?: Trace) {
    if (!trace) return undefined;
    if (!search || clock.time >= (trace.time_ms ?? duration)) return trace.finalPath;
    return trace.snapshots.findLast(snapshot => snapshot.ms <= clock.time)?.path;
  }
  const paths = Object.fromEntries(methodKeys.map(key => [key, pathAt(result[methods[key].id])]));
  const rovers = search ? {} : {
    rp: tracks.rp.at(distance) ?? { point: start, heading: Math.atan2(start[1] - goal[1], goal[0] - start[0]) },
    sem: compare ? tracks.sem.at(distance) : undefined,
    putn: compare ? tracks.putn.at(distance) : undefined,
  };

  function clearResult() {
    setResult({});
    clock.seek(0);
    setTimeline('drive');
    setError('');
  }

  function changePoint(which: Endpoint, point: Point) {
    if (busy) return;
    (which === 'start' ? setStart : setGoal)(point);
    clearResult();
  }

  function receivePoint(point: Point) {
    if (!placing) return;
    changePoint(placing, point);
    setPlacing(null);
  }

  async function run() {
    if (!ready || busy || generating || controller.current) return;
    const requestController = new AbortController();
    controller.current = requestController;
    setBusy(true);
    clearResult();
    setPlacing(null);
    try {
      const job = await request<Plan>('/api/plans', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: requestController.signal,
        body: JSON.stringify({ map_id: data.id, start, goal, seed, budget_s: budget, compare }),
      });
      if (!requestController.signal.aborted) setResult(job.results);
    } catch (failure) {
      if (!requestController.signal.aborted) setError(failure instanceof Error ? failure.message : 'Lượt tính thất bại.');
    } finally {
      if (controller.current === requestController) controller.current = null;
      if (!requestController.signal.aborted) setBusy(false);
    }
  }

  function changeMode(next: typeof timeline) {
    clock.seek(0);
    setTimeline(next);
  }

  const detail = search ? 'Các đường xuất hiện tại mốc công bố trong nhật ký tìm kiếm.'
    : footprint ? 'Vòng kiểm tra được vẽ đúng theo tỉ lệ bản đồ.'
      : 'Robot được phóng lớn để dễ quan sát và di chuyển cùng tốc độ minh họa.';
  const pointHandler = live && placing && !busy ? receivePoint : undefined;
  const mapLayer = layer === 'risk' && !terrain.overlay ? 'elevation' : layer;
  const scene = { terrain, layer: mapLayer, palette, paths, rovers, radius: footprint ? data.footprintRadius : undefined, onPoint: pointHandler };
  const colors = MAP_PALETTES[palette];
  const paletteGradient = `linear-gradient(90deg, ${colors[mapLayer].join(', ')})`;
  return <div ref={region} className={`studio-region${immersive ? ' studio-immersive' : ''}`}>
    <div className="workbench">
      <section className="panel map-panel" aria-label="Bản đồ tương tác">
        <div className="map-toolbar">
          <div className="segments" aria-label="Góc nhìn">
            {([['three', 'Góc nghiêng'], ['top', 'Từ trên'], ['flat', '2D']] as const).map(([id, label]) =>
              <button key={id} aria-pressed={view === id} onClick={() => setView(id)}>{label}</button>)}
          </div>
          <div className="segments" aria-label="Lớp bản đồ">
            <button aria-pressed={mapLayer === 'risk'} disabled={!terrain.overlay} onClick={() => setLayer('risk')}>Rủi ro</button>
            <button aria-pressed={mapLayer === 'elevation'} onClick={() => setLayer('elevation')}>Cao độ</button>
          </div>
          <label className="map-palette">
            <span>Bảng màu</span>
            <select value={palette} onChange={event => setPalette(event.target.value as MapPalette)}>
              {Object.entries(MAP_PALETTES).map(([id, options]) => <option key={id} value={id}>{options.label}</option>)}
            </select>
          </label>
          <button className="fullscreen" aria-keyshortcuts="F" aria-pressed={expanded || immersive} onClick={() => void toggleFullscreen()}>
            <span className="full-icon" aria-hidden="true"/>{expanded || immersive ? 'Thoát toàn màn hình' : 'Toàn màn hình'}
          </button>
        </div>
        <div className={`map-stage${pointHandler ? ' placing' : ''}`} style={{ backgroundColor: colors.background }}>
          {view === 'flat' ? <FlatMap {...scene}/> : <Scene {...scene} view={view}/>}
          <div className="map-overlay map-name"><strong>{data.name}</strong>
            <span>{data.difficulty && `${difficulties[data.difficulty]} · `}
              {number((terrain.elevation[0].length - 1) * terrain.cellSize)} × {number((terrain.elevation.length - 1) * terrain.cellSize)} m</span>
            {data.terrainSeed != null && <span>Seed địa hình {data.terrainSeed}</span>}
          </div>
          <div className="map-overlay heat-key"><strong>{mapLayer === 'risk' ? 'Rủi ro' : 'Cao độ'}</strong>
            <i style={{ background: paletteGradient }}/><span>Thấp <b>Cao</b></span>
          </div>
          {pointHandler && <span className="place-hint">Chọn vị trí {placing === 'start' ? 'xuất phát' : 'đích'} trên địa hình</span>}
        </div>
        <div className="map-legends">
          {methodKeys.map(key => <span key={key}><i className={`legend-line ${key}`}/>{methods[key].name}</span>)}
          <span><i className="point-dot start"/>Xuất phát</span>
          <span><i className="point-dot goal"/>Đích</span>
          <span><i className="point-dot blocked" style={{ backgroundColor: colors.blocked }}/>Ô bị chặn</span>
          {mapLayer === 'risk' && <span><i className="point-dot no-data"/>Thiếu dữ liệu rủi ro</span>}
          <label className="check footprint"><input type="checkbox" checked={footprint} onChange={event => setFootprint(event.target.checked)}/>
            Vòng kiểm tra {number(data.footprintRadius)} m</label>
        </div>
        <div className="transport">
          <div className="segments" aria-label="Dòng thời gian">
            <button aria-pressed={!search} disabled={busy} onClick={() => changeMode('drive')}>Robot</button>
            <button aria-pressed={search} disabled={!resultAvailable || busy} onClick={() => changeMode('search')}>Tìm kiếm</button>
          </div>
          <button className="play" disabled={busy || (search ? !resultAvailable : !playable)} onClick={clock.toggle}>
            <i className={clock.playing ? 'pause-icon' : 'play-icon'} aria-hidden="true"/>
            {clock.playing ? 'Tạm dừng' : search ? 'Phát tìm kiếm' : 'Phát robot'}
          </button>
          <input className="timeline" type="range" aria-label={search ? 'Mốc tìm kiếm' : 'Tiến độ robot'}
            disabled={busy || (search ? !resultAvailable : !playable)} min={0} max={duration} step="any" value={clock.time}
            onChange={event => clock.seek(Number(event.target.value))}/>
          <output>{search ? seconds(clock.time) : `${Math.round(100 * clock.time / durationDrive)}%`}</output>
        </div>
        <p className="map-detail">{detail}</p>
      </section>
      <div className="side-stack">
        <section className="panel setup">
          <div className="panel-title"><h2>{live ? 'Thiết lập lượt chạy' : 'Ca phát lại'}</h2>
            <span className={`tag ${live && !ready ? 'tag-muted' : ''}`}>{live ? ready ? 'Worker C++' : 'Worker chưa sẵn sàng' : data.id.startsWith('demo_') ? 'Demo · 3 giây' : 'Benchmark v8'}</span>
          </div>
          {live ? <>
            <div className="point-list">
              <PointControl name="Xuất phát" kind="start" value={start} selected={placing === 'start'} onSelect={() => setPlacing(placing === 'start' ? null : 'start')} onChange={point => changePoint('start', point)} disabled={busy}/>
              <PointControl name="Đích" kind="goal" value={goal} selected={placing === 'goal'} onSelect={() => setPlacing(placing === 'goal' ? null : 'goal')} onChange={point => changePoint('goal', point)} disabled={busy}/>
            </div>
            <div className="parameters">
              <label>Seed<input aria-label="Seed" type="number" value={seed} disabled={busy} min={1} max={2147483647}
                onChange={event => { setSeed(Number(event.target.value)); clearResult(); }}/></label>
              <label>Trần mỗi thuật toán<select aria-label="Trần thời gian" value={budget} disabled={busy}
                onChange={event => { setBudget(Number(event.target.value)); clearResult(); }}>
                <option value="1">1 giây</option><option value="3">3 giây</option><option value="5">5 giây</option>
              </select></label>
            </div>
          </> : <p className="source">Seed {data.seed} · {data.id}</p>}
          <label className="check compare"><input type="checkbox" checked={compare} disabled={busy}
            onChange={event => { setCompare(event.target.checked); if (live) clearResult(); else clock.seek(0); }}/>
            {comparison ? 'Đối chiếu SEM-RRT* và PUTN' : 'Đối chiếu SEM-RRT*'}</label>
          {live && <div className="map-actions">
            <button className="primary run" disabled={busy || generating || !ready || seed < 1 || !Number.isInteger(seed)} onClick={() => void run()}>
              {busy ? 'Đang tính…' : 'Tìm đường'}
            </button>
            <SaveMap data={data} start={start} goal={goal} seed={seed} budget={budget} compare={compare}
              disabled={busy || generating || !ready || !Number.isInteger(seed) || seed < 1 || seed > 2147483647} onSave={onSave}/>
          </div>}
          {error && <p className="inline-error" role="alert">{error}</p>}
        </section>
        <section className="panel metrics-panel" aria-label="Kết quả lượt chạy">
          <div className="panel-title"><h2>Kết quả lượt chạy</h2></div>
          {busy ? <p className="source" role="status">Đang chạy planner và kiểm chứng đường cuối.</p>
            : resultAvailable ? <Metrics result={result} methodKeys={methodKeys} time={search ? clock.time : undefined}/>
              : <p className="source">Kết quả sẽ xuất hiện sau khi chạy thuật toán.</p>}
        </section>
      </div>
    </div>
  </div>;
}

function PointControl({ name, kind, value, selected, onSelect, onChange, disabled }: {
  name: string; kind: Endpoint; value: Point; selected: boolean; onSelect: () => void;
  onChange: (point: Point) => void; disabled: boolean;
}) {
  return <div className="point-control">
    <button className="point-pick" aria-label={`Đặt điểm ${name.toLowerCase()} trên bản đồ`} aria-pressed={selected} onClick={onSelect} disabled={disabled}>
      <i className={`point-dot ${kind}`}/>{name}
    </button>
    {([0, 1] as const).map(index => <label key={index}><span>{index === 0 ? 'x' : 'y'}</span>
      <input type="number" step="0.01" min={0} aria-label={`${index === 0 ? 'X' : 'Y'} ${name.toLowerCase()}`} value={value[index]} disabled={disabled}
        onChange={event => {
          const next = event.target.valueAsNumber;
          if (Number.isFinite(next)) onChange(index === 0 ? [next, value[1]] : [value[0], next]);
        }}/>
    </label>)}
  </div>;
}

function Metrics({ result, methodKeys, time }: {
  result: Results; methodKeys: (keyof typeof methods)[]; time?: number;
}) {
  function status(trace?: Trace) {
    if (!trace) return '—';
    if (time !== undefined && time < (trace.time_ms ?? 0)) {
      return trace.snapshots.some(snapshot => snapshot.ms <= time) ? 'Đã có đường' : 'Đang tìm';
    }
    if (trace.finalPath.length) return 'Hợp lệ';
    if (trace.status === 'NATIVE_MODEL_REJECTED') return 'Điểm bị từ chối';
    if (trace.status === 'INVALID_PATH') return 'Đường bị loại';
    return 'Chưa có đường';
  }
  const label = (trace?: Trace) => trace?.termination === 'CONVERGED_NO_IMPROVEMENT' ? 'Hội tụ'
    : trace?.termination === 'TIME_BUDGET' ? 'Hết giờ' : '—';
  const rows: [string, (trace?: Trace) => string][] = [
    ['Trạng thái', status], ['Chiều dài', trace => trace?.apl != null ? number(trace.apl) + ' m' : '—'],
    ['Rủi ro PRI', trace => number(trace?.pri)], ['STI', trace => turnDensity(trace?.sti)],
    ['Dừng sau', trace => seconds(trace?.time_ms)], ['Lý do dừng', label],
  ];
  return <table className="metrics"><thead><tr><th scope="col">Chỉ số</th>
      {methodKeys.map(key => <th key={key} scope="col" className={`${key}-text`}>{methods[key].name}</th>)}</tr></thead>
      <tbody>{rows.map(([name, render]) => <tr key={name}><th scope="row">
        {name === 'STI' ? <abbr title="Số lần đổi hướng XY trên 30° trên mỗi mét đường bám địa hình">STI</abbr> : name}
      </th>
        {methodKeys.map(key => <td key={key}>{render(result[methods[key].id])}</td>)}</tr>)}</tbody>
    </table>;
}

function FlatMap({ terrain, layer, palette, paths, rovers, radius, onPoint }: Omit<SceneProps, 'view'>) {
  const ref = useRef<HTMLCanvasElement>(null);
  const draw = useRef<ReturnType<typeof terrainView> | null>(null);
  const current = useRef<Parameters<ReturnType<typeof terrainView>>>([terrain, layer, paths, rovers, radius ? { radius } : undefined, palette]);
  useLayoutEffect(() => {
    const node = ref.current!;
    const painter = terrainView(node, 'defense');
    draw.current = painter;
    const size = new ResizeObserver(() => painter(...current.current));
    size.observe(node);
    return () => { draw.current = null; size.disconnect(); };
  }, []);
  useLayoutEffect(() => {
    current.current = [terrain, layer, paths, rovers, radius ? { radius } : undefined, palette];
    draw.current?.(...current.current);
  }, [terrain, layer, paths, rovers, radius, palette]);

  function choose(event: MouseEvent<HTMLCanvasElement>) {
    if (!onPoint) return;
    const box = event.currentTarget.getBoundingClientRect();
    const width = (terrain.elevation[0].length - 1) * terrain.cellSize;
    const height = (terrain.elevation.length - 1) * terrain.cellSize;
    const scale = Math.min((box.width - 46) / width, (box.height - 36) / height);
    if (scale <= 0) return;
    const x = (event.clientX - box.left - (box.width - width * scale) / 2) / scale;
    const y = ((box.height + height * scale) / 2 - event.clientY + box.top) / scale;
    if (x >= 0 && y >= 0 && x <= width && y <= height) onPoint([Math.round(x * 100) / 100, Math.round(y * 100) / 100]);
  }
  return <canvas className="flat-map" ref={ref} onClick={choose} role="img" aria-label="Bản đồ 2D của địa hình và tuyến đi"/>;
}
