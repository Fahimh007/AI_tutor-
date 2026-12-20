import { Monitor, Moon, Sun } from "lucide-react";
import { useUiStore, type ThemeSetting } from "../../stores/ui-store";

const OPTIONS: Array<{ value: ThemeSetting; label: string; Icon: typeof Sun }> = [
  { value: "system", label: "System", Icon: Monitor },
  { value: "light", label: "Light", Icon: Sun },
  { value: "dark", label: "Dark", Icon: Moon },
];

/** Three-way theme switch (System / Light / Dark) persisted in localStorage. */
export function ThemeToggle({ className = "" }: { className?: string }) {
  const theme = useUiStore((state) => state.theme);
  const setTheme = useUiStore((state) => state.setTheme);

  return (
    <div
      role="group"
      aria-label="Color theme"
      className={`inline-flex shrink-0 items-center gap-0.5 rounded-xl border border-line bg-surface-2 p-0.5 ${className}`}
    >
      {OPTIONS.map(({ value, label, Icon }) => {
        const active = theme === value;
        return (
          <button
            key={value}
            type="button"
            aria-pressed={active}
            aria-label={`${label} theme`}
            title={`${label} theme`}
            onClick={() => setTheme(value)}
            className={`inline-flex h-8 w-8 items-center justify-center rounded-[0.6rem] transition-[background-color,color,box-shadow] duration-150 ${
              active ? "bg-surface text-ink shadow-card" : "text-muted hover:text-ink"
            }`}
          >
            <Icon size={15} aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}
