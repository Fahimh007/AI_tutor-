import type { Course, CourseMember, CreateCourseInput } from "@ai-tutor/shared";
import { conflict, forbidden, notFound } from "../../utils/errors.js";
import type { CourseRepository } from "../../repositories/postgres/course.repository.js";
import type { CourseMemberRecord, CourseRecord, UserRecord } from "../../repositories/types.js";
import type { KnowledgeAccess } from "../rag/retrieval-policy.js";

export function toCourseDto(record: CourseRecord): Course {
  return {
    id: record.id,
    title: record.title,
    subject: record.subject,
    description: record.description,
    gradeLevel: record.gradeLevel,
    ownerId: record.ownerId,
    ownerName: record.ownerName,
    memberCount: record.memberCount,
    role: record.role,
    createdAt: record.createdAt,
  };
}

export function toCourseMemberDto(record: CourseMemberRecord): CourseMember {
  return {
    userId: record.userId,
    email: record.email,
    displayName: record.displayName,
    role: record.role,
    enrolledAt: record.enrolledAt,
  };
}

export class CourseService {
  constructor(private readonly courses: CourseRepository) {}

  async getKnowledgeAccess(user: UserRecord): Promise<KnowledgeAccess> {
    const isAdmin = user.role === "admin";
    const accessibleCourseIds = await this.courses.accessibleCourseIds(user.id, isAdmin);
    return { userId: user.id, role: user.role, isAdmin, accessibleCourseIds };
  }

  /** Lists courses the user belongs to; admins see every course. */
  async listCourses(user: UserRecord): Promise<Course[]> {
    const records = await this.courses.listForUser(user.id, user.role === "admin");
    return records.map(toCourseDto);
  }

  async getCourse(user: UserRecord, courseId: string): Promise<Course> {
    const course = await this.courses.findByIdForUser(courseId, user.id);
    if (!course) {
      const exists = await this.courses.findById(courseId);
      if (!exists) throw notFound("Course not found.");
      if (user.role !== "admin") throw forbidden("You do not have access to this course.");
      return toCourseDto({ ...exists, role: "admin" });
    }
    if (user.role === "admin" && !course.role) course.role = "admin";
    return toCourseDto(course);
  }

  async createCourse(user: UserRecord, input: CreateCourseInput): Promise<Course> {
    if (user.role === "student") {
      throw forbidden("Only teachers and administrators can create courses.");
    }
    const id = await this.courses.create({
      title: input.title,
      subject: input.subject,
      description: input.description ?? "",
      gradeLevel: input.gradeLevel?.trim() || null,
      ownerId: user.id,
    });
    return this.getCourse(user, id);
  }

  async assertCourseAccess(user: UserRecord, courseId: string): Promise<CourseRecord> {
    const course = await this.courses.findByIdForUser(courseId, user.id);
    if (course) return course;
    const exists = await this.courses.findById(courseId);
    if (!exists) throw notFound("Course not found.");
    if (user.role === "admin") return exists;
    throw forbidden("You do not have access to this course.");
  }

  async canManageCourse(user: UserRecord, courseId: string): Promise<boolean> {
    if (user.role === "admin") {
      return (await this.courses.findById(courseId)) !== null;
    }
    const role = await this.courses.getMembership(courseId, user.id);
    return role === "owner" || role === "teacher";
  }

  async listMembers(user: UserRecord, courseId: string): Promise<CourseMember[]> {
    await this.assertCourseAccess(user, courseId);
    return (await this.courses.listMembers(courseId)).map(toCourseMemberDto);
  }

  async addMember(user: UserRecord, courseId: string, email: string): Promise<CourseMember> {
    await this.assertCourseAccess(user, courseId);
    if (!(await this.canManageCourse(user, courseId))) {
      throw forbidden("Only the course owner, a co-teacher, or an administrator can manage enrollment.");
    }
    const member = await this.courses.addMemberByEmail(courseId, email, "student");
    if (!member) throw notFound("No registered user was found with that email address.");
    return toCourseMemberDto(member);
  }

  async removeMember(user: UserRecord, courseId: string, memberId: string): Promise<void> {
    await this.assertCourseAccess(user, courseId);
    if (!(await this.canManageCourse(user, courseId))) {
      throw forbidden("Only the course owner, a co-teacher, or an administrator can manage enrollment.");
    }
    const members = await this.courses.listMembers(courseId);
    const target = members.find((member) => member.userId === memberId);
    if (!target) throw notFound("That user is not enrolled in this course.");
    if (target.role === "owner") throw conflict("The course owner cannot be removed from the course.");
    await this.courses.removeMember(courseId, memberId);
  }
}
