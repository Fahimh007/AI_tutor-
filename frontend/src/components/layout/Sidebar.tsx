import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  Check,
  GraduationCap,
  Library,
  Loader2,
  LogOut,
  MessageSquare,
  Pencil,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import type { ConversationSummary } from "@ai-tutor/shared";
import { useAuthStore } from "../../stores/auth-store";
import { useChatStore } from "../../stores/chat-store";
import { useCourseStore } from "../../stores/course-store";
import { useUiStore } from "../../stores/ui-store";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { BrandSeal, Wordmark } from "../ui/Brand";
import { ThemeToggle } from "./ThemeToggle";

const ROLE_LABEL: Record<string, string> = {
  student: "Student",
  teacher: "Teacher",
  admin: "Admin",
};

const NAV_ITEMS = [
  { to: "/", label: "Tutor", Icon: MessageSquare, isActive: (path: string) => path === "/" || path.startsWith("/c/") },
  { to: "/library", label: "Library", Icon: Library, isActive: (path: string) => path.startsWith("/library") },
  { to: "/courses", label: "Courses", Icon: GraduationCap, isActive: (path: string) => path.startsWith("/courses") },
] as const;

interface ConversationGroup {
  label: string;
  items: ConversationSummary[];
}

function groupConversations(items: ConversationSummary[]): ConversationGroup[] {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const weekAgo = startOfToday - 6 * 24 * 60 * 60 * 1000;
  const today: ConversationSummary[] = [];
  const week: ConversationSummary[] = [];
  const older: ConversationSummary[] = [];
  for (const item of items) {
    const time = new Date(item.lastMessageAt ?? item.updatedAt).getTime();
    if (Number.isNaN(time)) older.push(item);
    else if (time >= startOfToday) today.push(item);
    else if (time >= weekAgo) week.push(item);
    else older.push(item);
  }
  return [
    { label: "Today", items: today },
    { label: "Previous 7 days", items: week },
    { label: "Older", items: older },
  ].filter((group) => group.items.length > 0);
}

function SkeletonRows() {
  return (
    <div className="space-y-2 px-2 py-2" aria-hidden="true">
      {[0, 1, 2, 3].map((index) => (
        <div key={index} className="skeleton h-9 w-full" style={{ opacity: 1 - index * 0.16 }} />
      ))}
    </div>
  );
}

interface SidebarContentProps {
  /** Called after any navigation link/action inside the mobile drawer. */
  onNavigate?: () => void;
  /** Present in the mobile drawer to render a close button. */
  onClose?: () => void;
}

export function SidebarContent({ onNavigate, onClose }: SidebarContentProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const user = useAuthStore((state) => state.user);
  const logout = useAuthStore((state) => state.logout);

  const conversations = useChatStore((state) => state.conversations);
  const conversationsStatus = useChatStore((state) => state.conversationsStatus);
  const conversationsError = useChatStore((state) => state.conversationsError);
  const activeConversationId = useChatStore((state) => state.activeConversationId);
  const streaming = useChatStore((state) => state.streaming);
  const loadConversations = useChatStore((state) => state.loadConversations);
  const startNewConversation = useChatStore((state) => state.startNewConversation);
  const deleteConversation = useChatStore((state) => state.deleteConversation);
  const renameConversation = useChatStore((state) => state.renameConversation);
  const pushToast = useUiStore((state) => state.pushToast);

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [renameError, setRenameError] = useState<string | null>(null);
  const [renameBusy, setRenameBusy] = useState(false);
  const renameInputRef = useRef<HTMLInputElement>(null);

  const [deleting, setDeleting] = useState<ConversationSummary | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    if (renamingId) renameInputRef.current?.focus();
  }, [renamingId]);

  const handleNewConversation = () => {
    startNewConversation();
    navigate("/");
    onNavigate?.();
  };

  const beginRename = (item: ConversationSummary) => {
    setDeleting(null);
    setRenamingId(item.id);
    setRenameValue(item.title);
    setRenameError(null);
  };

  const cancelRename = () => {
    setRenamingId(null);
    setRenameError(null);
    setRenameBusy(false);
  };

  const submitRename = async (event: FormEvent) => {
    event.preventDefault();
    if (!renamingId || renameBusy) return;
    const current = conversations.find((item) => item.id === renamingId);
    const nextTitle = renameValue.trim();
    if (!nextTitle) {
      setRenameError("Enter a title first.");
      renameInputRef.current?.focus();
      return;
    }
    if (current && current.title === nextTitle) {
      cancelRename();
      return;
    }
    setRenameBusy(true);
    setRenameError(null);
    try {
      await renameConversation(renamingId, nextTitle);
      pushToast("Conversation renamed.", "success");
      setRenamingId(null);
    } catch (error) {
      setRenameError(error instanceof Error ? error.message : "Couldn't rename the conversation. Try again.");
    } finally {
      setRenameBusy(false);
    }
  };

  const onRenameKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      cancelRename();
    }
  };

  const confirmDelete = async () => {
    if (!deleting || deleteBusy) return;
    setDeleteBusy(true);
    setDeleteError(null);
    const targetId = deleting.id;
    try {
      await deleteConversation(targetId);
      if (location.pathname === `/c/${targetId}`) navigate("/", { replace: true });
      pushToast("Conversation deleted.", "success");
      setDeleting(null);
      if (renamingId === targetId) cancelRename();
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : "Couldn't delete the conversation. Try again.");
    } finally {
      setDeleteBusy(false);
    }
  };

  const handleSignOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    await logout();
    useChatStore.getState().reset();
    useCourseStore.getState().reset();
    setSigningOut(false);
    navigate("/login", { replace: true });
  };

  const groups = groupConversations(conversations);
  const displayName = user?.displayName ?? "";
  const initials = displayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Brand */}
      <div className="flex items-center justify-between gap-2 px-4 pb-3 pt-4">
        <Link
          to="/"
          onClick={() => {
            startNewConversation();
            onNavigate?.();
          }}
          className="flex min-w-0 items-center gap-2.5 rounded-lg"
          aria-label="The Study — start a new conversation"
        >
          <BrandSeal size={34} />
          <Wordmark />
        </Link>
        {onClose ? (
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close navigation">
            <X size={18} aria-hidden="true" />
          </button>
        ) : null}
      </div>

      <div className="px-4 pb-3">
        <button type="button" className="btn btn-primary w-full" onClick={handleNewConversation}>
          <Plus size={17} aria-hidden="true" />
          New conversation
        </button>
      </div>

      {/* Primary navigation */}
      <nav aria-label="Primary" className="px-3">
        <ul className="space-y-0.5">
          {NAV_ITEMS.map(({ to, label, Icon, isActive }) => {
            const active = isActive(location.pathname);
            return (
              <li key={to}>
                <Link
                  to={to}
                  onClick={() => {
                    if (to === "/" && location.pathname === "/") startNewConversation();
                    onNavigate?.();
                  }}
                  aria-current={active ? "page" : undefined}
                  className={`flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition-[background-color,color] duration-150 ${
                    active ? "bg-surface text-ink shadow-card" : "text-ink-soft hover:bg-surface-2 hover:text-ink"
                  }`}
                >
                  <Icon size={17} className={active ? "text-teal" : "text-muted"} aria-hidden="true" />
                  {label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <div className="mx-4 my-3 border-t border-line" />

      {/* Conversation history */}
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex items-center justify-between px-4 pb-1.5">
          <h2 className="eyebrow">History</h2>
          {conversations.length > 0 ? (
            <span className="text-2xs tabular-nums text-muted">{conversations.length}</span>
          ) : null}
        </div>
        <div className="scroll-slim min-h-0 flex-1 overflow-y-auto px-2 pb-3">
          {conversationsStatus === "loading" && conversations.length === 0 ? (
            <SkeletonRows />
          ) : conversationsStatus === "error" ? (
            <div className="mx-2 rounded-xl border border-line bg-surface px-3 py-3 text-sm text-ink-soft">
              <p className="flex items-start gap-2">
                <span className="min-w-0 break-words">
                  {conversationsError ?? "Couldn't load your conversations."}
                </span>
              </p>
              <button type="button" className="btn btn-secondary btn-sm mt-2.5" onClick={() => void loadConversations()}>
                Try again
              </button>
            </div>
          ) : conversations.length === 0 ? (
            <p className="px-2 py-2 text-sm leading-relaxed text-muted">
              Your conversations will appear here once you ask your first question.
            </p>
          ) : (
            groups.map((group) => (
              <section key={group.label} className="mb-2" aria-label={group.label}>
                <h3 className="px-2 pb-1 pt-2 text-2xs font-semibold uppercase tracking-[0.08em] text-muted">
                  {group.label}
                </h3>
                <ul className="space-y-0.5">
                  {group.items.map((item) => {
                    const isRenaming = renamingId === item.id;
                    const isActiveConversation = activeConversationId === item.id;
                    const isStreamingHere = streaming?.conversationId === item.id && !streaming.done;
                    return (
                      <li key={item.id} className="list-virtual">
                        {isRenaming ? (
                          <form onSubmit={submitRename} className="rounded-lg bg-surface px-2 py-1.5 shadow-card">
                            <label className="sr-only" htmlFor={`rename-${item.id}`}>
                              Conversation title
                            </label>
                            <input
                              ref={renameInputRef}
                              id={`rename-${item.id}`}
                              name="conversationTitle"
                              className="field field-sm"
                              value={renameValue}
                              onChange={(event) => setRenameValue(event.target.value)}
                              onKeyDown={onRenameKeyDown}
                              maxLength={120}
                              autoComplete="off"
                              aria-invalid={renameError ? true : undefined}
                              aria-describedby={renameError ? `rename-error-${item.id}` : undefined}
                              disabled={renameBusy}
                            />
                            {renameError ? (
                              <p id={`rename-error-${item.id}`} role="alert" className="field-error">
                                {renameError}
                              </p>
                            ) : null}
                            <div className="mt-1.5 flex justify-end gap-1">
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                onClick={cancelRename}
                                disabled={renameBusy}
                              >
                                Cancel
                              </button>
                              <button type="submit" className="btn btn-primary btn-sm" disabled={renameBusy}>
                                {renameBusy ? (
                                  <Loader2 size={14} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                                ) : (
                                  <Check size={14} aria-hidden="true" />
                                )}
                                Save
                              </button>
                            </div>
                          </form>
                        ) : (
                          <div className="group relative">
                            <Link
                              to={`/c/${item.id}`}
                              onClick={onNavigate}
                              aria-current={location.pathname === `/c/${item.id}` ? "page" : undefined}
                              className={`flex min-w-0 flex-col gap-0.5 rounded-lg border px-2.5 py-2 pr-16 transition-[background-color,border-color,color] duration-150 ${
                                location.pathname === `/c/${item.id}`
                                  ? "border-line bg-surface text-ink shadow-card"
                                  : isActiveConversation
                                    ? "border-line bg-surface text-ink shadow-card"
                                    : "border-transparent text-ink-soft hover:bg-surface-2 hover:text-ink"
                              }`}
                            >
                              <span className="flex min-w-0 items-center gap-1.5">
                                {isStreamingHere ? (
                                  <Loader2
                                    size={13}
                                    className="shrink-0 animate-spin text-teal motion-reduce:animate-none"
                                    aria-hidden="true"
                                  />
                                ) : null}
                                <span className="truncate text-sm font-medium">{item.title}</span>
                              </span>
                              <span className="truncate text-xs text-muted">
                                {isStreamingHere ? "Answering now…" : `${item.messageCount} messages`}
                              </span>
                            </Link>
                            <div className="absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center gap-0.5 rounded-lg bg-surface/95 opacity-100 shadow-sm transition-opacity duration-150 lg:opacity-0 lg:group-hover:opacity-100 lg:group-focus-within:opacity-100">
                              <button
                                type="button"
                                className="icon-btn h-7 w-7"
                                onClick={() => beginRename(item)}
                                aria-label={`Rename conversation: ${item.title}`}
                                title="Rename"
                              >
                                <Pencil size={13} aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                className="icon-btn h-7 w-7 hover:text-danger"
                                onClick={() => {
                                  setDeleteError(null);
                                  setDeleting(item);
                                  if (renamingId === item.id) cancelRename();
                                }}
                                aria-label={`Delete conversation: ${item.title}`}
                                title="Delete"
                              >
                                <Trash2 size={13} aria-hidden="true" />
                              </button>
                            </div>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))
          )}
        </div>
      </div>

      {/* Account */}
      <div className="border-t border-line px-4 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-3">
        <div className="mb-2.5 flex items-center justify-between gap-2">
          <span className="eyebrow">Theme</span>
          <ThemeToggle />
        </div>
        <div className="flex items-center gap-2.5">
          <span
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-teal-soft text-xs font-semibold text-teal-strong dark:text-teal"
            aria-hidden="true"
          >
            {initials || "?"}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-ink">{displayName || "Signed in"}</p>
            <p className="truncate text-xs text-muted">
              {ROLE_LABEL[user?.role ?? ""] ?? "Member"} · {user?.email ?? ""}
            </p>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={() => void handleSignOut()}
            disabled={signingOut}
            aria-label="Sign out"
            title="Sign out"
          >
            {signingOut ? (
              <Loader2 size={17} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
            ) : (
              <LogOut size={17} aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      <ConfirmDialog
        open={deleting !== null}
        title="Delete conversation?"
        description={
          <>
            <p>
              <span className="font-medium text-ink">“{deleting?.title ?? ""}”</span> and all of its messages will be
              removed permanently. This can’t be undone.
            </p>
          </>
        }
        confirmLabel="Delete conversation"
        busyLabel="Deleting…"
        busy={deleteBusy}
        error={deleteError}
        onConfirm={() => void confirmDelete()}
        onCancel={() => {
          if (deleteBusy) return;
          setDeleting(null);
          setDeleteError(null);
        }}
      />
    </div>
  );
}
