import { Router, type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import { z } from "zod";
import {
  addCourseMemberSchema,
  chatRequestSchema,
  createCourseSchema,
  documentListQuerySchema,
  loginSchema,
  registerSchema,
  updateConversationSchema,
  updateDocumentSchema,
  uploadDocumentSchema,
} from "@ai-tutor/shared";
import type { AppContainer } from "../container.js";
import { createRequireAuth } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { createRateLimiter } from "../middleware/rate-limit.js";
import { AuthController } from "../controllers/auth.controller.js";
import { ChatController } from "../controllers/chat.controller.js";
import { ConversationController } from "../controllers/conversation.controller.js";
import { CourseController } from "../controllers/course.controller.js";
import { DocumentController } from "../controllers/document.controller.js";
import { HealthController } from "../controllers/health.controller.js";

const idParamsSchema = z.object({ id: z.string().uuid("Invalid id") });
const memberParamsSchema = z.object({
  id: z.string().uuid("Invalid id"),
  userId: z.string().uuid("Invalid user id"),
});

/** Removes empty multipart fields so optional schema fields behave as omitted. */
function normalizeFormBody(req: Request, _res: Response, next: NextFunction): void {
  if (req.body && typeof req.body === "object") {
    for (const [key, value] of Object.entries(req.body as Record<string, unknown>)) {
      if (typeof value === "string" && value.trim() === "") delete (req.body as Record<string, unknown>)[key];
    }
  }
  next();
}

export function createApiRouter(container: AppContainer): Router {
  const router = Router();
  const { config } = container;
  const requireAuth = createRequireAuth(container.authService);

  const globalLimiter = createRateLimiter(config, { limit: config.RATE_LIMIT_MAX });
  const authLimiter = createRateLimiter(config, { limit: config.AUTH_RATE_LIMIT_MAX });
  const chatLimiter = createRateLimiter(config, { limit: config.CHAT_RATE_LIMIT_MAX, keyByUser: true });
  const uploadLimiter = createRateLimiter(config, { limit: config.UPLOAD_RATE_LIMIT_MAX, keyByUser: true });

  const auth = new AuthController(container);
  const chat = new ChatController(container);
  const conversations = new ConversationController(container);
  const courses = new CourseController(container);
  const documents = new DocumentController(container);
  const health = new HealthController(container);

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: config.MAX_UPLOAD_SIZE_MB * 1024 * 1024,
      files: 1,
      fields: 16,
      fieldSize: 4096,
    },
  });

  router.use(globalLimiter);

  // ------------------------------- Public routes -------------------------------
  router.get("/health", health.health);
  router.get("/auth/config", auth.config);
  router.post("/auth/register", authLimiter, validate(registerSchema), auth.register);
  router.post("/auth/login", authLimiter, validate(loginSchema), auth.login);
  router.post("/auth/logout", auth.logout);

  // --------------------------- Authenticated routes ----------------------------
  router.use(requireAuth);

  router.get("/auth/me", auth.me);
  router.get("/knowledge-base/health", health.knowledgeBaseHealth);

  router.post("/chat", chatLimiter, validate(chatRequestSchema), chat.chat);
  router.post("/chat/stream", chatLimiter, validate(chatRequestSchema), chat.stream);

  router.get("/conversations", conversations.list);
  router.get("/conversations/:id", validate(idParamsSchema, "params"), conversations.get);
  router.patch(
    "/conversations/:id",
    validate(idParamsSchema, "params"),
    validate(updateConversationSchema),
    conversations.rename,
  );
  router.delete("/conversations/:id", validate(idParamsSchema, "params"), conversations.remove);

  router.get("/documents", validate(documentListQuerySchema, "query"), documents.list);
  router.post(
    "/documents/upload",
    uploadLimiter,
    upload.single("file"),
    normalizeFormBody,
    validate(uploadDocumentSchema),
    documents.upload,
  );
  router.get("/documents/:id", validate(idParamsSchema, "params"), documents.get);
  router.patch(
    "/documents/:id",
    validate(idParamsSchema, "params"),
    validate(updateDocumentSchema),
    documents.update,
  );
  router.delete("/documents/:id", validate(idParamsSchema, "params"), documents.remove);
  router.post("/documents/:id/reindex", validate(idParamsSchema, "params"), documents.reindex);

  router.get("/courses", courses.list);
  router.post("/courses", validate(createCourseSchema), courses.create);
  router.get("/courses/:id", validate(idParamsSchema, "params"), courses.get);
  router.get("/courses/:id/members", validate(idParamsSchema, "params"), courses.listMembers);
  router.post(
    "/courses/:id/members",
    validate(idParamsSchema, "params"),
    validate(addCourseMemberSchema),
    courses.addMember,
  );
  router.delete("/courses/:id/members/:userId", validate(memberParamsSchema, "params"), courses.removeMember);

  return router;
}
