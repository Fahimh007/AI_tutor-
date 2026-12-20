import type { Where } from "chromadb";

/** Server-resolved access context. Never build this from client-supplied course or user ids. */
export interface KnowledgeAccess {
  userId: string;
  role: "student" | "teacher" | "admin";
  isAdmin: boolean;
  accessibleCourseIds: string[];
}

/**
 * Builds the Chroma metadata filter enforcing knowledge scopes:
 * - global documents: every authenticated user
 * - course documents: only courses the user belongs to (all courses for admins)
 * - personal documents: only the owner (even admins do not retrieve other users' personal uploads in chat)
 * When a course is selected, global + that course + the user's own personal documents are searchable.
 */
export function buildKnowledgeFilter(access: KnowledgeAccess, selectedCourseId?: string | null): Where {
  const courseIds = selectedCourseId ? [selectedCourseId] : access.accessibleCourseIds;
  const clauses: Where[] = [{ scope: { $eq: "global" } }];
  if (courseIds.length > 0) {
    clauses.push({
      $and: [{ scope: { $eq: "course" } }, { courseId: { $in: courseIds } }],
    } as Where);
  }
  clauses.push({
    $and: [{ scope: { $eq: "personal" } }, { ownerId: { $eq: access.userId } }],
  } as Where);
  return { $or: clauses } as Where;
}
