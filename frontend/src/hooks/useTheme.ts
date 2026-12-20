import { useEffect } from "react";
import { useUiStore } from "../stores/ui-store";

const THEME_COLORS = { light: "#f5efe4", dark: "#14110d" } as const;

/** Keeps the <html> class, color-scheme and <meta name="theme-color"> in sync with the theme setting. */
export function useApplyTheme(): void {
  const theme = useUiStore((state) => state.theme);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const dark = theme === "dark" || (theme === "system" && media.matches);
      const root = document.documentElement;
      root.classList.toggle("dark", dark);
      root.style.colorScheme = dark ? "dark" : "light";
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute("content", dark ? THEME_COLORS.dark : THEME_COLORS.light);
    };
    apply();
    if (theme !== "system") return;
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [theme]);
}

/** True when the user prefers reduced motion. */
export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
