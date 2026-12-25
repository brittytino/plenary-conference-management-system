/* Renders the still 3D images in public/shapes. See render-shapes.mjs. */
import { Canvas } from "@react-three/fiber";
import { createRoot } from "react-dom/client";
import { Cross, Lights, SCENE_COLORS, Shapes, type SceneTheme } from "../src/components/Scene";

const q = new URLSearchParams(location.search);
const theme = (q.get("theme") ?? "coral") as SceneTheme;
const what = q.get("what");
createRoot(document.getElementById("root")!).render(
  <div style={{ width: 900, height: 900 }}>
    <Canvas gl={{ alpha: true, antialias: true, preserveDrawingBuffer: true }} camera={{ position: [0, 0, what === "cross" ? 3.3 : 7.6], fov: 38 }}>
      <Lights />
      {what === "cross" ? <group rotation={[0.35, 0.5, 0.12]}><Cross color={SCENE_COLORS[theme].c} /></group> : <><Shapes theme={theme} />{what === "hero" && <group position={[1.75, 1.7, 0.3]} rotation={[0.4, 0.6, 0.2]} scale={0.6}><Cross color={SCENE_COLORS[theme].c} /></group>}</>}
    </Canvas>
  </div>,
);
