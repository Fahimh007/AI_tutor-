import { useEffect } from "react";
import { Link } from "react-router-dom";
import { Compass, MessageSquare, Library } from "lucide-react";

export function NotFoundPage() {
  useEffect(() => {
    document.title = "Page not found · The Study";
  }, []);

  return (
    <div className="scroll-slim min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-xl flex-col items-center px-4 py-16 text-center sm:py-24">
        <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-teal-soft text-teal-strong dark:text-teal">
          <Compass size={26} aria-hidden="true" />
        </span>
        <p className="eyebrow mt-5">Error 404</p>
        <h1 className="mt-2 font-display text-3xl font-semibold tracking-[-0.02em] text-ink sm:text-4xl">
          This page isn’t on the syllabus
        </h1>
        <p className="mt-3 max-w-md text-[0.95rem] leading-relaxed text-muted">
          The address may be mistyped, or the page may have moved. Head back to the tutor or browse your materials.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <Link to="/" className="btn btn-primary">
            <MessageSquare size={16} aria-hidden="true" />
            Ask the tutor
          </Link>
          <Link to="/library" className="btn btn-secondary">
            <Library size={16} aria-hidden="true" />
            Open the Library
          </Link>
        </div>
      </div>
    </div>
  );
}
