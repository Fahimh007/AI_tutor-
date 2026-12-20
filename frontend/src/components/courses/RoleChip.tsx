import type { CourseRole } from "@ai-tutor/shared";

const ROLE_META: Record<CourseRole, { label: string; className: string }> = {
  owner: { label: "Owner", className: "chip chip-teal" },
  teacher: { label: "Co-teacher", className: "chip chip-amber" },
  student: { label: "Student", className: "chip" },
  admin: { label: "Admin", className: "chip chip-amber" },
};

/** Small badge describing the viewer's relationship to a course. */
export function RoleChip({ role }: { role: CourseRole | null | undefined }) {
  if (!role) return null;
  const meta = ROLE_META[role];
  return <span className={`${meta.className} shrink-0`}>{meta.label}</span>;
}
