import type { UserRecord } from "../repositories/types.js";

declare global {
  namespace Express {
    interface Request {
      user?: UserRecord;
    }
  }
}

export {};
