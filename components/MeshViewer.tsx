"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

type ViewerOpts = { cameraDistance?: number; autoRotateSpeed?: number };

/** Shared three.js lifecycle: mount a renderer into `containerRef`, load one GLTF, animate,
 *  resize with the container, tear down on unmount. Used by both the inline card viewer and
 *  the fullscreen modal so they never drift out of sync. */
function useGLTFScene(containerRef: RefObject<HTMLDivElement | null>, url: string | null, opts: ViewerOpts = {}) {
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { cameraDistance = 3.4, autoRotateSpeed = 2.4 } = opts;

  useEffect(() => {
    // Reset the loading UI the instant `url` changes, before the async GLTF fetch below
    // starts. Safe to set synchronously here: this effect depends only on `url`/camera opts,
    // never on `loaded`/`error`, so this cannot cascade into another run of itself.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoaded(false);
    setError(null);
    if (!url || !containerRef.current) return;
    const el = containerRef.current;
    const w = el.clientWidth || 400;
    const h = el.clientHeight || 300;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b0d10);
    const camera = new THREE.PerspectiveCamera(38, w / h, 0.01, 1000);
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setSize(w, h);
    el.appendChild(renderer.domElement);

    scene.add(new THREE.HemisphereLight(0xffffff, 0x223344, 2.4));
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(3, 5, 4);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0x66ccff, 1.4);
    rim.position.set(-4, 2, -3);
    scene.add(rim);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.autoRotate = true;
    controls.autoRotateSpeed = autoRotateSpeed;

    const pivot = new THREE.Group();
    scene.add(pivot);

    const renderOnce = () => {
      controls.update();
      renderer.render(scene, camera);
    };

    let disposed = false;
    new GLTFLoader().load(
      url,
      (gltf) => {
        if (disposed) return;
        const model = gltf.scene;
        const box = new THREE.Box3().setFromObject(model);
        const size = box.getSize(new THREE.Vector3());
        const center = box.getCenter(new THREE.Vector3());
        const scale = 2 / Math.max(size.x, size.y, size.z || 1);
        model.position.sub(center);
        model.scale.setScalar(scale);
        pivot.add(model);
        camera.position.set(0, cameraDistance * 0.18, cameraDistance);
        controls.target.set(0, 0, 0);
        // Paint immediately rather than waiting for the next scheduled frame - the loop
        // below can be stalled for a while right after mount (see the rAF note).
        renderOnce();
        setLoaded(true);
      },
      undefined,
      (err) => {
        console.error("GLTF load failed", url, err);
        setError(err instanceof Error ? err.message : "failed to load mesh");
      }
    );

    // requestAnimationFrame is throttled to a near-zero rate by the browser whenever
    // document.visibilityState !== "visible" - true for a backgrounded tab, but ALSO true
    // inside embedded preview panes that report as hidden despite being on-screen. An rAF-only
    // loop can then sit at 0 fps forever and the canvas never receives a first paint. Fall back
    // to a fixed-rate setTimeout loop whenever the page is not visible, and switch back to rAF
    // the moment it is, so the viewer self-heals in either environment.
    let timer = 0;
    let cancelled = false;
    const schedule = () => {
      if (cancelled) return;
      if (document.visibilityState === "visible") {
        timer = requestAnimationFrame(tick);
      } else {
        timer = window.setTimeout(tick, 100);
      }
    };
    const tick = () => {
      renderOnce();
      schedule();
    };
    schedule();

    const onVisible = () => {
      if (document.visibilityState === "visible") renderOnce();
    };
    document.addEventListener("visibilitychange", onVisible);

    const ro = new ResizeObserver(() => {
      const nw = el.clientWidth, nh = el.clientHeight;
      if (!nw || !nh) return;
      camera.aspect = nw / nh;
      camera.updateProjectionMatrix();
      renderer.setSize(nw, nh);
      renderOnce();
    });
    ro.observe(el);

    return () => {
      disposed = true;
      cancelled = true;
      cancelAnimationFrame(timer);
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      ro.disconnect();
      controls.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      if (renderer.domElement.parentElement === el) el.removeChild(renderer.domElement);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, cameraDistance, autoRotateSpeed]);

  return { loaded, error };
}

export default function MeshViewer({
  url,
  status,
  onExpand,
}: {
  url: string | null;
  status: string;
  onExpand?: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const { loaded, error } = useGLTFScene(host, url);

  return (
    <div ref={host} className="relative h-[210px] w-full overflow-hidden rounded-xl bg-[#0b0d10] ring-1 ring-white/10">
      {!url && (
        <div className="absolute inset-0 grid place-items-center">
          <div className="flex flex-col items-center gap-3">
            <div className="h-10 w-10 animate-spin rounded-full border-2 border-white/15 border-t-cyan-300" />
            <span className="text-sm uppercase tracking-[0.2em] text-white/45">{status}</span>
          </div>
        </div>
      )}
      {url && !loaded && !error && (
        <div className="absolute inset-0 grid place-items-center">
          <div className="h-10 w-10 animate-spin rounded-full border-2 border-white/15 border-t-cyan-300" />
        </div>
      )}
      {error && (
        <div className="absolute inset-0 grid place-items-center bg-red-500/10 px-4 text-center">
          <span className="text-sm text-red-300">mesh failed to render: {error}</span>
        </div>
      )}
      {url && (
        <div className="absolute bottom-2.5 left-2.5 flex items-center gap-2">
          {onExpand && (
            <button
              onClick={onExpand}
              title="View fullscreen"
              className="flex items-center gap-1.5 rounded-lg bg-black/60 px-2.5 py-1.5 text-[11px] font-semibold text-white/80 backdrop-blur transition hover:bg-black/80 hover:text-white"
            >
              <ExpandIcon /> Fullscreen
            </button>
          )}
          <a
            href={url}
            download
            title="Download the .glb to open in your default 3D viewer"
            className="flex items-center gap-1.5 rounded-lg bg-black/60 px-2.5 py-1.5 text-[11px] font-semibold text-white/80 backdrop-blur transition hover:bg-black/80 hover:text-white"
          >
            <DownloadIcon /> Download
          </a>
        </div>
      )}
    </div>
  );
}

function ExpandIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M21 16v3a2 2 0 0 1-2 2h-3M3 16v3a2 2 0 0 0 2 2h3" />
    </svg>
  );
}

function DownloadIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 3v12m0 0l-4-4m4 4l4-4M4 19h16" />
    </svg>
  );
}

/** Fullscreen mesh viewer, mounted at the page level. Larger canvas, slower auto-rotate,
 *  and a real download of the GLB (this is a live server response, not a sandboxed artifact). */
export function MeshViewerModal({
  url,
  title,
  subtitle,
  onClose,
}: {
  url: string;
  title: string;
  subtitle?: string;
  onClose: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const { loaded, error } = useGLTFScene(host, url, { cameraDistance: 3.0, autoRotateSpeed: 1.6 });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black/90 backdrop-blur-sm" onClick={onClose}>
      <div className="flex items-center justify-between px-6 py-4" onClick={(e) => e.stopPropagation()}>
        <div>
          <div className="text-2xl font-black text-white">{title}</div>
          {subtitle && <div className="text-sm uppercase tracking-[0.2em] text-white/40">{subtitle}</div>}
        </div>
        <div className="flex items-center gap-3">
          <a
            href={url}
            download
            className="rounded-lg bg-white/10 px-4 py-2 text-sm font-semibold text-white/80 transition hover:bg-white/20 hover:text-white"
          >
            Download GLB
          </a>
          <button
            onClick={onClose}
            className="rounded-lg bg-white/10 px-4 py-2 text-sm font-semibold text-white/80 transition hover:bg-white/20 hover:text-white"
          >
            Close ✕
          </button>
        </div>
      </div>
      <div
        ref={host}
        onClick={(e) => e.stopPropagation()}
        className="relative mx-6 mb-6 flex-1 overflow-hidden rounded-2xl bg-[#0b0d10] ring-1 ring-white/10"
      >
        {!loaded && !error && (
          <div className="absolute inset-0 grid place-items-center">
            <div className="h-12 w-12 animate-spin rounded-full border-2 border-white/15 border-t-cyan-300" />
          </div>
        )}
        {error && (
          <div className="absolute inset-0 grid place-items-center bg-red-500/10">
            <span className="text-base text-red-300">mesh failed to render: {error}</span>
          </div>
        )}
      </div>
      <p className="px-6 pb-4 text-center text-xs text-white/30">drag to orbit · scroll to zoom · esc to close</p>
    </div>
  );
}
