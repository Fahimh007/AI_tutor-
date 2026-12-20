import { lazy, Suspense, useEffect } from "react";
import { Navigate, Outlet, Route, Routes, useLocation } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { UNAUTHORIZED_EVENT } from "./lib/api";
import { useApplyTheme } from "./hooks/useTheme";
import { useAuthStore } from "./stores/auth-store";
import { useChatStore } from "./stores/chat-store";
import { useCourseStore } from "./stores/course-store";
import { BrandSeal } from "./components/ui/Brand";
import { AppShell } from "./components/layout/AppShell";
import { ChatPage } from "./pages/ChatPage";

// Secondary routes are split into their own chunks so the first chat view loads quickly.
const LoginPage = lazy(() => import("./pages/LoginPage").then((module) => ({ default: module.LoginPage })));
const RegisterPage = lazy(() => import("./pages/RegisterPage").then((module) => ({ default: module.RegisterPage })));
const LibraryPage = lazy(() => import("./pages/LibraryPage").then((module) => ({ default: module.LibraryPage })));
const CoursesPage = lazy(() => import("./pages/CoursesPage").then((module) => ({ default: module.CoursesPage })));
const CourseDetailPage = lazy(() =>
  import("./pages/CourseDetailPage").then((module) => ({ default: module.CourseDetailPage })),
);
const NotFoundPage = lazy(() =>
  import("./pages/NotFoundPage").then((module) => ({ default: module.NotFoundPage })),
);

function SplashScreen() {
  return (
    <div
      className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-paper px-6 text-ink"
      role="status"
      aria-live="polite"
    >
      <BrandSeal size={44} />
      <div className="flex items-center gap-2 text-sm text-muted">
        <Loader2 size={15} className="animate-spin text-teal motion-reduce:animate-none" aria-hidden="true" />
        <span>Opening your study…</span>
      </div>
    </div>
  );
}

function RequireAuth() {
  const status = useAuthStore((state) => state.status);
  const location = useLocation();
  if (status === "loading") return <SplashScreen />;
  if (status === "anonymous") return <Navigate to="/login" replace state={{ from: location }} />;
  return <Outlet />;
}

export default function App() {
  useApplyTheme();
  const status = useAuthStore((state) => state.status);

  useEffect(() => {
    void useAuthStore.getState().init();
  }, []);

  // Any authenticated request that returns 401 ends the local session and returns the user to sign-in.
  useEffect(() => {
    const handleUnauthorized = () => {
      const auth = useAuthStore.getState();
      if (auth.status !== "authenticated") return;
      auth.markAnonymous();
      useChatStore.getState().reset();
      useCourseStore.getState().reset();
    };
    window.addEventListener(UNAUTHORIZED_EVENT, handleUnauthorized);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, handleUnauthorized);
  }, []);

  if (status === "loading") return <SplashScreen />;

  return (
    <Suspense fallback={<SplashScreen />}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route element={<RequireAuth />}>
          <Route element={<AppShell />}>
            <Route path="/" element={<ChatPage />} />
            <Route path="/c/:conversationId" element={<ChatPage />} />
            <Route path="/library" element={<LibraryPage />} />
            <Route path="/courses" element={<CoursesPage />} />
            <Route path="/courses/:courseId" element={<CourseDetailPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Route>
      </Routes>
    </Suspense>
  );
}
