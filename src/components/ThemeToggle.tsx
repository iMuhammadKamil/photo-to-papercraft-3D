"use client";

import { Moon, Sun, Monitor } from "lucide-react";
import { useTheme, type ThemeMode } from "@/components/theme/ThemeProvider";

const OPTIONS: Array<{ mode: ThemeMode; label: string; icon: typeof Sun }> = [
  { mode: "light", label: "Light theme", icon: Sun },
  { mode: "dark", label: "Dark theme", icon: Moon },
  { mode: "system", label: "System theme", icon: Monitor },
];

export function ThemeToggle() {
  const { mode, setMode } = useTheme();
  return (
    <div
      role="radiogroup"
      aria-label="Color theme"
      className="flex items-center gap-1 rounded-lg border border-[var(--kami-border)] bg-[var(--kami-surface-2)] p-1"
    >
      {OPTIONS.map(({ mode: optionMode, label, icon: Icon }) => (
        <button
          key={optionMode}
          role="radio"
          aria-checked={mode === optionMode}
          aria-label={label}
          title={label}
          onClick={() => setMode(optionMode)}
          className={`rounded-md p-1.5 transition-colors kami-focus ${
            mode === optionMode
              ? "bg-[var(--kami-surface)] text-[var(--kami-accent-text)] shadow-sm"
              : "text-[var(--kami-muted)] hover:text-[var(--kami-ink)]"
          }`}
        >
          <Icon size={15} aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}
