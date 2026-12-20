import type { CourseRole } from "@ai-tutor/shared";
import type { DbPool } from "../../db/pool.js";
import { withTransaction } from "../../db/pool.js";
import type { CourseMemberRecord, CourseRecord } from "../types.js";
import { toIso } from "./mappers.js";

interface CourseRow {
  id: string;
  title: string;
  subject: string;
  description: string;
  grade_level: string | null;
  owner_id: string;
  owner_name: string;
  member_count: string;
  role: CourseRole | null;
  created_at: Date | string;
}

const mapCourse = (row: CourseRow): CourseRecord => ({
  id: row.id,
  title: row.title,
  subject: row.subject,
  description: row.description,
  gradeLevel: row.grade_level,
  ownerId: row.owner_id,
  ownerName: row.owner_name,
  memberCount: Number(row.member_count),
  role: row.role,
  createdAt: toIso(row.created_at)!,
});

interface MemberRow {
  user_id: string;
  email: string;
  display_name: string;
  role: CourseRole;
  enrolled_at: Date | string;
}

const mapMember = (row: MemberRow): CourseMemberRecord => ({
  userId: row.user_id,
  email: row.email,
  displayName: row.display_name,
  role: row.role,
  enrolledAt: toIso(row.enrolled_at)!,
});

const COURSE_SELECT = `
  SELECT c.id, c.title, c.subject, c.description, c.grade_level, c.owner_id,
         u.display_name AS owner_name,
         (SELECT count(*)::text FROM course_enrollments ce WHERE ce.course_id = c.id) AS member_count,
         e.role AS role,
         c.created_at
  FROM courses c
  JOIN users u ON u.id = c.owner_id
  LEFT JOIN course_enrollments e ON e.course_id = c.id AND e.user_id = $1
`;

export class CourseRepository {
  constructor(private readonly pool: DbPool) {}

  async listForUser(userId: string, includeAll: boolean): Promise<CourseRecord[]> {
    const result = await this.pool.query<CourseRow>(
      includeAll
        ? `SELECT c.id, c.title, c.subject, c.description, c.grade_level, c.owner_id,
                  u.display_name AS owner_name,
                  (SELECT count(*)::text FROM course_enrollments ce WHERE ce.course_id = c.id) AS member_count,
                  CASE WHEN c.owner_id = $1 THEN 'owner' ELSE 'admin' END AS role,
                  c.created_at
           FROM courses c JOIN users u ON u.id = c.owner_id
           ORDER BY c.created_at DESC`
        : `${COURSE_SELECT} WHERE e.user_id IS NOT NULL ORDER BY c.created_at DESC`,
      [userId],
    );
    return result.rows.map(mapCourse);
  }

  async findByIdForUser(courseId: string, userId: string): Promise<CourseRecord | null> {
    const result = await this.pool.query<CourseRow>(`${COURSE_SELECT} WHERE c.id = $2`, [userId, courseId]);
    return result.rows[0] ? mapCourse(result.rows[0]) : null;
  }

  async findById(courseId: string): Promise<CourseRecord | null> {
    const result = await this.pool.query<CourseRow>(
      `SELECT c.id, c.title, c.subject, c.description, c.grade_level, c.owner_id,
              u.display_name AS owner_name,
              (SELECT count(*)::text FROM course_enrollments ce WHERE ce.course_id = c.id) AS member_count,
              NULL AS role, c.created_at
       FROM courses c JOIN users u ON u.id = c.owner_id WHERE c.id = $1`,
      [courseId],
    );
    return result.rows[0] ? mapCourse(result.rows[0]) : null;
  }

  async getMembership(courseId: string, userId: string): Promise<CourseRole | null> {
    const result = await this.pool.query<{ role: CourseRole }>(
      "SELECT role FROM course_enrollments WHERE course_id = $1 AND user_id = $2",
      [courseId, userId],
    );
    return result.rows[0]?.role ?? null;
  }

  async create(input: {
    title: string;
    subject: string;
    description: string;
    gradeLevel: string | null;
    ownerId: string;
  }): Promise<string> {
    return withTransaction(this.pool, async (client) => {
      const course = await client.query<{ id: string }>(
        `INSERT INTO courses (title, subject, description, grade_level, owner_id)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [input.title, input.subject, input.description, input.gradeLevel, input.ownerId],
      );
      const courseId = course.rows[0].id;
      await client.query(
        `INSERT INTO course_enrollments (course_id, user_id, role) VALUES ($1, $2, 'owner')`,
        [courseId, input.ownerId],
      );
      return courseId;
    });
  }

  async listMembers(courseId: string): Promise<CourseMemberRecord[]> {
    const result = await this.pool.query<MemberRow>(
      `SELECT e.user_id, u.email, u.display_name, e.role, e.enrolled_at
       FROM course_enrollments e JOIN users u ON u.id = e.user_id
       WHERE e.course_id = $1
       ORDER BY CASE e.role WHEN 'owner' THEN 0 WHEN 'teacher' THEN 1 ELSE 2 END, u.display_name`,
      [courseId],
    );
    return result.rows.map(mapMember);
  }

  async addMemberByEmail(
    courseId: string,
    email: string,
    role: Exclude<CourseRole, "owner" | "admin"> = "student",
  ): Promise<CourseMemberRecord | null> {
    const user = await this.pool.query<{ id: string }>("SELECT id FROM users WHERE lower(email) = lower($1)", [
      email,
    ]);
    if (!user.rows[0]) return null;
    await this.pool.query(
      `INSERT INTO course_enrollments (course_id, user_id, role) VALUES ($1, $2, $3)
       ON CONFLICT (course_id, user_id) DO NOTHING`,
      [courseId, user.rows[0].id, role],
    );
    const member = await this.pool.query<MemberRow>(
      `SELECT e.user_id, u.email, u.display_name, e.role, e.enrolled_at
       FROM course_enrollments e JOIN users u ON u.id = e.user_id
       WHERE e.course_id = $1 AND e.user_id = $2`,
      [courseId, user.rows[0].id],
    );
    return member.rows[0] ? mapMember(member.rows[0]) : null;
  }

  async removeMember(courseId: string, userId: string): Promise<boolean> {
    const result = await this.pool.query(
      "DELETE FROM course_enrollments WHERE course_id = $1 AND user_id = $2 AND role <> 'owner'",
      [courseId, userId],
    );
    return (result.rowCount ?? 0) > 0;
  }

  /** Course ids the user may access (all courses for admins). */
  async accessibleCourseIds(userId: string, isAdmin: boolean): Promise<string[]> {
    const result = isAdmin
      ? await this.pool.query<{ id: string }>("SELECT id FROM courses")
      : await this.pool.query<{ id: string }>(
          `SELECT c.id FROM courses c
           WHERE c.owner_id = $1 OR EXISTS (
             SELECT 1 FROM course_enrollments e WHERE e.course_id = c.id AND e.user_id = $1
           )`,
          [userId],
        );
    return result.rows.map((row) => row.id);
  }
}
