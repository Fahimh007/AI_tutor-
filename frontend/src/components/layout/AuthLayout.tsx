import type { ReactNode } from "react";
import { BookOpen, Globe, ShieldCheck } from "lucide-react";
import { BrandSeal, Wordmark } from "../ui/Brand";

const HIGHLIGHTS = [
  {
    Icon: BookOpen,
    title: "Grounded in your materials",
    body: "Passages from your courses are retrieved first and cited with document, section and page.",
  },
  {
    Icon: Globe,
    title: "Real web sources",
    body: "When the web is needed, results keep their true titles, links and dates — never invented ones.",
  },
  {
    Icon: ShieldCheck,
    title: "Citations you can check",
    body: "Every claim points to a numbered source. When the evidence is thin, the tutor tells you.",
  },
];

/** Split-screen frame for sign-in and registration: editorial panel on the left, form on the right. */
export function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="scroll-slim min-h-dvh overflow-y-auto bg-paper text-ink">
      <a href="#auth-main" className="skip-link">
        Skip to form
      </a>
      <div className="mx-auto grid min-h-dvh w-full max-w-6xl lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)]">
        <aside className="relative hidden flex-col justify-between overflow-hidden border-r border-line bg-paper-deep/70 p-10 lg:flex xl:p-14">
          <div className="paper-lines pointer-events-none absolute inset-0 opacity-45" aria-hidden="true" />
          <div
            className="pointer-events-none absolute -right-24 top-1/3 h-72 w-72 rounded-full bg-teal/10 blur-3xl"
            aria-hidden="true"
          />
          <div className="relative flex items-center gap-3">
            <BrandSeal size={40} />
            <Wordmark />
          </div>

          <div className="relative max-w-md py-10">
            <p className="eyebrow">The Study · AI Tutor</p>
            <p className="mt-4 font-display text-[2.65rem] font-semibold leading-[1.08] tracking-[-0.025em] text-ink xl:text-[3rem]">
              Every answer,
              <br />
              <span className="text-teal italic">with its sources.</span>
            </p>
            <p className="mt-4 text-[0.975rem] leading-relaxed text-ink-soft">
              A tutor that reads your course materials first, searches the web only when it helps, and shows you
              exactly where each claim comes from.
            </p>

            <ul className="mt-8 space-y-4">
              {HIGHLIGHTS.map(({ Icon, title, body }) => (
                <li key={title} className="flex gap-3">
                  <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-surface text-teal shadow-card">
                    <Icon size={16} aria-hidden="true" />
                  </span>
                  <span>
                    <span className="block text-sm font-semibold text-ink">{title}</span>
                    <span className="mt-0.5 block text-sm leading-relaxed text-muted">{body}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>

          <p className="relative text-xs leading-relaxed text-muted">
            Answers can be wrong. Check the cited sources before relying on them for graded work.
          </p>
        </aside>

        <main id="auth-main" className="flex flex-col items-center justify-center px-5 py-10 sm:px-10">
          <div className="w-full max-w-md">
            <div className="mb-8 flex items-center gap-2.5 lg:hidden">
              <BrandSeal size={36} />
              <Wordmark />
            </div>
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
