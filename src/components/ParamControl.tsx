import type { ParamDef, ParamValue } from '../techniques';

export function ParamControl({ def, value, onChange }: { def: ParamDef; value: ParamValue; onChange: (v: ParamValue) => void }) {
  if (def.type === 'bool') {
    return (
      <label className="flex cursor-pointer items-center justify-between gap-3 py-1 text-[13px]">
        <span className="text-stone-700">{def.label}</span>
        <button
          type="button"
          onClick={() => onChange(!value)}
          className={`relative h-[18px] w-8 shrink-0 rounded-full transition-colors ${value ? 'bg-ink' : 'bg-stone-300'}`}
          aria-pressed={!!value}
        >
          <span className={`absolute top-[2px] h-[14px] w-[14px] rounded-full bg-paper transition-all ${value ? 'left-[16px]' : 'left-[2px]'}`} />
        </button>
      </label>
    );
  }
  if (def.type === 'select') {
    return (
      <div className="flex items-center justify-between gap-3 py-1 text-[13px]">
        <span className="text-stone-700">{def.label}</span>
        <div className="flex overflow-hidden rounded border border-stone-300">
          {def.options!.map((o) => (
            <button
              key={o.value}
              type="button"
              onClick={() => onChange(o.value)}
              className={`px-2 py-0.5 text-[12px] ${value === o.value ? 'bg-ink text-paper' : 'bg-white/50 text-stone-700 hover:bg-white'}`}
            >
              {o.label}
            </button>
          ))}
        </div>
      </div>
    );
  }
  const v = value as number;
  const decimals = (def.step ?? 1) < 0.01 ? 3 : (def.step ?? 1) < 1 ? 2 : 0;
  return (
    <div className="py-1 text-[13px]">
      <div className="flex justify-between">
        <span className="text-stone-700">{def.label}</span>
        <span className="font-mono text-[11px] text-stone-500">{v.toFixed(decimals)}</span>
      </div>
      <input type="range" min={def.min} max={def.max} step={def.step} value={v} onChange={(e) => onChange(parseFloat(e.target.value))} />
    </div>
  );
}
