import { Canvas, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import type * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { aim, getMood, type Mood } from './mood';
import { isTalking } from './voice';
const CLAY = '#f3ecdc', MINT = '#a5e6c3', DEEP = '#1f4a3a', GLOW = '#d6ffe8';
const Clay = ({ c }: { c: string }) => <meshStandardMaterial color={c} roughness={0.78} />;
/** Pose targets. Every joint eases towards its target, so moods blend and never snap. */
function pose(m: Mood, t: number, s: number) {
  const p = { y: Math.sin(t * 1.5) * 0.05, squash: 1 + Math.sin(t * 1.5 + 0.6) * 0.012, hx: Math.sin(t * 0.7) * 0.03, hz: Math.sin(t * 0.5) * 0.05, hy: 0, armR: 0.35 + Math.sin(t * 1.5) * 0.05, armL: -0.35 - Math.sin(t * 1.5) * 0.05, eye: 1, spin: 0 };
  if (m === 'wave') { p.armR = 2.5 + Math.sin(s * 11) * 0.32; p.hz = -0.16; p.eye = 0.72; }
  if (m === 'nod') p.hx = Math.sin(Math.min(1, s / 0.75) * Math.PI * 2) * 0.24 + 0.05;
  if (m === 'think') { p.hz = 0.24; p.hx = -0.12; p.hy = 0.22 + Math.sin(s * 1.6) * 0.1; p.armL = -2.05; p.eye = 0.82; }
  if (m === 'cheer') { const b = Math.abs(Math.sin(s * 7)) * Math.max(0, 1 - s / 1.7); p.y = b * 0.34; p.squash = 1 + (b - 0.4) * 0.12; p.armR = 2.55; p.armL = -2.55; p.eye = 0.55; p.spin = Math.min(1, s / 0.9); }
  if (m === 'worry') { p.hz = -0.1; p.hx = 0.16; p.armR = 0.15; p.armL = -0.15; p.eye = 0.86; }
  if (m === 'point') { const a = Math.min(2.2, Math.atan2(Math.abs(aim.x), aim.y)), swing = Math.sin(s * 5) * 0.07; if (aim.x >= 0) p.armR = a + swing; else p.armL = -a - swing; p.hz = aim.x >= 0 ? -0.08 : 0.08; p.eye = 0.9; }
  return p;
}
function Model({ onLost }: { onLost: () => void }) {
  const root = useRef<THREE.Group>(null), head = useRef<THREE.Group>(null), eyes = useRef<THREE.Group>(null), armR = useRef<THREE.Group>(null), armL = useRef<THREE.Group>(null), prop = useRef<THREE.Mesh>(null), mouth = useRef<THREE.Mesh>(null), shade = useRef<THREE.Mesh>(null), { gl, invalidate } = useThree();
  const geo = useMemo(() => ({ head: new RoundedBoxGeometry(1.5, 1.2, 1.15, 6, 0.48), face: new RoundedBoxGeometry(1.14, 0.72, 0.3, 5, 0.15) }), []);
  useEffect(() => () => { geo.head.dispose(); geo.face.dispose(); }, [geo]);
  useEffect(() => { const c = gl.domElement, f = (e: Event) => { e.preventDefault(); onLost(); }; c.addEventListener('webglcontextlost', f); return () => c.removeEventListener('webglcontextlost', f); }, [gl, onLost]);
  useEffect(() => {
    const look = { x: 0, y: 0 }, move = (e: PointerEvent) => { const r = gl.domElement.getBoundingClientRect(); look.x = Math.max(-1, Math.min(1, (e.clientX - r.left - r.width / 2) / 500)); look.y = Math.max(-1, Math.min(1, (e.clientY - r.top - r.height / 2) / 400)); };
    addEventListener('pointermove', move, { passive: true }); let last = performance.now(), t = 0, since = 0, mood: Mood = 'idle', blink = 2.5;
    const id = setInterval(() => {
      const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000); last = now; if (document.hidden || !root.current || !head.current || !eyes.current || !armR.current || !armL.current) return;
      t += dt; since += dt; if (getMood() !== mood) { mood = getMood(); since = 0; } const p = pose(mood, t, since), k = 1 - Math.exp(-dt * 11), to = (v: number, w: number) => v + (w - v) * k, h = head.current.rotation, still = mood === 'think' ? 0.2 : 1; if (mood === 'point') { const d = Math.hypot(aim.x, aim.y) || 1; look.x = aim.x / d; look.y = aim.y / d; }
      root.current.position.y = to(root.current.position.y, p.y); root.current.scale.y = to(root.current.scale.y, p.squash); root.current.rotation.y = mood === 'cheer' ? (1 - (1 - p.spin) ** 3) * Math.PI * 2 - 0.12 : -0.12;
      h.x = to(h.x, p.hx + look.y * 0.22 * still); h.y = to(h.y, p.hy + look.x * 0.45 * still); h.z = to(h.z, p.hz); armR.current.rotation.z = to(armR.current.rotation.z, p.armR); armL.current.rotation.z = to(armL.current.rotation.z, p.armL);
      blink -= dt; if (blink < 0) blink = 2.4 + Math.random() * 3.2; eyes.current.scale.y = blink < 0.13 ? 0.12 : to(Math.max(0.2, eyes.current.scale.y), p.eye); eyes.current.position.x = to(eyes.current.position.x, look.x * 0.07); eyes.current.position.y = to(eyes.current.position.y, mood === 'think' ? 0.08 : -look.y * 0.04);
      if (mouth.current) mouth.current.scale.y = to(mouth.current.scale.y, isTalking() ? 0.5 + Math.abs(Math.sin(t * 9) + Math.sin(t * 13.7) * 0.6) * 1.3 : mood === 'worry' ? 0.12 : mood === 'cheer' ? 1.35 : 1);
      if (prop.current) prop.current.rotation.y += dt * (mood === 'cheer' ? 22 : 5); if (shade.current) { const s = 1 - root.current.position.y * 0.9; shade.current.scale.set(s, s * 0.34, 1); }
      invalidate();
    }, 1000 / 30);
    return () => { clearInterval(id); removeEventListener('pointermove', move); };
  }, [gl, invalidate]);
  return <><mesh ref={shade} position={[0, -1.36, -0.6]} scale={[1, 0.34, 1]}><circleGeometry args={[0.68, 32]} /><meshBasicMaterial color="#0d1a14" transparent opacity={0.16} depthWrite={false} /></mesh>
    <group ref={root}>
      <mesh position={[0, -0.72, 0]} scale={[1, 0.92, 0.88]}><sphereGeometry args={[0.56, 32, 24]} /><Clay c={MINT} /></mesh>
      <mesh position={[0, -0.62, 0.44]} rotation={[-0.12, 0, 0]}><circleGeometry args={[0.12, 24]} /><Clay c={DEEP} /></mesh>
      <group ref={armR} position={[0.5, -0.5, 0.05]} rotation={[0, 0, 0.35]}><mesh position={[0, -0.24, 0]}><capsuleGeometry args={[0.13, 0.24, 6, 14]} /><Clay c={CLAY} /></mesh></group>
      <group ref={armL} position={[-0.5, -0.5, 0.05]} rotation={[0, 0, -0.35]}><mesh position={[0, -0.24, 0]}><capsuleGeometry args={[0.13, 0.24, 6, 14]} /><Clay c={CLAY} /></mesh></group>
      <group ref={head} position={[0, 0.34, 0]}>
        <mesh geometry={geo.head}><Clay c={CLAY} /></mesh><mesh geometry={geo.face} position={[0, -0.02, 0.47]}><meshStandardMaterial color="#17362b" roughness={0.45} /></mesh>
        <group ref={eyes} position={[0, 0, 0]}>{[-0.25, 0.25].map((x) => <mesh key={x} position={[x, 0.03, 0.63]} scale={[1, 1.35, 0.35]}><sphereGeometry args={[0.1, 20, 16]} /><meshBasicMaterial color={GLOW} toneMapped={false} /></mesh>)}</group>
        <mesh ref={mouth} position={[0, -0.14, 0.625]} rotation={[0, 0, Math.PI]}><torusGeometry args={[0.09, 0.022, 8, 20, Math.PI]} /><meshBasicMaterial color={GLOW} toneMapped={false} /></mesh>
        {[-0.79, 0.79].map((x) => <mesh key={x} position={[x, -0.02, 0]} rotation={[0, 0, Math.PI / 2]}><cylinderGeometry args={[0.24, 0.24, 0.2, 28]} /><Clay c={MINT} /></mesh>)}
        <mesh position={[0, 0.7, 0]}><cylinderGeometry args={[0.035, 0.05, 0.22, 12]} /><Clay c={DEEP} /></mesh><mesh ref={prop} position={[0, 0.83, 0]}><boxGeometry args={[0.72, 0.045, 0.13]} /><Clay c={MINT} /></mesh>
      </group>
    </group></>;
}
export default function Character({ onLost }: { onLost: () => void }) {
  return <Canvas aria-hidden="true" frameloop="demand" dpr={[1, 2]} camera={{ position: [0, 0.35, 7.4], fov: 25 }} gl={{ antialias: true, alpha: true, powerPreference: 'low-power' }} style={{ pointerEvents: 'none' }}><ambientLight intensity={1.45} /><directionalLight position={[2.5, 5, 5]} intensity={2.1} /><directionalLight position={[-4, 1, 2]} intensity={0.6} color={MINT} /><Model onLost={onLost} /></Canvas>;
}
