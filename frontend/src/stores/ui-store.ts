import { create } from "zustand";

export type ThemeSetting = "light" | "dark" | "system";
export type ToastTone = "info" | "success" | "error";

export interface Toast {
  id: string;
  tone: ToastTone;
  message: string;
}

const THEME_STORAGE_KEY = "ai-tutor-theme";

function readStoredTheme(): ThemeSetting {
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === "light" || stored === "dark" || stored === "system") return stored;
  } catch {
    // Storage unavailable; fall back to the system preference.
  }
  return "system";
}

let toastCounter = 0;

interface UiState {
  theme: ThemeSetting;
  setTheme: (theme: ThemeSetting) => void;
  toasts: Toast[];
  pushToast: (message: string, tone?: ToastTone) => void;
  dismissToast: (id: string) => void;
  /** Mobile navigation drawer. */
  navOpen: boolean;
  setNavOpen: (open: boolean) => void;
}

export const useUiStore = create<UiState>((set) => ({
  theme: readStoredTheme(),

  setTheme: (theme) => {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage failures (private mode).
    }
    set({ theme });
  },

  toasts: [],

  pushToast: (message, tone = "info") => {
    toastCounter += 1;
    const id = `toast-${Date.now()}-${toastCounter}`;
    set((state) => ({ toasts: [...state.toasts.slice(-2), { id, tone, message }] }));
    // Toasts auto-dismiss after a comfortable reading window; errors stay a little longer.
    const ttl = tone === "error" ? 8000 : 5000;
    window.setTimeout(() => {
      useUiStore.getState().dismissToast(id);
    }, ttl);
  },

  dismissToast: (id) => set((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) })),

  navOpen: false,
  setNavOpen: (open) => set({ navOpen: open }),
}));
