import type { Request, Response } from "express";
import type { UpdateConversationInput } from "@ai-tutor/shared";
import type { AppContainer } from "../container.js";
import { routeParam } from "../utils/http.js";

export class ConversationController {
  constructor(private readonly container: AppContainer) {}

  list = async (req: Request, res: Response): Promise<void> => {
    const items = await this.container.conversationService.list(req.user!);
    res.json({ items });
  };

  get = async (req: Request, res: Response): Promise<void> => {
    const conversation = await this.container.conversationService.getDetail(req.user!, routeParam(req, "id"));
    res.json(conversation);
  };

  rename = async (req: Request, res: Response): Promise<void> => {
    const { title } = req.body as UpdateConversationInput;
    const conversation = await this.container.conversationService.rename(req.user!, routeParam(req, "id"), title);
    res.json(conversation);
  };

  remove = async (req: Request, res: Response): Promise<void> => {
    await this.container.conversationService.delete(req.user!, routeParam(req, "id"));
    res.status(204).send();
  };
}
