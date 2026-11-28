import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Engine, type ViewConfig } from './engine/Engine';

const Ctx = createContext<Engine | null>(null);

export function EngineProvider({ children, onFps }: { children: ReactNode; onFps?: (fps: number) => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [engine, setEngine] = useState<Engine | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fpsRef = useRef(onFps);
  fpsRef.current = onFps;

  useEffect(() => {
    let e: Engine;
    try {
      e = new Engine(canvasRef.current!);
    } catch (err) {
      setError(String(err));
      return;
    }
    e.onFrame = (f) => fpsRef.current?.(f);
    e.start();
    if (import.meta.env.DEV) (window as unknown as { __engine: Engine }).__engine = e;
    setEngine(e);
    return () => {
      e.dispose();
      setEngine(null);
    };
  }, []);

  return (
    <>
      <canvas ref={canvasRef} className="pointer-events-none fixed inset-0 z-0 h-full w-full" />
      {error && <div className="fixed inset-x-0 top-20 z-50 mx-auto max-w-lg rounded bg-red-100 p-4 text-sm text-red-900">WebGL2 is required. {error}</div>}
      <Ctx.Provider value={engine}>{children}</Ctx.Provider>
    </>
  );
}

export function useEngine() {
  return useContext(Ctx);
}

/** A DOM rectangle that the shared WebGL canvas renders into. */
export function Viewport({ a, b, split, className, children }: { a: ViewConfig; b?: ViewConfig; split?: number; className?: string; children?: ReactNode }) {
  const engine = useEngine();
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  const key = JSON.stringify([a, b, split]);
  useEffect(() => {
    if (!engine || !ref.current) return;
    engine.setView(id, { el: ref.current, a, b, split });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, id, key]);
  useEffect(() => () => engine?.setView(id, null), [engine, id]);
  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}

/**
 * Makes `ref`'s element the orbit-control surface. Pointer-downs on interactive children
 * (buttons, inputs, [data-no-orbit]) are stopped in the capture phase so OrbitControls
 * doesn't grab the pointer and swallow their clicks.
 */
export function useOrbitSurface(ref: React.RefObject<HTMLElement | null>) {
  const engine = useEngine();
  useEffect(() => {
    const el = ref.current;
    if (!engine || !el) return;
    const guard = (e: PointerEvent) => {
      if ((e.target as HTMLElement).closest('button, input, select, a, [data-no-orbit]')) e.stopPropagation();
    };
    el.addEventListener('pointerdown', guard, { capture: true });
    engine.setControlElement(el);
    return () => {
      el.removeEventListener('pointerdown', guard, { capture: true });
      engine.setControlElement(null);
    };
  }, [engine, ref]);
}
