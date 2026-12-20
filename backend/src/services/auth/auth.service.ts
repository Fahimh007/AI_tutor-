import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { API_ERROR_CODES, type LoginInput, type PublicConfig, type RegisterInput, type User } from "@ai-tutor/shared";
import type { AppConfig } from "../../config/env.js";
import { conflict, forbidden, unauthorized } from "../../utils/errors.js";
import type { UserRepository } from "../../repositories/postgres/user.repository.js";
import type { UserRecord } from "../../repositories/types.js";

const BCRYPT_ROUNDS = 12;

export function toPublicUser(user: UserRecord): User {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    role: user.role,
    educationLevel: user.educationLevel,
    createdAt: user.createdAt,
  };
}

export class AuthService {
  constructor(
    private readonly users: UserRepository,
    private readonly config: Pick<
      AppConfig,
      "jwtSecret" | "JWT_EXPIRES_IN" | "ALLOW_REGISTRATION" | "llmConfigured" | "searchConfigured" | "ALLOW_STUDENT_COURSE_UPLOADS"
    >,
  ) {}

  getPublicConfig(): PublicConfig {
    return {
      allowRegistration: this.config.ALLOW_REGISTRATION,
      allowStudentCourseUploads: this.config.ALLOW_STUDENT_COURSE_UPLOADS,
      searchConfigured: this.config.searchConfigured,
      llmConfigured: this.config.llmConfigured,
    };
  }

  async register(input: RegisterInput): Promise<UserRecord> {
    if (!this.config.ALLOW_REGISTRATION) {
      throw forbidden("Self-registration is disabled for this server.");
    }
    const existing = await this.users.findByEmail(input.email);
    if (existing) {
      throw conflict("An account with this email already exists. Try signing in instead.", API_ERROR_CODES.CONFLICT);
    }
    const passwordHash = await bcrypt.hash(input.password, BCRYPT_ROUNDS);
    try {
      return await this.users.create({
        email: input.email,
        passwordHash,
        displayName: input.displayName,
        role: input.role,
        educationLevel: input.educationLevel ?? null,
      });
    } catch (error) {
      // Unique index race between two concurrent registrations.
      if (error && typeof error === "object" && (error as { code?: string }).code === "23505") {
        throw conflict("An account with this email already exists. Try signing in instead.", API_ERROR_CODES.CONFLICT);
      }
      throw error;
    }
  }

  async login(input: LoginInput): Promise<UserRecord> {
    const user = await this.users.findByEmail(input.email);
    // Compare against a dummy hash when the user does not exist to reduce timing differences.
    const hash = user?.passwordHash ?? "$2a$12$C6UzMDM.H6dfI/f/IKxGhuV7h5fR5G6Q0m8X7hWn9Z1qKk8u5xW2e";
    const valid = await bcrypt.compare(input.password, hash);
    if (!user || !valid) {
      throw unauthorized("Invalid email or password.");
    }
    return user;
  }

  issueToken(user: Pick<UserRecord, "id" | "role">): string {
    return jwt.sign({ sub: user.id, role: user.role }, this.config.jwtSecret, {
      expiresIn: this.config.JWT_EXPIRES_IN as jwt.SignOptions["expiresIn"],
      issuer: "ai-tutor",
    });
  }

  async resolveToken(token: string): Promise<UserRecord | null> {
    try {
      const payload = jwt.verify(token, this.config.jwtSecret, { issuer: "ai-tutor" }) as jwt.JwtPayload;
      if (!payload.sub) return null;
      return await this.users.findById(String(payload.sub));
    } catch {
      return null;
    }
  }

  async getById(id: string): Promise<UserRecord | null> {
    return this.users.findById(id);
  }
}
