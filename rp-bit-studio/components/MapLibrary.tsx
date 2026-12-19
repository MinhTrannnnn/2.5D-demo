'use client';

import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { difficulties, families } from '../../rp-bit-lab/src/model';
import { terrainView, type MapPalette } from '../../rp-bit-lab/src/terrain';
import { number, request, type MapData, type MapInfo, type Point } from './types';

export const personal = (map: MapInfo) => !!map.saved || map.terrainSeed != null;
const level = (map: MapInfo) => map.difficulty ? difficulties[map.difficulty] : map.description;
const label = (map: MapInfo) => map.terrainSeed != null && !map.saved
  ? map.name + ' · ' + map.terrainSeed : map.name;
const coordinates = ([x,y]: Point) => [x,y].map(number).join(' / ');

export function MapLibrary({ maps, current, palette, disabled, onOpen, onDelete }: {
  maps: MapInfo[]; current: string; palette: MapPalette; disabled: boolean;
  onOpen: (id: string) => void; onDelete: (id: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [id, setId] = useState('');
  const [preview, setPreview] = useState<MapData>();
  const [risk, setRisk] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const saved = maps.filter(personal);
  const presets = maps.filter(m => !personal(m));
  const item = maps.find(m => m.id === id);
  const terrain = preview?.id === id ? preview.terrain : undefined;

  function select(next: string) {
    setConfirm(false);
    setError('');
    setId(next);
  }

  useEffect(() => {
    if (!id) return;
    let active = true;
    setLoadError('');
    request<MapData>('/api/maps/' + encodeURIComponent(id))
      .then(data => { if (active) setPreview(data); })
      .catch(e => { if (active) setLoadError(e.message); });
    return () => { active = false; };
  }, [id]);

  useLayoutEffect(() => {
    const node = canvas.current;
    if (!node || !terrain) return;
    const paint = terrainView(node, 'defense');
    const draw = () => paint(terrain, risk ? 'risk' : 'elevation', {}, {}, undefined, palette);
    const resize = new ResizeObserver(draw);
    resize.observe(node);
    draw();
    return () => resize.disconnect();
  }, [terrain, risk, palette]);

  async function remove() {
    setPending(true);
    try {
      await request('/api/maps/' + encodeURIComponent(id), { method: 'DELETE' });
      onDelete(id);
      select(saved.find(m => m.id !== id)?.id ?? presets[0]?.id ?? '');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Không thể xóa bản đồ.');
    } finally { setPending(false); }
  }

  return <>
    <button className="generator-toggle" disabled={disabled || !maps.length} aria-haspopup="dialog"
      onClick={() => {
        select(personal(maps.find(m => m.id === current) ?? presets[0]) ? current : saved[0]?.id ?? current);
        dialog.current?.showModal();
      }}>Chọn bản đồ</button>
    <dialog ref={dialog} className="terrain-generator map-library" aria-labelledby="library-heading"
      onCancel={e => { if (pending) e.preventDefault(); }}
      onClose={() => { select(''); setPreview(undefined); }}>
      <div className="panel-title"><h2 id="library-heading">Chọn bản đồ</h2>
        <button disabled={pending} onClick={() => dialog.current?.close()}>Đóng</button>
      </div>
      <div className="library-grid">
        <div className="map-list">
          {([['Đã lưu và tự sinh', saved], ['Bản đồ mẫu', presets]] as const).map(([title, list]) =>
            <section key={title}><h3>{title} · {list.length}</h3>
              {!list.length && <p className="source">Chưa có bản đồ đã lưu.</p>}
              {list.map(m => <button key={m.id} disabled={pending} aria-pressed={m.id === id} onClick={() => select(m.id)}>
                {label(m)}<small>{m.saved && m.family ? families[m.family] + ' · ' : ''}{level(m)}</small>
              </button>)}
            </section>)}
        </div>
        <div className="map-preview">
          <div className="preview-toggle">
            <button aria-pressed={!risk} onClick={() => setRisk(false)}>Cao độ</button>
            <button aria-pressed={risk} onClick={() => setRisk(true)}>Rủi ro</button>
          </div>
          {terrain ? <>
            <canvas ref={canvas} aria-label="Xem trước bản đồ và hai điểm"/>
            <div className="preview-points"><span>Xuất phát {coordinates(terrain.start)}</span>
              <span>Đích {coordinates(terrain.goal)}</span></div>
          </> : <p role="status">{loadError || 'Đang tải bản đồ…'}</p>}
          {item && <strong>{label(item)} · {level(item)}</strong>}
          {item && <p className="source">Seed {item.seed} · {item.budget ?? 3} giây mỗi thuật toán</p>}
        </div>
      </div>
      {error && <p role="alert" className="inline-error">{error}</p>}
      <div className="generator-buttons">
        {confirm && item ? <>
          <strong role="alert">Xóa “{label(item)}” khỏi máy?</strong>
          <button disabled={pending} onClick={() => setConfirm(false)}>Hủy</button>
          <button className="remove-map" disabled={pending} onClick={remove}>Xác nhận xóa</button>
        </> : <>
          {item && personal(item) && <button className="remove-map" onClick={() => setConfirm(true)}>Xóa bản đồ</button>}
          <button className="primary" disabled={!terrain || pending} onClick={() => {
            onOpen(id); dialog.current?.close();
          }}>Mở để mô phỏng</button>
        </>}
      </div>
    </dialog>
  </>;
}

export function SaveMap({ data, start, goal, seed, budget, compare, disabled, onSave }: {
  data: MapData; start: Point; goal: Point; seed: number; budget: number; compare: boolean;
  disabled: boolean; onSave: (m: MapInfo) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState('');
  useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => setSaved(''), 4000);
    return () => clearTimeout(timer);
  }, [saved]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (pending || !name.trim()) return;
    setPending(true);
    try {
      const map = await request<MapInfo>('/api/maps/save', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ map_id: data.id, name, start, goal, seed, budget_s: budget, compare }),
      });
      onSave(map);
      setSaved(map.name);
      dialog.current?.close();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Không thể lưu bản đồ.');
    } finally { setPending(false); }
  }
  return <>
    <button disabled={disabled} aria-haspopup="dialog" onClick={() => {
      setName((data.saved ? data.name + ' (bản sao)' : label(data) + ' · ' + level(data)).slice(0, 70));
      setError('');
      dialog.current?.showModal();
      dialog.current?.querySelector('input')?.select();
    }}>Lưu bản đồ</button>
    {saved && <p role="status" className="save-notice">Đã lưu “{saved}” trong Chọn bản đồ.</p>}
    <dialog className="terrain-generator" ref={dialog} aria-labelledby="save-heading" onCancel={e => { if (pending) e.preventDefault(); }}>
      <h2 id="save-heading">Lưu bản đồ</h2>
      <form onSubmit={submit}>
        <label>Tên bản đồ<input type="text" required maxLength={70} value={name} disabled={pending} onChange={e => setName(e.target.value)}/></label>
        <p>Xuất phát {coordinates(start)} · Đích {coordinates(goal)}</p>
        <p className="source">Lưu địa hình, hai điểm và thiết lập tìm đường trên máy này.</p>
        {error && <p role="alert" className="inline-error">{error}</p>}
        <div className="generator-buttons">
          <button type="button" disabled={pending} onClick={() => dialog.current?.close()}>Hủy</button>
          <button className="primary" disabled={pending || !name.trim()}>{pending ? 'Đang lưu…' : 'Lưu'}</button>
        </div>
      </form>
    </dialog>
  </>;
}
