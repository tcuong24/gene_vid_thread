import React from "react";
import { Tone, TONE_COLOR } from "./mock";

export const Switch: React.FC<{ on: boolean; onChange: (on: boolean) => void; label: string }> = ({
  on,
  onChange,
  label,
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={on}
    aria-label={label}
    className="switch"
    onClick={() => onChange(!on)}
  >
    <span className={`track ${on ? "on" : ""}`} aria-hidden="true">
      <span className="knob" />
    </span>
  </button>
);

export const Dot: React.FC<{ tone: Tone }> = ({ tone }) => (
  <span aria-hidden="true" className="dot" style={{ background: TONE_COLOR[tone] }} />
);

export const Seg = <T extends string>({
  label,
  options,
  value,
  onChange,
  className = "",
}: {
  label: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  className?: string;
}) => (
  <div role="radiogroup" aria-label={label} className={`seg ${className}`}>
    {options.map((o) => (
      <button
        key={o.value}
        type="button"
        role="radio"
        aria-checked={o.value === value}
        className={o.value === value ? "on" : ""}
        onClick={() => onChange(o.value)}
      >
        {o.label}
      </button>
    ))}
  </div>
);

export const Field: React.FC<{
  label: string;
  children: React.ReactNode;
  id?: string;
  wide?: boolean;
}> = ({ label, children, id, wide }) => (
  <div className={`field ${wide ? "wide" : ""}`}>
    <label htmlFor={id}>{label}</label>
    {children}
  </div>
);
