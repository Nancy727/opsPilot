import { Canvas, useThree } from '@react-three/fiber';
import { statusColor, type UiStatus } from '@opspilot/ui';
import { useEffect, useMemo, useRef, type RefObject } from 'react';
import * as THREE from 'three';
import { positions } from './project';
export interface SceneNode { id: string; status: UiStatus; dependencies: string[]; parent?: string | undefined }
const css = (v: string) => { const n = /var\((--[\w-]+)\)/.exec(v)?.[1] ?? v; return new THREE.Color(getComputedStyle(document.documentElement).getPropertyValue(n).trim() || '#888'); };
function Node({ status }: { status: UiStatus }) {
  const color = useMemo(() => css(statusColor(status)), [status]);
  // Stationary outline that always faces the viewer.
  if (status === 'down') return <group name="face"><mesh rotation={[0, 0, Math.PI / 2]}><torusGeometry args={[0.36, 0.045, 8, 3]} /><meshBasicMaterial color={color} /></mesh><mesh position={[0, 0.03, 0]}><boxGeometry args={[0.055, 0.2, 0.055]} /><meshBasicMaterial color={color} /></mesh><mesh position={[0, -0.13, 0]}><boxGeometry args={[0.055, 0.055, 0.055]} /><meshBasicMaterial color={color} /></mesh></group>;
  if (status === 'healthy') return <mesh><sphereGeometry args={[0.24, 24, 16]} /><meshStandardMaterial color={color} roughness={0.6} /></mesh>;
  if (status === 'degraded' || status === 'suspect' || status === 'recovering') return <mesh><octahedronGeometry args={[0.32]} /><meshStandardMaterial color={color} roughness={0.6} /></mesh>;
  return <lineSegments><edgesGeometry args={[new THREE.BoxGeometry(0.42, 0.42, 0.42)]} /><lineBasicMaterial color={color} /></lineSegments>;
}
function Link({ a, b, directed }: { a: THREE.Vector3; b: THREE.Vector3; directed?: boolean }) {
  const obj = useMemo(() => {
    const g = new THREE.BufferGeometry().setFromPoints([a, b]), l = new THREE.Line(g, directed ? new THREE.LineDashedMaterial({ color: css('--ink'), dashSize: 0.14, gapSize: 0.09 }) : new THREE.LineBasicMaterial({ color: css('--control') })); if (directed) l.computeLineDistances(); return l;
  }, [a, b, directed]);
  useEffect(() => () => { obj.geometry.dispose(); (obj.material as THREE.Material).dispose(); }, [obj]);
  const tip = useMemo(() => b.clone().lerp(a, 0.16), [a, b]), q = useMemo(() => new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()), [a, b]);
  return <><primitive object={obj} />{directed && <mesh position={tip} quaternion={q}><coneGeometry args={[0.09, 0.24, 10]} /><meshBasicMaterial color={css('--ink')} /></mesh>}</>;
}
function Driver({ api, scale, onLost, onReady, group }: { api: RefObject<((turn: number) => void) | null>; scale: number; onLost: () => void; onReady: () => void; group: RefObject<THREE.Group | null> }) {
  const { invalidate, camera, gl } = useThree();
  useEffect(() => { (camera as THREE.OrthographicCamera).zoom = scale; camera.updateProjectionMatrix(); invalidate(); }, [camera, scale, invalidate]);
  useEffect(() => { api.current = (t) => { const g = group.current; if (g) { g.rotation.y = -t; const q = g.quaternion.clone().invert().multiply(camera.quaternion); g.traverse((o) => { if (o.name === 'face') o.quaternion.copy(q); }); } invalidate(); }; onReady(); return () => { api.current = null; }; }, [api, invalidate, group, camera, onReady]);
  useEffect(() => { const c = gl.domElement, f = (e: Event) => { e.preventDefault(); onLost(); }; c.addEventListener('webglcontextlost', f); return () => c.removeEventListener('webglcontextlost', f); }, [gl, onLost]);
  return null;
}
export default function MapScene({ nodes, scale, api, onLost, onReady }: { nodes: SceneNode[]; scale: number; api: RefObject<((turn: number) => void) | null>; onLost: () => void; onReady: () => void }) {
  const group = useRef<THREE.Group>(null), pos = useMemo(() => positions(nodes).map((p) => new THREE.Vector3(...p)), [nodes]), hub = useMemo(() => new THREE.Vector3(), []);
  return <Canvas orthographic frameloop="demand" dpr={[1, 1.5]} camera={{ position: [4, 3, 6], zoom: scale }} gl={{ antialias: true, alpha: true, powerPreference: 'low-power' }} style={{ touchAction: 'pan-y' }} aria-hidden="true" onCreated={({ gl }) => gl.setClearColor(0, 0)}>
    <Driver api={api} scale={scale} onLost={onLost} onReady={onReady} group={group} /><ambientLight intensity={1.6} /><directionalLight position={[3, 6, 4]} intensity={1.8} />
    <group ref={group}>
      <mesh><cylinderGeometry args={[0.42, 0.42, 0.18, 32]} /><meshStandardMaterial color={css('--accent')} roughness={0.7} /></mesh>
      {nodes.map((n, i) => <group key={n.id}><Link a={n.parent ? pos[Math.max(0, nodes.findIndex((x) => x.id === n.parent))]! : hub} b={pos[i]!} /><group position={pos[i]!} scale={n.parent ? 0.7 : 1}><Node status={n.status} /></group>{n.dependencies.map((d) => { const j = nodes.findIndex((x) => x.id === d); return j < 0 ? null : <Link key={d} a={pos[i]!} b={pos[j]!} directed />; })}</group>)}
    </group>
  </Canvas>;
}
