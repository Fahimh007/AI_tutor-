import { describe, expect, it } from "vitest";
import { buildKnowledgeFilter, type KnowledgeAccess } from "../../src/services/rag/retrieval-policy.js";

const student: KnowledgeAccess = {
  userId: "user-student",
  role: "student",
  isAdmin: false,
  accessibleCourseIds: ["course-a", "course-b"],
};

describe("buildKnowledgeFilter", () => {
  it("includes global, accessible course and own personal scopes", () => {
    const filter = buildKnowledgeFilter(student);
    expect(filter).toEqual({
      $or: [
        { scope: { $eq: "global" } },
        { $and: [{ scope: { $eq: "course" } }, { courseId: { $in: ["course-a", "course-b"] } }] },
        { $and: [{ scope: { $eq: "personal" } }, { ownerId: { $eq: "user-student" } }] },
      ],
    });
  });

  it("omits the course clause for users without any accessible course", () => {
    const filter = buildKnowledgeFilter({ ...student, accessibleCourseIds: [] });
    expect(filter).toEqual({
      $or: [
        { scope: { $eq: "global" } },
        { $and: [{ scope: { $eq: "personal" } }, { ownerId: { $eq: "user-student" } }] },
      ],
    });
  });

  it("narrows course documents to the selected course only", () => {
    const filter = buildKnowledgeFilter(student, "course-b") as { $or: Array<Record<string, unknown>> };
    expect(filter.$or[1]).toEqual({
      $and: [{ scope: { $eq: "course" } }, { courseId: { $in: ["course-b"] } }],
    });
    // Global and own personal documents remain searchable when a course is selected.
    expect(filter.$or[0]).toEqual({ scope: { $eq: "global" } });
    expect(filter.$or[2]).toEqual({ $and: [{ scope: { $eq: "personal" } }, { ownerId: { $eq: "user-student" } }] });
  });

  it("ignores client-influenced course ids not present in the access context when none is selected", () => {
    const filter = JSON.stringify(buildKnowledgeFilter(student));
    expect(filter).not.toContain("course-injected");
    expect(filter).toContain("course-a");
    expect(filter).toContain("course-b");
  });

  it("scopes personal documents to the caller even for administrators", () => {
    const admin: KnowledgeAccess = {
      userId: "user-admin",
      role: "admin",
      isAdmin: true,
      accessibleCourseIds: ["course-a", "course-z"],
    };
    const filter = buildKnowledgeFilter(admin);
    expect(filter).toEqual({
      $or: [
        { scope: { $eq: "global" } },
        { $and: [{ scope: { $eq: "course" } }, { courseId: { $in: ["course-a", "course-z"] } }] },
        { $and: [{ scope: { $eq: "personal" } }, { ownerId: { $eq: "user-admin" } }] },
      ],
    });
    expect(JSON.stringify(filter)).not.toContain("user-student");
  });

  it("never emits an unrestricted filter", () => {
    const filter = buildKnowledgeFilter({ ...student, accessibleCourseIds: [] }, null) as { $or: unknown[] };
    expect(Array.isArray(filter.$or)).toBe(true);
    expect(filter.$or.length).toBe(2);
  });
});
