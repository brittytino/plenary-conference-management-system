import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

/** A thick tube along a curve, coloured from one end to the other. */
function tube(points: [number, number, number][], radius: number, colors: string[]) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
  const steps = 220, sides = 40;
  const g = new THREE.TubeGeometry(curve, steps, radius, sides);
  const stops = colors.map((c) => new THREE.Color(c));
  const at = (t: number) => {
    const x = t * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(x));
    return stops[i]!.clone().lerp(stops[i + 1]!, x - i);
  };
  const paint: number[] = [];
  for (let i = 0; i <= steps; i++) for (let j = 0; j <= sides; j++) paint.push(...at(i / steps).toArray());
  g.setAttribute("color", new THREE.Float32BufferAttribute(paint, 3));
  return { g, ends: [{ p: curve.getPoint(0), c: stops[0]! }, { p: curve.getPoint(1), c: stops.at(-1)! }], radius };
}
const material = { roughness: 0.38, clearcoat: 0.55, clearcoatRoughness: 0.3, sheen: 0.4 };

function Tube({ points, radius, colors }: { points: [number, number, number][]; radius: number; colors: string[] }) {
  const key = colors.join();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const t = useMemo(() => tube(points, radius, colors), [key]);
  return (
    <group>
      <mesh geometry={t.g}><meshPhysicalMaterial vertexColors {...material} /></mesh>
      {t.ends.map((e, i) => <mesh key={i} position={e.p}><sphereGeometry args={[radius, 40, 40]} /><meshPhysicalMaterial color={e.c} {...material} /></mesh>)}
    </group>
  );
}
/** One and a bit turns of a coil, like a ribbon being curled. */
const coil = (turns: number, r: number, depth: number, squash = 1): [number, number, number][] =>
  Array.from({ length: 40 }, (_, i) => {
    const t = i / 39, a = t * turns * Math.PI * 2;
    return [Math.cos(a) * r * (1 - t * 0.12), Math.sin(a) * r * squash, (t - 0.5) * depth];
  });
const big = coil(1.45, 1.35, 2.3, 0.92);
const small = coil(1.3, 0.95, 1.9);

export function Cross({ color }: { color: string }) {
  return (
    <group>
      {[Math.PI / 4, -Math.PI / 4].map((z) => <mesh key={z} rotation={[0, 0, z]}><capsuleGeometry args={[0.27, 1.35, 20, 48]} /><meshPhysicalMaterial color={color} {...material} /></mesh>)}
    </group>
  );
}
function Environment() {
  const { gl, scene } = useThree();
  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl);
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = env;
    scene.environmentIntensity = 0.55;
    return () => { scene.environment = null; env.dispose(); pmrem.dispose(); };
  }, [gl, scene]);
  return null;
}
export function Lights() {
  return (<><Environment /><directionalLight position={[4, 6, 5]} intensity={2.1} /><directionalLight position={[-5, -2, 3]} intensity={0.7} color="#ffd9c9" /></>);
}

export const SCENE_COLORS = {
  coral: { a: ["#ffc24b", "#ff8a3d", "#f0524a"], b: ["#ef5da8", "#b45be0", "#7a4ae0"], c: "#e8502f" },
  ocean: { a: ["#7fe0e8", "#2f9fe0", "#3b5bdb"], b: ["#8fa8ff", "#5b5bd6", "#3a2fa8"], c: "#0a86c2" },
  forest: { a: ["#e2e06a", "#7cc04a", "#1f8f6a"], b: ["#8fe0b0", "#2fa07a", "#13614f"], c: "#1c8c5e" },
  violet: { a: ["#ffb0d8", "#d65bd0", "#8a4ae0"], b: ["#b8a0ff", "#7a5bea", "#4a2fb8"], c: "#c23a9c" },
};
export type SceneTheme = keyof typeof SCENE_COLORS;

export function Shapes({ theme }: { theme: SceneTheme }) {
  const c = SCENE_COLORS[theme];
  return (
    <>
      <group position={[-0.25, 0.25, 0]} rotation={[0.5, 0.65, 0.35]}><Tube points={big} radius={0.5} colors={c.a} /></group>
      <group position={[1.35, -1.15, -0.2]} rotation={[-0.35, -0.75, 1.1]}><Tube points={small} radius={0.36} colors={c.b} /></group>
    </>
  );
}
function Moving({ theme }: { theme: SceneTheme }) {
  const root = useRef<THREE.Group>(null), knot = useRef<THREE.Group>(null), cross = useRef<THREE.Group>(null);
  const width = useThree((s) => s.viewport.width);
  const pointer = useRef({ x: 0, y: 0 });
  useEffect(() => {
    const move = (e: PointerEvent) => { pointer.current = { x: (e.clientX / innerWidth) * 2 - 1, y: (e.clientY / innerHeight) * 2 - 1 }; };
    addEventListener("pointermove", move);
    return () => removeEventListener("pointermove", move);
  }, []);
  useFrame(({ clock }, dt) => {
    const t = clock.elapsedTime, k = 1 - Math.exp(-dt * 3);
    if (root.current) {
      root.current.rotation.y += (pointer.current.x * 0.35 - root.current.rotation.y) * k;
      root.current.rotation.x += (pointer.current.y * 0.22 - root.current.rotation.x) * k;
    }
    if (knot.current) { knot.current.rotation.z = Math.sin(t * 0.35) * 0.12; knot.current.position.y = Math.sin(t * 0.7) * 0.09; }
    if (cross.current) { cross.current.rotation.set(0.4 + Math.sin(t * 0.5) * 0.3, t * 0.35, 0.2); cross.current.position.y = 1.75 + Math.sin(t * 0.9 + 1) * 0.12; }
  });
  return (
    <group scale={Math.min(1, width / 5.4)}>
      <group ref={root}>
        <group ref={knot}><Shapes theme={theme} /></group>
        <group ref={cross} position={[1.85, 1.75, 0.3]} scale={0.62}><Cross color={SCENE_COLORS[theme].c} /></group>
      </group>
    </group>
  );
}
export default function Scene({ theme, active }: { theme: SceneTheme; active: boolean }) {
  return (
    <Canvas dpr={[1, 1.75]} camera={{ position: [0, 0, 7.6], fov: 38 }} gl={{ alpha: true, antialias: true }} frameloop={active ? "always" : "never"} aria-hidden>
      <Lights />
      <Moving theme={theme} />
    </Canvas>
  );
}
