import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import {
  ArrowLeft,
  BookOpen,
  GraduationCap,
  Loader2,
  RefreshCw,
  Trash2,
  TriangleAlert,
  UserPlus,
  Users,
} from "lucide-react";
import type { Course, CourseMember } from "@ai-tutor/shared";
import { useAuthStore } from "../stores/auth-store";
import { useCourseStore } from "../stores/course-store";
import { useUiStore } from "../stores/ui-store";
import { api, errorMessage, isAbortError } from "../lib/api";
import { formatDate, pluralize } from "../lib/format";
import { ConfirmDialog } from "../components/ui/ConfirmDialog";
import { RoleChip } from "../components/courses/RoleChip";

type LoadStatus = "loading" | "ready" | "error";

function initials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? "")
      .join("") || "?"
  );
}

export function CourseDetailPage() {
  const { courseId = "" } = useParams<{ courseId: string }>();
  const user = useAuthStore((state) => state.user);
  const upsertCourse = useCourseStore((state) => state.upsertCourse);
  const pushToast = useUiStore((state) => state.pushToast);

  const [course, setCourse] = useState<Course | null>(null);
  const [members, setMembers] = useState<CourseMember[]>([]);
  const [status, setStatus] = useState<LoadStatus>("loading");
  const [error, setError] = useState<string | null>(null);
  const [membersError, setMembersError] = useState<string | null>(null);

  const [email, setEmail] = useState("");
  const [addError, setAddError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const [removing, setRemoving] = useState<CourseMember | null>(null);
  const [removeBusy, setRemoveBusy] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!courseId) return;
    setStatus("loading");
    setError(null);
    setMembersError(null);
    try {
      const [{ course: loadedCourse }, membersResult] = await Promise.all([
        api.courses.get(courseId),
        api.courses.members(courseId).catch((membersFailure: unknown) => {
          setMembersError(errorMessage(membersFailure));
          return { items: [] as CourseMember[] };
        }),
      ]);
      setCourse(loadedCourse);
      setMembers(membersResult.items);
      setStatus("ready");
      upsertCourse(loadedCourse);
    } catch (loadError) {
      if (isAbortError(loadError)) return;
      setCourse(null);
      setStatus("error");
      setError(errorMessage(loadError));
    }
  }, [courseId, upsertCourse]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    document.title = course ? `${course.title} · The Study` : "Course · The Study";
  }, [course]);

  const canManage =
    Boolean(user) && (user?.role === "admin" || course?.role === "owner" || course?.role === "teacher");

  const syncCourse = (next: Course) => {
    setCourse(next);
    upsertCourse(next);
  };

  const handleAddMember = async (event: FormEvent) => {
    event.preventDefault();
    if (adding) return;
    const address = email.trim();
    if (!address) {
      setAddError("Enter the student’s email address.");
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
      setAddError("Enter a valid email address.");
      return;
    }
    if (members.some((member) => member.email.toLowerCase() === address.toLowerCase())) {
      setAddError("That person is already enrolled in this course.");
      return;
    }
    setAdding(true);
    setAddError(null);
    try {
      const { member } = await api.courses.addMember(courseId, address);
      setMembers((current) => (current.some((item) => item.userId === member.userId) ? current : [...current, member]));
      if (course) syncCourse({ ...course, memberCount: course.memberCount + 1 });
      setEmail("");
      pushToast(`${member.displayName} was enrolled in ${course?.title ?? "the course"}.`, "success");
    } catch (addFailure) {
      setAddError(errorMessage(addFailure));
    } finally {
      setAdding(false);
    }
  };

  const confirmRemove = async () => {
    if (!removing || removeBusy) return;
    setRemoveBusy(true);
    setRemoveError(null);
    const target = removing;
    try {
      await api.courses.removeMember(courseId, target.userId);
      setMembers((current) => current.filter((member) => member.userId !== target.userId));
      if (course) syncCourse({ ...course, memberCount: Math.max(0, course.memberCount - 1) });
      setRemoving(null);
      pushToast(`${target.displayName} was removed from the course.`, "success");
    } catch (removeFailure) {
      setRemoveError(errorMessage(removeFailure));
    } finally {
      setRemoveBusy(false);
    }
  };

  return (
    <div className="scroll-slim min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-4xl px-4 py-6 sm:px-6 sm:py-8">
        <Link
          to="/courses"
          className="inline-flex items-center gap-1.5 rounded-lg text-sm font-medium text-muted transition-colors duration-150 hover:text-ink"
        >
          <ArrowLeft size={16} aria-hidden="true" />
          All courses
        </Link>

        {status === "loading" && !course ? (
          <div className="mt-5 space-y-4" aria-hidden="true">
            <div className="skeleton h-3 w-24" />
            <div className="skeleton h-9 w-2/3" />
            <div className="skeleton h-4 w-full" />
            <div className="skeleton h-4 w-4/5" />
            <div className="skeleton mt-6 h-10 w-48 rounded-xl" />
          </div>
        ) : null}

        {status === "error" ? (
          <div className="card mt-6 flex flex-col items-center px-6 py-10 text-center">
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-danger-soft text-danger">
              <TriangleAlert size={20} aria-hidden="true" />
            </span>
            <h1 className="mt-3 font-display text-xl font-semibold text-ink">We couldn’t open this course</h1>
            <p role="alert" className="mt-1.5 max-w-md text-sm leading-relaxed text-ink-soft">
              {error ?? "The course may not exist, or you don’t have access to it."}
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              <button type="button" className="btn btn-secondary" onClick={() => void load()}>
                <RefreshCw size={15} aria-hidden="true" />
                Try again
              </button>
              <Link to="/courses" className="btn btn-primary">
                Back to courses
              </Link>
            </div>
          </div>
        ) : null}

        {course ? (
          <>
            <header className="card mt-5 overflow-hidden">
              <div className="h-1.5 w-full bg-gradient-to-r from-teal via-teal/70 to-amber/70" aria-hidden="true" />
              <div className="p-5 sm:p-6">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="eyebrow text-teal">{course.subject}</p>
                  <RoleChip role={course.role} />
                </div>
                <h1 className="mt-2 font-display text-3xl font-semibold leading-tight tracking-[-0.02em] text-ink sm:text-4xl">
                  {course.title}
                </h1>
                {course.description ? (
                  <p className="mt-3 max-w-[68ch] whitespace-pre-line text-[0.95rem] leading-relaxed text-ink-soft">
                    {course.description}
                  </p>
                ) : null}

                <dl className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-muted">
                  <div className="flex items-center gap-1.5">
                    <GraduationCap size={15} aria-hidden="true" />
                    <dt className="sr-only">Teacher</dt>
                    <dd>{course.ownerName}</dd>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Users size={15} aria-hidden="true" />
                    <dt className="sr-only">Members</dt>
                    <dd>{pluralize(course.memberCount, "member")}</dd>
                  </div>
                  {course.gradeLevel ? (
                    <div>
                      <dt className="sr-only">Level</dt>
                      <dd>{course.gradeLevel}</dd>
                    </div>
                  ) : null}
                  <div>
                    <dt className="sr-only">Created</dt>
                    <dd>Created {formatDate(course.createdAt)}</dd>
                  </div>
                </dl>

                <div className="mt-5 flex flex-wrap gap-2">
                  <Link to={`/library?course=${course.id}`} className="btn btn-secondary">
                    <BookOpen size={16} aria-hidden="true" />
                    Course documents
                  </Link>
                  <Link to="/" className="btn btn-primary">
                    Ask the tutor
                  </Link>
                </div>
              </div>
            </header>

            <section aria-labelledby="members-heading" className="mt-8">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 id="members-heading" className="font-display text-2xl font-semibold tracking-[-0.015em] text-ink">
                  Members
                </h2>
                <p className="text-xs tabular-nums text-muted">{pluralize(members.length, "person", "people")}</p>
              </div>
              <p className="mt-1 max-w-[62ch] text-sm leading-relaxed text-muted">
                Enrolled students and co-teachers can search materials shared with this course and see it in their
                course scope.
              </p>

              {canManage ? (
                <form onSubmit={(event) => void handleAddMember(event)} noValidate className="card mt-4 p-4">
                  <label htmlFor="enroll-email" className="label">
                    Enroll a student
                  </label>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <input
                      id="enroll-email"
                      name="email"
                      type="email"
                      className="field min-w-0 flex-1"
                      placeholder="student@example.com"
                      value={email}
                      onChange={(event) => {
                        setEmail(event.target.value);
                        setAddError(null);
                      }}
                      autoComplete="off"
                      disabled={adding}
                      aria-invalid={addError ? true : undefined}
                      aria-describedby={`enroll-hint${addError ? " enroll-error" : ""}`}
                    />
                    <button type="submit" className="btn btn-primary shrink-0" disabled={adding}>
                      {adding ? (
                        <Loader2 size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                      ) : (
                        <UserPlus size={16} aria-hidden="true" />
                      )}
                      {adding ? "Enrolling…" : "Enroll student"}
                    </button>
                  </div>
                  <p id="enroll-hint" className="hint">
                    They need an account already — use the email address they registered with.
                  </p>
                  {addError ? (
                    <p id="enroll-error" role="alert" className="field-error">
                      {addError}
                    </p>
                  ) : null}
                </form>
              ) : null}

              {membersError ? (
                <p role="alert" className="mt-4 rounded-xl border border-danger/30 bg-danger-soft/50 px-3 py-2 text-sm text-ink-soft">
                  Couldn’t load the member list: {membersError}{" "}
                  <button type="button" className="font-semibold underline underline-offset-2" onClick={() => void load()}>
                    Try again
                  </button>
                </p>
              ) : null}

              {members.length > 0 ? (
                <ul className="card mt-4 divide-y divide-line overflow-hidden">
                  {members.map((member) => {
                    const removable = canManage && member.role !== "owner";
                    return (
                      <li key={member.userId} className="flex items-center gap-3 px-4 py-3">
                        <span
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-teal-soft text-xs font-semibold text-teal-strong dark:text-teal"
                          aria-hidden="true"
                        >
                          {initials(member.displayName)}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm font-semibold text-ink">
                            <span className="truncate">{member.displayName}</span>
                            <RoleChip role={member.role} />
                            {member.userId === user?.id ? <span className="text-xs font-normal text-muted">(you)</span> : null}
                          </p>
                          <p className="truncate text-xs text-muted">
                            {member.email} · Joined {formatDate(member.enrolledAt)}
                          </p>
                        </div>
                        {removable ? (
                          <button
                            type="button"
                            className="icon-btn shrink-0 hover:text-danger"
                            onClick={() => {
                              setRemoveError(null);
                              setRemoving(member);
                            }}
                            aria-label={`Remove ${member.displayName} from the course`}
                            title="Remove from course"
                          >
                            <Trash2 size={15} aria-hidden="true" />
                          </button>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              ) : !membersError ? (
                <p className="card mt-4 px-4 py-6 text-center text-sm text-muted">
                  No one is enrolled yet. {canManage ? "Enroll students using the form above." : ""}
                </p>
              ) : null}
            </section>
          </>
        ) : null}
      </div>

      <ConfirmDialog
        open={removing !== null}
        title="Remove from course?"
        description={
          <p>
            <span className="font-medium text-ink">{removing?.displayName ?? ""}</span> ({removing?.email ?? ""}) will
            lose access to this course’s shared materials. Their personal documents and conversations are not affected.
          </p>
        }
        confirmLabel="Remove member"
        busyLabel="Removing…"
        busy={removeBusy}
        error={removeError}
        onConfirm={() => void confirmRemove()}
        onCancel={() => {
          if (removeBusy) return;
          setRemoving(null);
          setRemoveError(null);
        }}
      />
    </div>
  );
}
