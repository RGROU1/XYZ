"use client";

import { Check, ChevronDown } from "lucide-react";

type Option = { value: string; label: string };

export function MultiSelect({ label, options, selected, onChange }: {
  label: string;
  options: Option[];
  selected: string[];
  onChange: (values: string[]) => void;
}) {
  const title = selected.length ? `${label} · ${selected.length}` : label;
  return <details className="multi-select" style={{ position: "relative" }}>
    <summary className="select" aria-label={`${label}, ${selected.length} selecionados`} style={{ listStyle: "none", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, cursor: "pointer" }}>
      <span>{title}</span><ChevronDown size={13} aria-hidden="true" />
    </summary>
    <div style={{ position: "absolute", zIndex: 20, top: "calc(100% + 5px)", left: 0, width: "max-content", minWidth: "100%", maxHeight: 270, overflowY: "auto", padding: 8, background: "white", border: "1px solid var(--line)", borderRadius: 9, boxShadow: "var(--shadow)" }}>
      {options.length === 0 ? <p style={{ margin: 5, color: "var(--muted)", fontSize: 11 }}>Nenhuma opção disponível</p> : options.map((option) => {
        const checked = selected.includes(option.value);
        return <label key={option.value} style={{ display: "flex", gap: 8, alignItems: "center", padding: "7px 6px", fontSize: 11, whiteSpace: "nowrap", cursor: "pointer" }}>
          <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked ? [...selected, option.value] : selected.filter((value) => value !== option.value))} style={{ width: 15, height: 15, margin: 0, accentColor: "var(--teal)" }} />
          {option.label}
        </label>;
      })}
      {selected.length > 0 && <button className="button button-small" type="button" onClick={() => onChange([])} style={{ width: "100%", marginTop: 5 }}>Limpar seleção</button>}
    </div>
  </details>;
}

export function ApiError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return <div className="error-banner" role="alert" style={{ padding: 16 }}><strong>Não foi possível carregar os dados.</strong><div style={{ marginTop: 5 }}>{message}</div>{onRetry && <button className="button button-small" onClick={onRetry} style={{ marginTop: 10 }}>Tentar novamente</button>}</div>;
}
