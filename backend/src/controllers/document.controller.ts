import type { Request, Response } from "express";
import type { DocumentListQuery, UpdateDocumentInput, UploadDocumentInput } from "@ai-tutor/shared";
import type { AppContainer } from "../container.js";
import { badRequest } from "../utils/errors.js";
import { routeParam } from "../utils/http.js";

export class DocumentController {
  constructor(private readonly container: AppContainer) {}

  upload = async (req: Request, res: Response): Promise<void> => {
    const file = (req as Request & { file?: { buffer: Buffer; originalname: string; size: number } }).file;
    if (!file) throw badRequest("Attach a document file in the multipart field named \"file\".");
    const result = await this.container.documentService.upload(
      req.user!,
      { buffer: file.buffer, originalname: file.originalname, size: file.size },
      req.body as UploadDocumentInput,
    );
    res.status(202).json(result);
  };

  list = async (req: Request, res: Response): Promise<void> => {
    const result = await this.container.documentService.list(req.user!, req.query as unknown as DocumentListQuery);
    res.json(result);
  };

  get = async (req: Request, res: Response): Promise<void> => {
    const document = await this.container.documentService.get(req.user!, routeParam(req, "id"));
    res.json({ document });
  };

  remove = async (req: Request, res: Response): Promise<void> => {
    await this.container.documentService.delete(req.user!, routeParam(req, "id"));
    res.status(204).send();
  };

  reindex = async (req: Request, res: Response): Promise<void> => {
    const document = await this.container.documentService.reindex(req.user!, routeParam(req, "id"));
    res.status(202).json({ document, message: "Reindexing started." });
  };

  update = async (req: Request, res: Response): Promise<void> => {
    const document = await this.container.documentService.updateMetadata(
      req.user!,
      routeParam(req, "id"),
      req.body as UpdateDocumentInput,
    );
    res.json({ document });
  };
}
