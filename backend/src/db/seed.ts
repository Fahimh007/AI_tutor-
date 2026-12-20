import fs from "node:fs/promises";
import path from "node:path";
import bcrypt from "bcryptjs";
import { getConfig } from "../config/env.js";
import { createLogger } from "../utils/logger.js";
import { sha256 } from "../utils/text.js";
import { createPool } from "./pool.js";
import { runMigrations } from "./migrate.js";
import { UserRepository } from "../repositories/postgres/user.repository.js";
import { CourseRepository } from "../repositories/postgres/course.repository.js";
import { DocumentRepository } from "../repositories/postgres/document.repository.js";
import { IngestionJobRepository } from "../repositories/postgres/ingestion-job.repository.js";

export const DEMO_ACCOUNTS = {
  admin: { email: "admin@aitutor.local", password: "Admin123!", displayName: "Avery Admin" },
  teacher: { email: "teacher@aitutor.local", password: "Teacher123!", displayName: "Dr. Maya Chen" },
  student: { email: "student@aitutor.local", password: "Student123!", displayName: "Sam Rivera" },
} as const;

const SAMPLE_NOTES = `# Newton's Laws of Motion — Study Notes

## 1. Introduction

Classical mechanics describes how objects move when forces act on them. Isaac Newton's three laws of motion form the foundation of classical mechanics for objects moving well below the speed of light. These notes summarize each law, give everyday examples, and work through a short problem.

## 2. Newton's First Law (Law of Inertia)

An object at rest stays at rest, and an object in motion continues moving at a constant velocity in a straight line, unless acted on by a net external force.

Inertia is the tendency of an object to resist changes in its state of motion. Mass is a measure of inertia: an object with more mass is harder to accelerate. A book resting on a table stays at rest because the downward gravitational force is balanced by the upward normal force from the table; the net force is zero.

A common misconception is that a net force is needed to keep an object moving. In everyday life a sliding box slows down because of friction, not because motion "runs out." In a frictionless idealization, the box would keep sliding forever at constant velocity.

## 3. Newton's Second Law (F = ma)

The net force on an object equals its mass multiplied by its acceleration: F_net = m a. Acceleration points in the same direction as the net force, and it is inversely proportional to the mass for a fixed net force.

The equation is a vector equation. In one dimension, choosing right as positive, we write F_net = m a_x. When several forces act, first add them as vectors to find the net force, then divide by the mass. The SI unit of force is the newton (N), where 1 N = 1 kg·m/s².

Example: A 4 kg box sits on a frictionless horizontal floor. A horizontal push of 12 N to the right is applied. The net horizontal force is 12 N, so the acceleration is a = F_net / m = 12 N / 4 kg = 3 m/s² to the right. If the push were 12 N and kinetic friction were 4 N to the left, the net force would be 8 N and the acceleration would be 2 m/s².

## 4. Newton's Third Law (Action and Reaction)

For every action force there is an equal in magnitude and opposite in direction reaction force. If object A exerts a force on object B, then B exerts a force of the same size and opposite direction on A.

A key idea is that the action-reaction pair acts on two different objects, so the two forces never cancel each other when analyzing a single object. When you push against a wall, the wall pushes back on you with the same magnitude. A rocket moves forward because it expels gas backward; the gas pushes the rocket forward. When Earth pulls a falling apple downward with gravitational force, the apple pulls Earth upward with an equal force, but Earth's much larger mass makes its acceleration negligible.

## 5. Friction and Free-Body Diagrams

Friction is a contact force that opposes relative sliding motion. Static friction adjusts up to a maximum value, while kinetic friction is approximately constant and is usually smaller than the maximum static friction. The normal force is perpendicular to the contact surface.

To solve dynamics problems, draw a free-body diagram: represent the object as a dot, draw each force as an arrow, choose coordinate axes, write Newton's second law for each axis, and solve for the unknown. For a block on a horizontal surface with no vertical acceleration, the normal force equals the weight, N = mg, so the maximum static friction is μ_s N = μ_s m g.

## 6. Common Misconceptions and Summary

- Forces are not required to sustain motion; a net force is required to change motion.
- Action-reaction pairs act on different objects and do not cancel in a single free-body diagram.
- Mass and weight are different: weight is the gravitational force W = m g, measured in newtons, while mass is measured in kilograms.
- Always define the system before summing forces.

Summary: Newton's first law explains equilibrium and inertia, the second law quantifies how net force produces acceleration, and the third law states that forces always occur in equal and opposite pairs on different objects.
`;

async function main(): Promise<void> {
  const config = getConfig();
  const logger = createLogger(config);
  const pool = createPool(config, logger);
  try {
    await runMigrations(pool);
    const users = new UserRepository(pool);
    const courses = new CourseRepository(pool);
    const documents = new DocumentRepository(pool);
    const jobs = new IngestionJobRepository(pool);

    const ensureUser = async (
      account: (typeof DEMO_ACCOUNTS)[keyof typeof DEMO_ACCOUNTS],
      role: "admin" | "teacher" | "student",
    ) => {
      const existing = await users.findByEmail(account.email);
      if (existing) return existing;
      const passwordHash = await bcrypt.hash(account.password, BCRYPT_COST);
      const created = await users.create({
        email: account.email,
        passwordHash,
        displayName: account.displayName,
        role,
      });
      logger.info({ email: account.email, role }, "Seeded demo user");
      return created;
    };
    const BCRYPT_COST = 10;
    const admin = await ensureUser(DEMO_ACCOUNTS.admin, "admin");
    const teacher = await ensureUser(DEMO_ACCOUNTS.teacher, "teacher");
    const student = await ensureUser(DEMO_ACCOUNTS.student, "student");

    const existingCourses = await courses.listForUser(teacher.id, false);
    let courseId = existingCourses.find((course) => course.title === "Physics 101 — Mechanics")?.id;
    if (!courseId) {
      courseId = await courses.create({
        title: "Physics 101 — Mechanics",
        subject: "Physics",
        description: "An introductory course on motion, forces, energy, and momentum.",
        gradeLevel: "Undergraduate",
        ownerId: teacher.id,
      });
      await courses.addMemberByEmail(courseId, student.email, "student");
      logger.info({ courseId }, "Seeded demo course");
    } else {
      await courses.addMemberByEmail(courseId, student.email, "student");
    }

    const existingDocs = await documents.listForUser({ limit: 50, offset: 0 }, { userId: admin.id, isAdmin: true, accessibleCourseIds: [] });
    const hasSample = existingDocs.items.some((doc) => doc.title === "Newton's Laws of Motion — Study Notes");
    if (!hasSample) {
      const storedFilename = "seed-newton-laws.md";
      await fs.mkdir(config.uploadDirAbs, { recursive: true });
      const buffer = Buffer.from(SAMPLE_NOTES, "utf8");
      await fs.writeFile(path.join(config.uploadDirAbs, storedFilename), buffer);
      const doc = await documents.create({
        title: "Newton's Laws of Motion — Study Notes",
        originalFilename: "newtons-laws-notes.md",
        storedFilename,
        mimeType: "text/markdown",
        extension: "md",
        fileSize: buffer.length,
        contentHash: sha256(buffer),
        scope: "global",
        courseId: null,
        ownerId: admin.id,
        uploadedBy: admin.id,
        classId: "",
        subject: "Physics",
        topic: "Classical Mechanics",
        sourceType: "lecture_notes",
      });
      await jobs.enqueue(doc.id, config.INGESTION_MAX_ATTEMPTS);
      logger.info({ documentId: doc.id }, "Seeded sample document (queued for ingestion)");
    }

    console.log(`
Seed complete. Demo accounts (change these before any shared deployment):
  Admin:   ${DEMO_ACCOUNTS.admin.email} / ${DEMO_ACCOUNTS.admin.password}
  Teacher: ${DEMO_ACCOUNTS.teacher.email} / ${DEMO_ACCOUNTS.teacher.password}
  Student: ${DEMO_ACCOUNTS.student.email} / ${DEMO_ACCOUNTS.student.password}
Course: Physics 101 — Mechanics (teacher owns it, student is enrolled)
`);
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error("Seed failed:", error instanceof Error ? error.message : error);
  process.exit(1);
});
