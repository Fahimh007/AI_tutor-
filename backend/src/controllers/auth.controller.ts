import type { CookieOptions, Request, Response } from "express";
import type { LoginInput, RegisterInput } from "@ai-tutor/shared";
import type { AppContainer } from "../container.js";
import { SESSION_COOKIE } from "../middleware/auth.js";
import { toPublicUser } from "../services/auth/auth.service.js";

export class AuthController {
  constructor(private readonly container: AppContainer) {}

  private cookieOptions(): CookieOptions {
    const { config } = this.container;
    return {
      httpOnly: true,
      sameSite: "lax",
      secure: config.cookieSecure,
      maxAge: config.COOKIE_MAX_AGE_MS,
      path: "/",
    };
  }

  private setSession(res: Response, user: { id: string; role: "student" | "teacher" | "admin" }): void {
    const token = this.container.authService.issueToken(user);
    res.cookie(SESSION_COOKIE, token, this.cookieOptions());
  }

  register = async (req: Request, res: Response): Promise<void> => {
    const user = await this.container.authService.register(req.body as RegisterInput);
    this.setSession(res, user);
    res.status(201).json({ user: toPublicUser(user) });
  };

  login = async (req: Request, res: Response): Promise<void> => {
    const user = await this.container.authService.login(req.body as LoginInput);
    this.setSession(res, user);
    res.json({ user: toPublicUser(user) });
  };

  logout = async (_req: Request, res: Response): Promise<void> => {
    const { maxAge: _maxAge, ...options } = this.cookieOptions();
    res.clearCookie(SESSION_COOKIE, options);
    res.status(204).send();
  };

  me = async (req: Request, res: Response): Promise<void> => {
    res.json({ user: toPublicUser(req.user!) });
  };

  config = async (_req: Request, res: Response): Promise<void> => {
    res.json(this.container.authService.getPublicConfig());
  };
}
