import { z } from "zod";
import { userRoleSchema } from "./retrieval.js";

export const emailSchema = z
  .string()
  .trim()
  .min(3)
  .max(254)
  .email("Enter a valid email address")
  .transform((value) => value.toLowerCase());

export const passwordSchema = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .max(128, "Password must be at most 128 characters");

export const educationLevelSchema = z.enum([
  "middle_school",
  "high_school",
  "undergraduate",
  "graduate",
  "self_learner",
]);
export type EducationLevel = z.infer<typeof educationLevelSchema>;

export const registerSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  displayName: z.string().trim().min(2, "Name must be at least 2 characters").max(80),
  role: z.enum(["student", "teacher"]).default("student"),
  educationLevel: educationLevelSchema.optional(),
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, "Password is required").max(128),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const userSchema = z.object({
  id: z.string(),
  email: z.string(),
  displayName: z.string(),
  role: userRoleSchema,
  educationLevel: educationLevelSchema.nullable(),
  createdAt: z.string(),
});
export type User = z.infer<typeof userSchema>;

export const authResponseSchema = z.object({
  user: userSchema,
});
export type AuthResponse = z.infer<typeof authResponseSchema>;

export const publicConfigSchema = z.object({
  allowRegistration: z.boolean(),
  allowStudentCourseUploads: z.boolean(),
  searchConfigured: z.boolean(),
  llmConfigured: z.boolean(),
});
export type PublicConfig = z.infer<typeof publicConfigSchema>;
