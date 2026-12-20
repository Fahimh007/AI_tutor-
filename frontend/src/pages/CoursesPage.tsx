import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowRight, GraduationCap, Plus, RefreshCw, TriangleAlert, Users } from "lucide-react";
import type { Course } from "@ai-tutor/shared";
import { useAuthStore } from "../stores/auth-store";
import { useCourseStore } from "../stores/course-store";
import { useUiStore } from "../stores/ui-store";
import { pluralize } from "../lib/format";
import { CreateCourseDialog } from "../components/courses/CreateCourseDialog";
import { RoleChip } from "../components/courses/RoleChip";

function CourseSkeleton() {
  return (
    <div className="card space-y-3 p-5" aria-hidden="true">
      <div className="skeleton h-3 w-20" />
      <div className="skeleton h-6 w-3/4" />
      <div className="skeleton h-3.5 w-full" />
      <div className="skeleton h-3.5 w-2/3" />
      <div className="skeleton h-4 w-1/2" />
    </div>
  );
}

export function CoursesPage() {
  const navigate = useNavigate();
  const user = useAuthStore((state) => state.user);
  const courses = useCourseStore((state) => state.courses);
  const status = useCourseStore((state) => state.status);
  const error = useCourseStore((state) => state.error);
  const loadCourses = useCourseStore((state) => state.loadCourses);
  const upsertCourse = useCourseStore((state) => state.upsertCourse);
  const pushToast = useUiStore((state) => state.pushToast);
  const [createOpen, setCreateOpen] = useState(false);

  const canCreate = user?.role === "teacher" || user?.role === "admin";

  useEffect(() => {
    document.title = "Courses · The Study";
    void loadCourses();
  }, [loadCourses]);

  const handleCreated = (course: Course) => {
    upsertCourse(course);
    setCreateOpen(false);
    pushToast("Course created. You can now enroll students.", "success");
    navigate(`/courses/${course.id}`);
  };

  const loading = status === "loading" && courses.length === 0;

  return (
    <div className="scroll-slim min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6 sm:py-8">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <p className="eyebrow">Courses</p>
            <h1 className="mt-1.5 font-display text-3xl font-semibold tracking-[-0.02em] text-ink sm:text-4xl">
              Your courses
            </h1>
            <p className="mt-2 max-w-[58ch] text-sm leading-relaxed text-muted">
              Each course groups shared materials and the people who can search them. Scope a tutor question to one
              course when you want answers from that class alone.
            </p>
          </div>
          {canCreate ? (
            <button type="button" className="btn btn-primary shrink-0" onClick={() => setCreateOpen(true)}>
              <Plus size={17} aria-hidden="true" />
              New course
            </button>
          ) : null}
        </header>

        <div className="mt-7">
          {loading ? (
            <div className="grid gap-3.5 sm:grid-cols-2">
              <CourseSkeleton />
              <CourseSkeleton />
            </div>
          ) : null}

          {status === "error" && courses.length === 0 ? (
            <div className="card flex flex-col items-center px-6 py-10 text-center">
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-danger-soft text-danger">
                <TriangleAlert size={20} aria-hidden="true" />
              </span>
              <h2 className="mt-3 font-display text-xl font-semibold text-ink">We couldn’t load your courses</h2>
              <p role="alert" className="mt-1.5 max-w-md text-sm leading-relaxed text-ink-soft">
                {error ?? "Please try again in a moment."}
              </p>
              <button type="button" className="btn btn-secondary mt-4" onClick={() => void loadCourses({ force: true })}>
                <RefreshCw size={15} aria-hidden="true" />
                Try again
              </button>
            </div>
          ) : null}

          {status === "ready" && courses.length === 0 ? (
            <div className="card flex flex-col items-center px-6 py-12 text-center">
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-teal-soft text-teal-strong dark:text-teal">
                <GraduationCap size={24} aria-hidden="true" />
              </span>
              <h2 className="mt-3 font-display text-xl font-semibold text-ink">
                {canCreate ? "You haven’t created a course yet" : "You’re not enrolled in a course yet"}
              </h2>
              <p className="mt-1.5 max-w-md text-sm leading-relaxed text-muted">
                {canCreate
                  ? "Create a course to gather shared materials and enroll students by the email they registered with."
                  : `Ask your teacher to add you to a course using ${user?.email ?? "the email you registered with"}. You can still upload personal documents in the Library meanwhile.`}
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                {canCreate ? (
                  <button type="button" className="btn btn-primary" onClick={() => setCreateOpen(true)}>
                    <Plus size={17} aria-hidden="true" />
                    Create a course
                  </button>
                ) : null}
                <Link to="/library" className="btn btn-secondary">
                  Go to Library
                </Link>
              </div>
            </div>
          ) : null}

          {courses.length > 0 ? (
            <ul className="grid gap-3.5 sm:grid-cols-2">
              {courses.map((course) => (
                <li key={course.id} className="list-virtual">
                  <Link
                    to={`/courses/${course.id}`}
                    className="card group flex h-full flex-col p-5 transition-[border-color,box-shadow,transform] duration-150 hover:border-teal/45 hover:shadow-pop active:translate-y-px"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <p className="eyebrow text-teal">{course.subject}</p>
                      <RoleChip role={course.role} />
                    </div>
                    <h2 className="mt-2 font-display text-xl font-semibold leading-snug tracking-[-0.01em] text-ink">
                      {course.title}
                    </h2>
                    <p className="mt-1.5 line-clamp-3 text-sm leading-relaxed text-ink-soft">
                      {course.description || "No description yet."}
                    </p>
                    <div className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-5 text-xs text-muted">
                      <span className="inline-flex items-center gap-1.5">
                        <Users size={14} aria-hidden="true" />
                        {pluralize(course.memberCount, "member")}
                      </span>
                      <span className="min-w-0 truncate">Taught by {course.ownerName}</span>
                      {course.gradeLevel ? <span className="truncate">{course.gradeLevel}</span> : null}
                      <span className="ml-auto inline-flex items-center gap-1 font-semibold text-teal opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100">
                        Open
                        <ArrowRight size={13} aria-hidden="true" />
                      </span>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>

      {createOpen ? (
        <CreateCourseDialog onClose={() => setCreateOpen(false)} onCreated={handleCreated} />
      ) : null}
    </div>
  );
}
