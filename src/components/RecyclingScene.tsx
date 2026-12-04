// ============================================================================
// RECYCLING SCENE — decorative 3D backdrop: translucent bottles + rising flakes
// Presentation only. No app data, no side effects beyond its own canvas.
// ============================================================================
import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// Parametric PET-bottle silhouette: punt -> body -> shoulder -> neck -> lip
function bottleProfile(height: number, radius: number): THREE.Vector2[] {
  const pts: THREE.Vector2[] = [];
  const N = 64;
  for (let i = 0; i <= N; i++) {
    const t = i / N; // 0 at base, 1 at lip
    let r: number;
    const body = radius * (0.97 + 0.03 * Math.sin(t * Math.PI * 7) * smoothstep(0.08, 0.25, t) * (1 - smoothstep(0.55, 0.68, t)));
    const shoulder = 1 - smoothstep(0.62, 0.86, t);
    const neck = 0.34 + 0.06 * smoothstep(0.92, 1, t); // lip flare
    r = body * shoulder + radius * neck * smoothstep(0.62, 0.86, t);
    const punt = smoothstep(0, 0.06, t); // rounded base
    pts.push(new THREE.Vector2(Math.max(0.001, r * punt), t * height));
  }
  return pts;
}

interface Flake {
  angle: number; orbit: number; y: number; speed: number; rise: number;
  size: number; spin: number; phase: number;
}

export function RecyclingScene({ className }: { className?: string }) {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' });
    } catch {
      return; // no WebGL — the CSS gradient behind remains as the backdrop
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
    renderer.setClearColor(0x000000, 0);
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog(0x0b4d2a, 12, 26);
    const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 60);
    camera.position.set(0, 2.1, 11.5);
    camera.lookAt(0, 1.5, 0);

    // Environment reflections make the plastic read as plastic
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

    // Lighting: soft studio
    scene.add(new THREE.HemisphereLight(0xd8f3dc, 0x062e18, 1.3));
    const key = new THREE.DirectionalLight(0xffffff, 2.6);
    key.position.set(4, 7, 5);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0x95d5b2, 1.6);
    rim.position.set(-6, 3, -4);
    scene.add(rim);

    // Bottles — one group, slowly turning
    const group = new THREE.Group();
    scene.add(group);
    const glass = new THREE.MeshPhysicalMaterial({
      color: 0x51cf66, transmission: 0.92, thickness: 0.7, roughness: 0.08,
      metalness: 0, ior: 1.4, transparent: true, opacity: 0.97,
      clearcoat: 0.7, clearcoatRoughness: 0.2, side: THREE.DoubleSide,
      envMapIntensity: 1.4,
    });
    // Cheap fallback for software/weak GPUs (transmission costs a full backbuffer copy)
    const glassLite = new THREE.MeshPhysicalMaterial({
      color: 0x51cf66, roughness: 0.12, metalness: 0, transparent: true, opacity: 0.55,
      clearcoat: 0.6, clearcoatRoughness: 0.25, side: THREE.DoubleSide, envMapIntensity: 1.3,
    });
    const capMat = new THREE.MeshStandardMaterial({ color: 0xf4f9f4, roughness: 0.45 });
    const bottles: { mesh: THREE.Group; body: THREE.Mesh; bobPhase: number; bobAmp: number }[] = [];
    const placements = [
      { x: -3.6, z: -0.6, h: 3.3, r: 0.64, ry: 0.4 },
      { x: 0.2, z: -2.4, h: 3.9, r: 0.72, ry: 2.2 },
      { x: 3.7, z: -0.5, h: 3.1, r: 0.6, ry: 4.1 },
      { x: -1.7, z: -3.6, h: 2.6, r: 0.5, ry: 1.3 },
      { x: 1.9, z: -3.9, h: 2.8, r: 0.54, ry: 5.2 },
      { x: -5.2, z: -2.2, h: 2.7, r: 0.52, ry: 3.3 },
      { x: 5.3, z: -2.5, h: 2.9, r: 0.55, ry: 0.9 },
    ];
    placements.forEach((p, i) => {
      const b = new THREE.Group();
      const geo = new THREE.LatheGeometry(bottleProfile(p.h, p.r), 40);
      const body = new THREE.Mesh(geo, glass);
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(p.r * 0.36, p.r * 0.36, p.h * 0.055, 24), capMat);
      cap.position.y = p.h * 1.02;
      b.add(body, cap);
      b.position.set(p.x, 0, p.z);
      b.rotation.y = p.ry;
      group.add(b);
      bottles.push({ mesh: b, body, bobPhase: i * 1.7, bobAmp: 0.08 + (i % 3) * 0.03 });
    });

    // Soft glow disc under the bottles
    const glowMat = new THREE.MeshBasicMaterial({ color: 0x1b7a3d, transparent: true, opacity: 0.35, depthWrite: false });
    const glow = new THREE.Mesh(new THREE.CircleGeometry(6.5, 48), glowMat);
    glow.rotation.x = -Math.PI / 2;
    glow.position.y = -0.02;
    scene.add(glow);

    // Flakes — instanced tetrahedra spiralling upward
    const FLAKES = 140;
    const flakeGeo = new THREE.TetrahedronGeometry(1);
    const flakeMat = new THREE.MeshStandardMaterial({ roughness: 0.5, metalness: 0.05 });
    const flakes = new THREE.InstancedMesh(flakeGeo, flakeMat, FLAKES);
    const palette = [0x74c69d, 0x52b788, 0x95d5b2, 0x40aa4c, 0xb7e4c7].map(c => new THREE.Color(c));
    const data: Flake[] = [];
    const rnd = (a: number, b: number) => a + Math.random() * (b - a);
    for (let i = 0; i < FLAKES; i++) {
      data.push({
        angle: rnd(0, Math.PI * 2), orbit: rnd(1.6, 5.6), y: rnd(0, 6.4),
        speed: rnd(0.12, 0.4) * (Math.random() > 0.5 ? 1 : -1), rise: rnd(0.12, 0.34),
        size: rnd(0.04, 0.13), spin: rnd(0.4, 1.6), phase: rnd(0, Math.PI * 2),
      });
      flakes.setColorAt(i, palette[i % palette.length]);
    }
    if (flakes.instanceColor) flakes.instanceColor.needsUpdate = true;
    scene.add(flakes);

    const dummy = new THREE.Object3D();
    const placeFlakes = (t: number, dt: number) => {
      for (let i = 0; i < FLAKES; i++) {
        const f = data[i];
        f.angle += f.speed * dt;
        f.y += f.rise * dt;
        if (f.y > 6.6) f.y = 0;
        const wobble = Math.sin(t * 0.8 + f.phase) * 0.25;
        dummy.position.set(Math.cos(f.angle) * (f.orbit + wobble), f.y, Math.sin(f.angle) * (f.orbit + wobble) - 1.2);
        dummy.rotation.set(t * f.spin + f.phase, f.angle, t * f.spin * 0.7);
        dummy.scale.setScalar(f.size);
        dummy.updateMatrix();
        flakes.setMatrixAt(i, dummy.matrix);
      }
      flakes.instanceMatrix.needsUpdate = true;
    };

    // Mouse parallax
    const target = { x: 0, y: 0 };
    const onPointer = (e: PointerEvent) => {
      target.x = (e.clientX / window.innerWidth - 0.5) * 0.5;
      target.y = (e.clientY / window.innerHeight - 0.5) * 0.3;
    };
    window.addEventListener('pointermove', onPointer);

    const resize = () => {
      const w = host.clientWidth || 1, h = host.clientHeight || 1;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(host);

    let raf = 0;
    let last = performance.now();
    let elapsed = 0;
    let frames = 0;
    let sampledAt = performance.now();
    let degraded = 0; // 0 = full quality, 1 = lite material + dpr 1, 2 = static frame
    const degrade = () => {
      if (degraded === 0) {
        degraded = 1;
        bottles.forEach(b => { b.body.material = glassLite; });
        renderer.setPixelRatio(1);
        resize();
      } else if (degraded === 1) {
        degraded = 2;
        cancelAnimationFrame(raf);
        renderer.render(scene, camera); // leave one calm static frame
      }
    };
    const frame = () => {
      const now = performance.now();
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      elapsed += dt;
      const t = elapsed;
      frames++;
      if (now - sampledAt > 2000) {
        const fps = frames / ((now - sampledAt) / 1000);
        frames = 0; sampledAt = now;
        if (degraded < 2 && fps < 22) degrade();
      }
      group.rotation.y = t * 0.12 + target.x * 0.6;
      bottles.forEach(b => { b.mesh.position.y = Math.sin(t * 0.7 + b.bobPhase) * b.bobAmp; });
      placeFlakes(t, dt);
      camera.position.x += (target.x * 1.6 - camera.position.x) * 0.04;
      camera.position.y += (2.1 - target.y * 1.2 - camera.position.y) * 0.04;
      camera.lookAt(0, 1.5, 0);
      renderer.render(scene, camera);
      if (degraded < 2) raf = requestAnimationFrame(frame);
    };

    if (reduced) {
      placeFlakes(1.2, 0);
      renderer.render(scene, camera); // one calm static frame
    } else {
      const onVis = () => { if (document.hidden) { cancelAnimationFrame(raf); } else if (degraded < 2) { last = performance.now(); raf = requestAnimationFrame(frame); } };
      document.addEventListener('visibilitychange', onVis);
      raf = requestAnimationFrame(frame);
      var cleanupVis = () => document.removeEventListener('visibilitychange', onVis);
    }

    return () => {
      cancelAnimationFrame(raf);
      cleanupVis?.();
      window.removeEventListener('pointermove', onPointer);
      ro.disconnect();
      scene.traverse(o => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => m.dispose());
        }
      });
      glass.dispose();
      glassLite.dispose();
      pmrem.dispose();
      renderer.dispose();
      host.removeChild(renderer.domElement);
    };
  }, []);

  return <div ref={hostRef} className={className} aria-hidden="true" />;
}
