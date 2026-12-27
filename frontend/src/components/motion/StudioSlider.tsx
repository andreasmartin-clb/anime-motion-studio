import { useId, type CSSProperties } from 'react'

interface StudioSliderProps {
  label: string
  value: number
  min: number
  max: number
  step?: number
  unit?: string
  onChange: (value: number) => void
}

export function StudioSlider({
  label,
  value,
  min,
  max,
  step = 1,
  unit = '',
  onChange,
}: StudioSliderProps) {
  const id = useId()
  const style = {
    '--attr-min': String(min),
    '--attr-max': String(max),
    '--control-value': String(value),
  } as CSSProperties

  return (
    <div className="space-y-0.5">
      <div className="flex items-center justify-between gap-2 text-xs">
        <label htmlFor={id} className="font-medium text-zinc-200">
          {label}
        </label>
        <span className="font-mono text-[11px] text-[#9BA1AE]">
          {value}
          {unit}
        </span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-valuetext={`${value}${unit}`}
        onChange={(e) => onChange(Number(e.target.value))}
        style={style}
        className="studio-slider"
      />
    </div>
  )
}
