import { useRef, useState } from 'react';
import { useEngine, useOrbitSurface, Viewport } from '../EngineContext';
import type { ViewConfig } from '../engine/Engine';
import {
  CATEGORIES, DEBUG_VIEWS, GLOBAL_PARAMS, PRESETS, TECHNIQUES, TECH_BY_ID,
  type CameraPose, type Params, type ParamValue, type Scenario, type TechniqueId, type ViewMode,
} from '../techniques';
import { ParamControl } from './ParamControl';

interface Props {
  params: Params;
  setParam: (k: string, v: ParamValue) => void;
  mergeParams: (p: Params) => void;
  resetParams: (keys?: string[]) => void;
  stack: TechniqueId[];
  setStack: (s: TechniqueId[]) => void;
  focus: TechniqueId;
  setFocus: (id: TechniqueId) => void;
  viewMode: ViewMode;
  setViewMode: (m: ViewMode) => void;
  debug: number;
  setDebug: (d: number) => void;
  orbit: boolean;
  setOrbit: (o: boolean) => void;
}

const VIEW_MODES: { id: ViewMode; label: string; hint: string }[] = [
  { id: 'solo', label: 'Isolated', hint: 'Only this technique (plus the minimum it needs to be visible)' },
  { id: 'soloVsBase', label: 'Isolated vs baseline', hint: 'Left: Lambert baseline · Right: technique in isolation' },
  { id: 'stack', label: 'Your stack', hint: 'Every technique ticked on the left, combined' },
  { id: 'ablate', label: 'Stack ± this', hint: 'Left: stack without this technique · Right: stack with it' },
];

const POSES: { id: CameraPose; label: string }[] = [
  { id: 'default', label: 'Default' },
  { id: 'close', label: 'Close' },
  { id: 'books', label: 'Books' },
  { id: 'appleTop', label: 'Apple top' },
  { id: 'teapot', label: 'Teapot' },
  { id: 'grazing', label: 'Grazing' },
  { id: 'far', label: 'Far' },
];

export function Studio(p: Props) {
  const engine = useEngine();
  const surfaceRef = useRef<HTMLDivElement>(null);
  useOrbitSurface(surfaceRef);
  const [split, setSplit] = useState(0.5);
  const [activeScenario, setActiveScenario] = useState<Scenario | null>(null);
  const tech = TECH_BY_ID[p.focus];

  const withFocus = p.stack.includes(p.focus) ? p.stack : [...p.stack, p.focus];
  const withoutFocus = p.stack.filter((t) => t !== p.focus);
  let a: ViewConfig, b: ViewConfig | undefined, labels: [string, string] | null = null;
  switch (p.viewMode) {
    case 'solo':
      a = { stack: tech.solo, debug: p.debug };
      break;
    case 'stack':
      a = { stack: p.stack, debug: p.debug };
      break;
    case 'ablate':
      a = { stack: withoutFocus, debug: p.debug };
      b = { stack: withFocus, debug: p.debug };
      labels = [`Stack without ${tech.name}`, `Stack with ${tech.name}`];
      break;
    case 'soloVsBase':
      a = { stack: p.focus === 'lambert' ? [] : ['lambert'], debug: p.debug };
      b = { stack: tech.solo, debug: p.debug };
      labels = [p.focus === 'lambert' ? 'No shading' : 'Lambert baseline', `${tech.name} (isolated)`];
      break;
  }

  const applyScenario = (s: Scenario) => {
    setActiveScenario(s);
    if (s.params) p.mergeParams(s.params);
    if (s.camera) engine?.goTo(s.camera);
    p.setOrbit(!!s.orbit);
    if (s.view) p.setViewMode(s.view);
    if (s.params && 'shAnchor' in s.params) engine?.resetAnchor();
  };

  const toggle = (id: TechniqueId) => p.setStack(p.stack.includes(id) ? p.stack.filter((t) => t !== id) : [...p.stack, id]);

  const onSplitDrag = (e: React.PointerEvent) => {
    const rect = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect();
    const move = (ev: PointerEvent) => setSplit(Math.min(0.98, Math.max(0.02, (ev.clientX - rect.left) / rect.width)));
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  return (
    <div className="grid h-full grid-cols-[250px_minmax(0,1fr)_350px]">
      {/* ------------------------------------------------ left: technique list */}
      <aside className="flex min-h-0 flex-col border-r border-stone-300 bg-[#ece6d8]">
        <div className="border-b border-stone-300 p-3">
          <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-stone-500">Presets</div>
          <div className="flex flex-wrap gap-1">
            {PRESETS.map((pr) => (
              <button
                key={pr.name}
                type="button"
                title={pr.description}
                onClick={() => { p.setStack(pr.stack); p.setViewMode('stack'); }}
                className="rounded border border-stone-300 bg-white/60 px-1.5 py-0.5 text-[11.5px] hover:bg-white"
              >
                {pr.name}
              </button>
            ))}
            <button type="button" onClick={() => p.setStack([])} className="rounded px-1.5 py-0.5 text-[11.5px] text-stone-500 hover:text-ink">Clear</button>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-2 scroll-thin">
          <div className="mb-1 px-1 text-[11px] text-stone-500">Tick to add to your stack · click a name to inspect it</div>
          {CATEGORIES.map((cat) => (
            <div key={cat} className="mb-2">
              <div className="px-1 pb-0.5 pt-1.5 text-[11px] font-semibold uppercase tracking-wider text-stone-500">{cat}</div>
              {TECHNIQUES.filter((t) => t.category === cat).map((t) => (
                <div key={t.id} className={`flex items-center gap-2 rounded px-1 py-[3px] ${p.focus === t.id ? 'bg-ink text-paper' : 'hover:bg-white/50'}`}>
                  <input type="checkbox" checked={p.stack.includes(t.id)} onChange={() => toggle(t.id)} className="h-3.5 w-3.5 accent-stone-700" />
                  <button type="button" onClick={() => p.setFocus(t.id)} className="flex-1 text-left text-[13px]">
                    {t.name}
                  </button>
                </div>
              ))}
            </div>
          ))}
          <details className="mt-3 rounded border border-stone-300 bg-white/40 p-2">
            <summary className="cursor-pointer text-[12px] font-semibold text-stone-600">Global settings</summary>
            <div className="mt-1">
              {GLOBAL_PARAMS.map((d) => (
                <ParamControl key={d.key} def={d} value={p.params[d.key]} onChange={(v) => p.setParam(d.key, v)} />
              ))}
              <button type="button" onClick={() => p.resetParams()} className="mt-2 text-[12px] text-stone-500 underline hover:text-ink">Reset every parameter</button>
            </div>
          </details>
        </div>
      </aside>

      {/* ------------------------------------------------ centre: viewport */}
      <section className="flex min-h-0 flex-col">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-stone-300 bg-[#ece6d8] px-3 py-2">
          <div className="flex overflow-hidden rounded border border-stone-300">
            {VIEW_MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                title={m.hint}
                onClick={() => p.setViewMode(m.id)}
                className={`px-2.5 py-1 text-[12px] ${p.viewMode === m.id ? 'bg-ink text-paper' : 'bg-white/50 hover:bg-white'}`}
              >
                {m.label}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-1.5 text-[12px] text-stone-600">
            Buffer
            <select value={p.debug} onChange={(e) => p.setDebug(parseInt(e.target.value))} className="rounded border border-stone-300 bg-white/60 px-1 py-0.5 text-[12px]">
              {DEBUG_VIEWS.map((d) => (
                <option key={d.value} value={d.value}>{d.label}</option>
              ))}
            </select>
          </label>
          <div className="flex items-center gap-1 text-[12px] text-stone-600">
            Camera
            {POSES.map((c) => (
              <button key={c.id} type="button" onClick={() => engine?.goTo(c.id)} className="rounded px-1.5 py-0.5 hover:bg-white/70">
                {c.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => p.setOrbit(!p.orbit)}
            className={`rounded border px-2 py-0.5 text-[12px] ${p.orbit ? 'border-ink bg-ink text-paper' : 'border-stone-300 bg-white/50'}`}
          >
            {p.orbit ? '■ Stop orbit' : '↻ Auto-orbit'}
          </button>
        </div>
        <div ref={surfaceRef} className="relative min-h-0 flex-1 cursor-grab active:cursor-grabbing">
          <Viewport a={a} b={b} split={split} className="absolute inset-0" />
          {labels && (
            <>
              <div className="pointer-events-none absolute left-3 top-3 rounded bg-paper/85 px-2 py-0.5 text-[12px] font-medium shadow-sm">{labels[0]}</div>
              <div className="pointer-events-none absolute right-3 top-3 rounded bg-paper/85 px-2 py-0.5 text-[12px] font-medium shadow-sm">{labels[1]}</div>
              <div
                data-no-orbit
                onPointerDown={onSplitDrag}
                className="absolute inset-y-0 z-10 flex w-4 -translate-x-1/2 cursor-ew-resize items-center justify-center"
                style={{ left: `${split * 100}%` }}
              >
                <div className="h-full w-px bg-ink/70" />
                <div className="absolute h-8 w-3 rounded-full border border-ink/60 bg-paper shadow" />
              </div>
            </>
          )}
          {p.viewMode === 'solo' && tech.soloNote && (
            <div className="pointer-events-none absolute left-3 top-3 max-w-md rounded bg-paper/85 px-2 py-1 text-[12px] text-stone-700 shadow-sm">{tech.soloNote}</div>
          )}
          {activeScenario && (
            <div className="absolute bottom-3 left-3 max-w-lg rounded border border-rose-300 bg-rose-50/95 px-3 py-2 text-[12.5px] text-rose-950 shadow">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <span className="font-semibold">Failure case: {activeScenario.label}.</span> {activeScenario.note}
                </div>
                <button type="button" onClick={() => setActiveScenario(null)} className="text-rose-400 hover:text-rose-900">✕</button>
              </div>
            </div>
          )}
          <div className="pointer-events-none absolute bottom-3 right-3 text-[11px] text-stone-500">drag: orbit · right-drag: pan · scroll: zoom</div>
        </div>
      </section>

      {/* ------------------------------------------------ right: technique info */}
      <aside className="min-h-0 overflow-y-auto border-l border-stone-300 bg-paper p-4 scroll-thin">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-stone-500">{tech.category}</div>
        <h2 className="mt-0.5 font-serif text-[22px] leading-tight">{tech.name}</h2>
        <p className="mt-2 text-[13.5px] leading-snug text-stone-800">{tech.short}</p>

        <Section title="How it works">
          <p className="text-[13px] leading-relaxed text-stone-700">{tech.how}</p>
        </Section>

        <div className="mt-3 grid grid-cols-1 gap-2">
          <div className="rounded border border-emerald-200 bg-emerald-50/70 p-2.5">
            <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-emerald-800">Strengths</div>
            <ul className="list-disc space-y-0.5 pl-4 text-[12.5px] leading-snug text-emerald-950">
              {tech.strengths.map((s) => <li key={s}>{s}</li>)}
            </ul>
          </div>
          <div className="rounded border border-rose-200 bg-rose-50/70 p-2.5">
            <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-rose-800">Failure points</div>
            <ul className="list-disc space-y-0.5 pl-4 text-[12.5px] leading-snug text-rose-950">
              {tech.failures.map((s) => <li key={s}>{s}</li>)}
            </ul>
          </div>
        </div>

        {tech.scenarios.length > 0 && (
          <Section title="Provoke a failure">
            <div className="flex flex-col gap-1">
              {tech.scenarios.map((s) => (
                <button
                  key={s.label}
                  type="button"
                  onClick={() => applyScenario(s)}
                  className="rounded border border-rose-200 bg-white/70 px-2 py-1 text-left text-[12.5px] hover:border-rose-400 hover:bg-rose-50"
                >
                  <span className="font-medium text-rose-900">▸ {s.label}</span>
                </button>
              ))}
              <button
                type="button"
                onClick={() => { p.resetParams([...tech.params.map((d) => d.key), 'lowPoly']); engine?.goTo('default'); p.setOrbit(false); setActiveScenario(null); }}
                className="mt-1 self-start text-[12px] text-stone-500 underline hover:text-ink"
              >
                Reset this technique and the camera
              </button>
            </div>
          </Section>
        )}

        {tech.params.length > 0 && (
          <Section title="Parameters">
            {tech.params.map((d) => (
              <ParamControl key={d.key} def={d} value={p.params[d.key]} onChange={(v) => p.setParam(d.key, v)} />
            ))}
          </Section>
        )}

        <Section title="Where it is used">
          <p className="text-[12.5px] leading-snug text-stone-700">{tech.usedIn}</p>
        </Section>
        <Section title="References">
          <ul className="space-y-1 text-[12px] leading-snug text-stone-600">
            {tech.refs.map((r) => <li key={r}>{r}</li>)}
          </ul>
        </Section>
        {tech.debugView ? (
          <button type="button" onClick={() => p.setDebug(tech.debugView!)} className="mt-4 text-[12px] text-stone-500 underline hover:text-ink">
            Show the intermediate buffer for this technique ({DEBUG_VIEWS.find((d) => d.value === tech.debugView)?.label})
          </button>
        ) : null}
      </aside>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mt-4">
      <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-stone-500">{title}</div>
      {children}
    </div>
  );
}
