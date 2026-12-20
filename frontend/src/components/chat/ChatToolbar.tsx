import type { Course, RetrievalMode } from "@ai-tutor/shared";

export const MODE_OPTIONS: Array<{
  value: RetrievalMode;
  label: string;
  fullLabel: string;
  description: string;
}> = [
  {
    value: "hybrid",
    label: "Hybrid",
    fullLabel: "Hybrid search",
    description: "Course materials first, with the web as a supplement.",
  },
  {
    value: "rag",
    label: "Materials",
    fullLabel: "Course materials only",
    description: "Answer only from course materials you can access.",
  },
  {
    value: "web",
    label: "Web",
    fullLabel: "Web search only",
    description: "Answer only from real web results with their links.",
  },
];

interface ChatToolbarProps {
  title: string;
  titlePending?: boolean;
  mode: RetrievalMode;
  onModeChange: (mode: RetrievalMode) => void;
  courses: Array<Pick<Course, "id" | "title">>;
  courseId: string | null;
  onCourseChange: (courseId: string | null) => void;
}

/** Conversation header: title plus URL-backed controls for answer source and course scope. */
export function ChatToolbar({
  title,
  titlePending = false,
  mode,
  onModeChange,
  courses,
  courseId,
  onCourseChange,
}: ChatToolbarProps) {
  const activeMode = MODE_OPTIONS.find((option) => option.value === mode) ?? MODE_OPTIONS[0];

  return (
    <header className="border-b border-line bg-paper/95 px-4 py-2.5 sm:px-6">
      <div className="mx-auto flex w-full max-w-3xl flex-wrap items-center gap-x-4 gap-y-2.5">
        <div className="flex min-w-0 flex-1 basis-52 items-center gap-2">
          {titlePending ? (
            <>
              <span className="skeleton h-5 w-48 max-w-full" aria-hidden="true" />
              <span className="sr-only">Loading conversation</span>
            </>
          ) : (
            <h1 className="truncate font-display text-lg font-semibold tracking-[-0.01em] text-ink" title={title}>
              {title}
            </h1>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Answer source"
            className="inline-flex shrink-0 items-center gap-0.5 rounded-xl border border-line bg-surface-2 p-0.5"
          >
            {MODE_OPTIONS.map((option) => {
              const active = option.value === mode;
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={active}
                  aria-label={option.fullLabel}
                  title={option.description}
                  onClick={() => onModeChange(option.value)}
                  className={`inline-flex h-8 items-center rounded-[0.6rem] px-2.5 text-xs font-semibold transition-[background-color,color,box-shadow] duration-150 ${
                    active ? "bg-surface text-ink shadow-card" : "text-muted hover:text-ink"
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>

          <div className="flex min-w-0 items-center">
            <label htmlFor="chat-course" className="sr-only">
              Course scope
            </label>
            <select
              id="chat-course"
              name="course"
              className="field field-sm w-auto max-w-44 py-0 pr-8 text-xs font-medium"
              value={courseId ?? ""}
              onChange={(event) => onCourseChange(event.target.value || null)}
              title="Limit course-material search to one course"
            >
              <option value="">All my courses</option>
              {courses.map((course) => (
                <option key={course.id} value={course.id}>
                  {course.title}
                </option>
              ))}
            </select>
          </div>
        </div>

        <p className="w-full text-xs leading-relaxed text-muted sm:sr-only">{activeMode.description}</p>
      </div>
    </header>
  );
}
