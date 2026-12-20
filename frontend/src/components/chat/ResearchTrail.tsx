import { BookOpen, Globe, Loader2, TriangleAlert } from "lucide-react";
import type { Message } from "@ai-tutor/shared";
import type { TrailStep } from "../../stores/chat-store";
import { pluralize } from "../../lib/format";

/** Reconstructs research-trail steps from a persisted assistant message. */
export function trailFromMessage(message: Message): TrailStep[] {
  const meta = message.metadata.retrieval;
  if (!meta) return [];
  const steps: TrailStep[] = [];

  if (meta.plannedRag || meta.ragOk === false) {
    if (meta.ragOk === false) {
      steps.push({ id: "rag", kind: "retrieval", status: "failed", label: "Course materials unavailable" });
    } else if (meta.usedRag && meta.passages > 0) {
      steps.push({
        id: "rag",
        kind: "retrieval",
        status: "ok",
        label: `Found ${pluralize(meta.passages, "passage")} in course materials`,
        count: meta.passages,
      });
    } else {
      steps.push({ id: "rag", kind: "retrieval", status: "empty", label: "No matching passages in course materials" });
    }
  }

  if (meta.plannedWeb || meta.webOk === false) {
    if (meta.webOk === false) {
      steps.push({ id: "web", kind: "web", status: "failed", label: "Web search unavailable" });
    } else if (meta.usedWeb && meta.webResults > 0) {
      steps.push({
        id: "web",
        kind: "web",
        status: "ok",
        label: `Found ${pluralize(meta.webResults, "web result")}`,
        count: meta.webResults,
      });
    } else if (meta.webOk === true) {
      steps.push({ id: "web", kind: "web", status: "empty", label: "No web results matched" });
    }
  }

  return steps;
}

const CHIP_CLASS: Record<string, string> = {
  "retrieval:running": "chip",
  "retrieval:ok": "chip chip-teal",
  "retrieval:empty": "chip",
  "retrieval:failed": "chip chip-danger",
  "web:running": "chip",
  "web:ok": "chip chip-amber",
  "web:empty": "chip",
  "web:failed": "chip chip-danger",
};

/** Subtle, accessible status chips describing what the tutor consulted (no hidden reasoning). */
export function ResearchTrail({ steps, label = "Research trail" }: { steps: TrailStep[]; label?: string }) {
  if (steps.length === 0) return null;
  const failedNotes = steps
    .filter((step) => step.status === "failed" && step.detail)
    .map((step) => step.detail as string);

  return (
    <div className="mb-3">
      <ul className="flex flex-wrap items-center gap-1.5" aria-label={label}>
        {steps.map((step) => {
          const KindIcon = step.kind === "retrieval" ? BookOpen : Globe;
          const icon =
            step.status === "running" ? (
              <Loader2 size={13} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
            ) : step.status === "failed" ? (
              <TriangleAlert size={13} aria-hidden="true" />
            ) : (
              <KindIcon size={13} aria-hidden="true" />
            );
          return (
            <li
              key={step.id}
              className={`${CHIP_CLASS[`${step.kind}:${step.status}`] ?? "chip"} ${step.status === "running" ? "border-dashed" : ""}`}
              title={step.detail}
            >
              {icon}
              <span className="truncate">{step.label}</span>
              {step.kind === "web" && step.status === "running" && step.detail ? (
                <span className="hidden max-w-[30ch] truncate font-normal text-muted sm:inline">{step.detail}</span>
              ) : null}
            </li>
          );
        })}
      </ul>
      {failedNotes.length > 0 ? (
        <p className="mt-1.5 text-xs leading-relaxed text-muted">{failedNotes.join(" ")}</p>
      ) : null}
    </div>
  );
}
