import { create } from "zustand";
import type { Course } from "@ai-tutor/shared";
import { api, errorMessage } from "../lib/api";

interface CourseState {
  courses: Course[];
  status: "idle" | "loading" | "ready" | "error";
  error: string | null;
  loadCourses: (options?: { force?: boolean }) => Promise<void>;
  upsertCourse: (course: Course) => void;
  removeCourseLocal: (courseId: string) => void;
  reset: () => void;
}

export const useCourseStore = create<CourseState>((set, get) => ({
  courses: [],
  status: "idle",
  error: null,

  loadCourses: async (options) => {
    const state = get();
    if (state.status === "loading") return;
    if (state.status === "ready" && !options?.force) return;
    set({ status: "loading", error: null });
    try {
      const { items } = await api.courses.list();
      set({ courses: items, status: "ready" });
    } catch (error) {
      set({ status: state.courses.length > 0 ? "ready" : "error", error: errorMessage(error) });
    }
  },

  upsertCourse: (course) =>
    set((state) => {
      const exists = state.courses.some((item) => item.id === course.id);
      return {
        courses: exists ? state.courses.map((item) => (item.id === course.id ? course : item)) : [course, ...state.courses],
        status: "ready",
      };
    }),

  removeCourseLocal: (courseId) => set((state) => ({ courses: state.courses.filter((item) => item.id !== courseId) })),

  reset: () => set({ courses: [], status: "idle", error: null }),
}));
