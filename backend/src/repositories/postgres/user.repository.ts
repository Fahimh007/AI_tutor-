import type { DbPool } from "../../db/pool.js";
import type { UserRecord } from "../types.js";
import { toIso } from "./mappers.js";

interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  display_name: string;
  role: UserRecord["role"];
  education_level: UserRecord["educationLevel"];
  created_at: Date | string;
}

const mapUser = (row: UserRow): UserRecord => ({
  id: row.id,
  email: row.email,
  passwordHash: row.password_hash,
  displayName: row.display_name,
  role: row.role,
  educationLevel: row.education_level,
  createdAt: toIso(row.created_at)!,
});

export interface CreateUserInput {
  email: string;
  passwordHash: string;
  displayName: string;
  role: UserRecord["role"];
  educationLevel?: UserRecord["educationLevel"] | null;
}

export class UserRepository {
  constructor(private readonly pool: DbPool) {}

  async findByEmail(email: string): Promise<UserRecord | null> {
    const result = await this.pool.query<UserRow>("SELECT * FROM users WHERE lower(email) = lower($1)", [
      email,
    ]);
    return result.rows[0] ? mapUser(result.rows[0]) : null;
  }

  async findById(id: string): Promise<UserRecord | null> {
    const result = await this.pool.query<UserRow>("SELECT * FROM users WHERE id = $1", [id]);
    return result.rows[0] ? mapUser(result.rows[0]) : null;
  }

  async create(input: CreateUserInput): Promise<UserRecord> {
    const result = await this.pool.query<UserRow>(
      `INSERT INTO users (email, password_hash, display_name, role, education_level)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [input.email, input.passwordHash, input.displayName, input.role, input.educationLevel ?? null],
    );
    return mapUser(result.rows[0]);
  }

  async count(): Promise<number> {
    const result = await this.pool.query<{ count: string }>("SELECT count(*)::text AS count FROM users");
    return Number(result.rows[0]?.count ?? 0);
  }
}
