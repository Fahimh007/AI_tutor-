import { useEffect } from "react";
import { Link, Outlet, useLocation } from "react-router-dom";
import { Menu } from "lucide-react";
import { useAuthStore } from "../../stores/auth-store";
import { useChatStore } from "../../stores/chat-store";
import { useCourseStore } from "../../stores/course-store";
import { useUiStore } from "../../stores/ui-store";
import { BrandSeal, Wordmark } from "../ui/Brand";
import { Dialog } from "../ui/Dialog";
import { Toaster } from "../ui/Toaster";
import { SidebarContent } from "./Sidebar";
import { ThemeToggle } from "./ThemeToggle";

/**
 * Authenticated application frame: fixed sidebar on desktop, drawer navigation on mobile,
 * a skip link, and the persistent toast region. Pages own their scrolling so the chat
 * composer can stay pinned while Library/Courses scroll normally.
 */
export function AppShell() {
  const location = useLocation();
  const navOpen = useUiStore((state) => state.navOpen);
  const setNavOpen = useUiStore((state) => state.setNavOpen);
  const loadConversations = useChatStore((state) => state.loadConversations);
  const loadCourses = useCourseStore((state) => state.loadCourses);
  const refreshConfig = useAuthStore((state) => state.refreshConfig);

  // Load the sidebar history, course list and public feature flags once the shell mounts.
  useEffect(() => {
    void loadConversations();
    void loadCourses();
    void refreshConfig();
  }, [loadConversations, loadCourses, refreshConfig]);

  // Close the mobile drawer whenever the route changes.
  useEffect(() => {
    setNavOpen(false);
  }, [location.pathname, setNavOpen]);

  return (
    <div className="flex h-dvh overflow-hidden bg-paper text-ink">
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>

      {/* Desktop sidebar */}
      <aside className="hidden w-72 shrink-0 border-r border-line bg-paper-deep/55 lg:block" aria-label="Sidebar">
        <SidebarContent />
      </aside>

      {/* Mobile drawer */}
      <Dialog open={navOpen} onClose={() => setNavOpen(false)} label="Navigation" variant="drawer">
        <SidebarContent onNavigate={() => setNavOpen(false)} onClose={() => setNavOpen(false)} />
      </Dialog>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile top bar */}
        <header className="flex items-center gap-2 border-b border-line bg-paper px-3 py-2 lg:hidden">
          <button
            type="button"
            className="icon-btn"
            onClick={() => setNavOpen(true)}
            aria-label="Open navigation"
            aria-haspopup="dialog"
            aria-expanded={navOpen}
          >
            <Menu size={20} aria-hidden="true" />
          </button>
          <Link to="/" className="flex min-w-0 items-center gap-2 rounded-lg" aria-label="The Study — home">
            <BrandSeal size={28} />
            <Wordmark compact />
          </Link>
          <div className="ml-auto">
            <ThemeToggle />
          </div>
        </header>

        <main id="main-content" tabIndex={-1} className="flex min-h-0 flex-1 flex-col overflow-hidden focus:outline-none">
          <Outlet />
        </main>
      </div>

      <Toaster />
    </div>
  );
}
