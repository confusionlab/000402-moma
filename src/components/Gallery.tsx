import { useRef } from 'react';
import { useOrbitSurface, Viewport } from '../EngineContext';
import { PRESETS, TECHNIQUES, type TechniqueId } from '../techniques';

const CAT_COLORS: Record<string, string> = {
  'Tone & colour': 'bg-amber-200/80 text-amber-900',
  Lines: 'bg-sky-200/80 text-sky-900',
  'Strokes & texture': 'bg-rose-200/80 text-rose-900',
  'Medium & motion': 'bg-emerald-200/80 text-emerald-900',
  Reference: 'bg-stone-300/80 text-stone-800',
  Combined: 'bg-violet-200/80 text-violet-900',
};

export function Gallery({ onOpen, onOpenPreset }: { onOpen: (id: TechniqueId) => void; onOpenPreset: (i: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useOrbitSurface(ref);

  const cells: { key: string; title: string; cat: string; stack: TechniqueId[]; note: string; onClick: () => void; debug?: number }[] = [
    { key: 'gbuf', title: 'Input: G-buffer normals', cat: 'Reference', stack: [], debug: 2, note: 'The same scene and camera feed every cell. Drag any cell to orbit all of them, scroll to zoom.', onClick: () => onOpen('lambert') },
    ...TECHNIQUES.map((t) => ({ key: t.id, title: t.name, cat: t.category, stack: t.solo, note: t.short, onClick: () => onOpen(t.id) })),
    { key: 'preset', title: `Combined: ${PRESETS[0].name}`, cat: 'Combined', stack: PRESETS[0].stack, note: PRESETS[0].description, onClick: () => onOpenPreset(0) },
    { key: 'preset2', title: `Combined: ${PRESETS[1].name}`, cat: 'Combined', stack: PRESETS[1].stack, note: PRESETS[1].description, onClick: () => onOpenPreset(1) },
  ];

  return (
    <div ref={ref} className="grid h-full grid-cols-2 gap-2 overflow-auto p-2 scroll-thin md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 xl:grid-rows-3">
      {cells.map((c) => (
        <Viewport key={c.key} a={{ stack: c.stack, debug: c.debug ?? 0 }} className="group relative min-h-[170px] overflow-hidden rounded-sm ring-1 ring-stone-400/40">
          <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-2 p-2">
            <div className="rounded bg-paper/85 px-1.5 py-0.5 text-[12px] font-semibold leading-tight text-ink shadow-sm backdrop-blur-sm">{c.title}</div>
            <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${CAT_COLORS[c.cat]}`}>{c.cat}</span>
          </div>
          <div className="pointer-events-none absolute inset-x-0 bottom-0 translate-y-full bg-paper/90 p-2 text-[11.5px] leading-snug text-stone-700 transition-transform group-hover:translate-y-0">
            {c.note}
          </div>
          <button
            type="button"
            onClick={c.onClick}
            className="absolute bottom-2 right-2 rounded bg-ink/85 px-2 py-0.5 text-[11px] text-paper opacity-0 transition-opacity group-hover:opacity-100"
          >
            Inspect →
          </button>
        </Viewport>
      ))}
    </div>
  );
}
