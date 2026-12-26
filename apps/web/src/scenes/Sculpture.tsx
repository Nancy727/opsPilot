import { Canvas, useThree } from '@react-three/fiber';
import { useEffect, useRef } from 'react';
import type * as THREE from 'three';
function Model({ paused, onLost }: { paused: boolean; onLost: () => void }) {
  const g = useRef<THREE.Group>(null), orbit = useRef<THREE.Group>(null), turn = useRef(0), tilt = useRef({ x: 0, y: 0 }), { invalidate, gl } = useThree();
  useEffect(() => { const c = gl.domElement, f = (e: Event) => { e.preventDefault(); onLost(); }; c.addEventListener('webglcontextlost', f); return () => c.removeEventListener('webglcontextlost', f); }, [gl, onLost]);
  useEffect(() => {
    if (paused) return; const max = (5 * Math.PI) / 180, move = (e: PointerEvent) => { tilt.current = { x: (e.clientY / innerHeight - 0.5) * 2 * max, y: (e.clientX / innerWidth - 0.5) * 2 * max }; };
    addEventListener('pointermove', move, { passive: true }); let last = performance.now(), slow = 0;
    const t = setInterval(() => { const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000); slow = now - last > 150 ? slow + 1 : 0; last = now; if (document.hidden || !g.current) return; if (slow > 20) return onLost(); const o = g.current; turn.current += dt; o.rotation.y = Math.sin(turn.current * 0.12) * 0.3; if (orbit.current) orbit.current.rotation.z += dt * 0.1; o.rotation.x += (tilt.current.x - o.rotation.x) * 0.08; o.rotation.z += (-tilt.current.y - o.rotation.z) * 0.08; invalidate(); }, 1000 / 30);
    return () => { clearInterval(t); removeEventListener('pointermove', move); };
  }, [paused, invalidate, onLost]);
  return <group ref={g}><group rotation={[-0.62, 0.35, 0.1]}><mesh><torusGeometry args={[1.5, 0.4, 32, 96]} /><meshStandardMaterial color="#f3ecdc" roughness={0.55} /></mesh><group ref={orbit}>
    {[2.35, 2.75, 3.1].map((r, i) => { const a = 0.7 + i * 2.15, tiltX = 0.1 - i * 0.16; return <group key={r} rotation={[tiltX, 0.18 * i, 0]}><mesh><torusGeometry args={[r, 0.012, 6, 128]} /><meshStandardMaterial color="#3a4640" roughness={0.8} /></mesh><mesh position={[r * Math.cos(a), r * Math.sin(a), 0]}><sphereGeometry args={[0.34 - i * 0.05, 32, 24]} /><meshStandardMaterial color="#a5e6c3" roughness={0.35} /></mesh></group>; })}</group></group></group>;
}
export default function Sculpture({ paused, onLost }: { paused: boolean; onLost: () => void }) {
  return <Canvas aria-hidden="true" orthographic frameloop="demand" dpr={[1, 1.5]} camera={{ position: [4, 3, 6], zoom: 62 }} gl={{ antialias: true, alpha: true, powerPreference: 'low-power' }} style={{ touchAction: 'pan-y', pointerEvents: 'none' }}><ambientLight intensity={1.5} /><directionalLight position={[2, 6, 5]} intensity={2.2} /><directionalLight position={[-5, 1, 2]} intensity={0.6} color="#a5e6c3" /><Model paused={paused} onLost={onLost} /></Canvas>;
}
