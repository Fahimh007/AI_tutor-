import { create } from "zustand";
import type { LoginInput, PublicConfig, RegisterInput, User } from "@ai-tutor/shared";
import { api, errorMessage } from "../lib/api";

type AuthStatus = "loading" | "authenticated" | "anonymous";

interface AuthState {
  user: User | null;
  config: PublicConfig | null;
  status: AuthStatus;
  /** Resolves once on app start: loads public config and attempts to restore the session. */
  init: () => Promise<void>;
  refreshConfig: () => Promise<void>;
  login: (input: LoginInput) => Promise<void>;
  register: (input: RegisterInput) => Promise<void>;
  logout: () => Promise<void>;
  /** Locally clears the session, e.g. after an API call returned 401. */
  markAnonymous: () => void;
}

let initPromise: Promise<void> | null = null;

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  config: null,
  status: "loading",

  init: () => {
    if (initPromise) return initPromise;
    initPromise = (async () => {
      const [configResult, meResult] = await Promise.allSettled([api.auth.config(), api.auth.me()]);
      const config = configResult.status === "fulfilled" ? configResult.value : null;
      if (meResult.status === "fulfilled") {
        set({ user: meResult.value.user, status: "authenticated", config });
      } else {
        set({ user: null, status: "anonymous", config });
      }
    })();
    return initPromise;
  },

  refreshConfig: async () => {
    try {
      const config = await api.auth.config();
      set({ config });
    } catch {
      // Keep the previous config; flags are only used for hints and empty states.
    }
  },

  login: async (input) => {
    try {
      const { user } = await api.auth.login(input);
      set({ user, status: "authenticated" });
    } catch (error) {
      throw new Error(errorMessage(error));
    }
  },

  register: async (input) => {
    try {
      const { user } = await api.auth.register(input);
      set({ user, status: "authenticated" });
    } catch (error) {
      throw new Error(errorMessage(error));
    }
  },

  logout: async () => {
    try {
      await api.auth.logout();
    } catch {
      // Even if the request fails (offline), clear the local session so the user is signed out here.
    }
    set({ user: null, status: "anonymous" });
    void get().refreshConfig();
  },

  markAnonymous: () => {
    set({ user: null, status: "anonymous" });
  },
}));
