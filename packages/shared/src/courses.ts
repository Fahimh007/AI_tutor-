import { z } from "zod";
import { emailSchema } from "./auth.js";

export const courseRoleSchema = z.enum(["owner", "teacher", "student", "admin"]);
export type CourseRole = z.infer<typeof courseRoleSchema>;

export const createCourseSchema = z.object({
  title: z.string().trim().min(2, "Title must be at least 2 characters").max(140),
  subject: z.string().trim().min(2, "Subject must be at least 2 characters").max(100),
  description: z.string().trim().max(2000).optional().default(""),
  gradeLevel: z.string().trim().max(60).optional(),
});
export type CreateCourseInput = z.infer<typeof createCourseSchema>;

export const courseSchema = z.object({
  id: z.string(),
  title: z.string(),
  subject: z.string(),
  description: z.string(),
  gradeLevel: z.string().nullable(),
  ownerId: z.string(),
  ownerName: z.string(),
  memberCount: z.number().int().nonnegative(),
  role: courseRoleSchema.nullable(),
  createdAt: z.string(),
});
export type Course = z.infer<typeof courseSchema>;

export const courseMemberSchema = z.object({
  userId: z.string(),
  email: z.string(),
  displayName: z.string(),
  role: courseRoleSchema,
  enrolledAt: z.string(),
});
export type CourseMember = z.infer<typeof courseMemberSchema>;

export const addCourseMemberSchema = z.object({
  email: emailSchema,
});
export type AddCourseMemberInput = z.infer<typeof addCourseMemberSchema>;
