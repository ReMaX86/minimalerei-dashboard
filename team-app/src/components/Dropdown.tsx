import { useState, type ReactNode } from 'react';

function ChevronDownIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

export interface DropdownOption<T extends string> {
  value: T;
  label: string;
  icon?: ReactNode;
}

// Ersatz für ein natives <select>: lässt sich per Tap/Klick auf das Feld
// nicht zuverlässig wieder zuklappen (Browser/OS steuern das Öffnen/
// Schließen des nativen Pickers selbst). Hier übernimmt ein Vollbild-
// Backdrop das Schließen — es überlagert bei offenem Zustand auch den
// Auslöser-Button selbst, ein erneuter Klick dorthin klappt also ebenso zu.
export function Dropdown<T extends string>({
  value,
  options,
  onChange,
  placeholder,
  className
}: {
  value: T;
  options: DropdownOption<T>[];
  onChange: (value: T) => void;
  placeholder?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const current = options.find((o) => o.value === value);

  return (
    <div className={`relative ${className ?? ''}`}>
      <button type="button" className="input flex w-full items-center justify-between gap-2 text-left" onClick={() => setOpen((o) => !o)}>
        <span className="flex min-w-0 items-center gap-2 text-to-text">
          {current?.icon}
          <span className="truncate">{current?.label ?? placeholder ?? ''}</span>
        </span>
        <ChevronDownIcon className={`shrink-0 text-to-text3 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-[70]" onClick={() => setOpen(false)} />
          <div className="absolute left-0 right-0 top-[calc(100%+6px)] z-[71] max-h-[50vh] overflow-y-auto rounded-to-md border border-to-line bg-to-surface2 shadow-lg">
            {options.map((o) => (
              <button
                key={o.value}
                type="button"
                className={`flex w-full items-center gap-2.5 px-3.5 py-3 text-left text-[15px] ${o.value === value ? 'font-semibold text-to-accent' : 'text-to-text'}`}
                onClick={() => {
                  onChange(o.value);
                  setOpen(false);
                }}
              >
                {o.icon}
                <span className="truncate">{o.label}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
