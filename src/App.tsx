import { useCallback, useEffect, useState } from 'react';
import { EngineProvider, useEngine } from './EngineContext';
import { Gallery } from './components/Gallery';
import { Studio } from './components/Studio';
import { defaultParams, PRESETS, type Params, type ParamValue, type TechniqueId, type ViewMode } from './techniques';

type Mode = 'gallery' | 'studio';

export default function App() {
  const [fps, setFps] = useState(0);
  return (
    <EngineProvider onFps={setFps}>
      <Shell fps={fps} />
    </EngineProvider>
  );
}

function Shell({ fps }: { fps: number }) {
  const engine = useEngine();
  const [mode, setMode] = useState<Mode>('gallery');
  const [params, setParams] = useState<Params>(defaultParams);
  const [stack, setStack] = useState<TechniqueId[]>(PRESETS[0].stack);
  const [focus, setFocus] = useState<TechniqueId>('toon');
  const [viewMode, setViewMode] = useState<ViewMode>('solo');
  const [debug, setDebug] = useState(0);
  const [orbit, setOrbit] = useState(false);
  const [hiDpi, setHiDpi] = useState(true);

  useEffect(() => { engine?.setParams(params); }, [engine, params]);
  useEffect(() => { engine?.setAutoOrbit(orbit); }, [engine, orbit]);
  useEffect(() => { engine?.setPixelRatio(hiDpi ? Math.min(window.devicePixelRatio || 1, 2) : 1); }, [engine, hiDpi]);

  const setParam = useCallback((k: string, v: ParamValue) => setParams((p) => ({ ...p, [k]: v })), []);
  const mergeParams = useCallback((m: Params) => setParams((p) => ({ ...p, ...m })), []);
  const resetParams = useCallback((keys?: string[]) => {
    const d = defaultParams();
    setParams((p) => {
      if (!keys) return d;
      const n = { ...p };
      for (const k of keys) n[k] = d[k];
      return n;
    });
  }, []);

  const openTechnique = (id: TechniqueId) => {
    setFocus(id);
    setViewMode('soloVsBase');
    setDebug(0);
    setMode('studio');
  };
  const openPreset = (i: number) => {
    setStack(PRESETS[i].stack);
    setViewMode('stack');
    setDebug(0);
    setMode('studio');
  };

  return (
    <div className="relative z-10 flex h-full flex-col">
      <header className="flex items-center gap-4 border-b border-stone-300 bg-[#e7e1d3] px-4 py-2">
        <div>
          <h1 className="font-serif text-[19px] leading-tight">From 3D to coloured pencil</h1>
          <div className="text-[11.5px] text-stone-500">A field guide to common non-photorealistic techniques. Same scene, one technique at a time, then combined.</div>
        </div>
        <nav className="ml-6 flex overflow-hidden rounded border border-stone-400/60">
          {(['gallery', 'studio'] as Mode[]).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              className={`px-3 py-1 text-[13px] capitalize ${mode === m ? 'bg-ink text-paper' : 'bg-white/40 hover:bg-white/80'}`}
            >
              {m === 'gallery' ? 'Gallery: all in isolation' : 'Studio: inspect & combine'}
            </button>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-3 text-[12px] text-stone-600">
          <button type="button" onClick={() => setOrbit(!orbit)} className={`rounded border px-2 py-0.5 ${orbit ? 'border-ink bg-ink text-paper' : 'border-stone-400/60 bg-white/40'}`}>
            {orbit ? '■ Stop orbit' : '↻ Auto-orbit'}
          </button>
          <button type="button" onClick={() => { engine?.goTo('default'); engine?.resetAnchor(); }} className="rounded border border-stone-400/60 bg-white/40 px-2 py-0.5">
            Reset camera
          </button>
          <label className="flex items-center gap-1">
            <input type="checkbox" checked={hiDpi} onChange={(e) => setHiDpi(e.target.checked)} className="accent-stone-700" /> Hi-DPI
          </label>
          <span className="w-20 text-right font-mono text-[11px] text-stone-500" title="Frames are only rendered when something changes">{fps < 0.5 ? 'idle' : `${fps.toFixed(0)} fps`}</span>
        </div>
      </header>
      <main className="min-h-0 flex-1">
        {mode === 'gallery' ? (
          <Gallery onOpen={openTechnique} onOpenPreset={openPreset} />
        ) : (
          <Studio
            params={params}
            setParam={setParam}
            mergeParams={mergeParams}
            resetParams={resetParams}
            stack={stack}
            setStack={setStack}
            focus={focus}
            setFocus={setFocus}
            viewMode={viewMode}
            setViewMode={setViewMode}
            debug={debug}
            setDebug={setDebug}
            orbit={orbit}
            setOrbit={setOrbit}
          />
        )}
      </main>
    </div>
  );
}
