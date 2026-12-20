import type { Request, Response } from "express";
import type { AddCourseMemberInput, CreateCourseInput } from "@ai-tutor/shared";
import type { AppContainer } from "../container.js";
import { routeParam } from "../utils/http.js";

export class CourseController {
  constructor(private readonly container: AppContainer) {}

  list = async (req: Request, res: Response): Promise<void> => {
    const items = await this.container.courseService.listCourses(req.user!);
    res.json({ items });
  };

  get = async (req: Request, res: Response): Promise<void> => {
    const course = await this.container.courseService.getCourse(req.user!, routeParam(req, "id"));
    res.json({ course });
  };

  create = async (req: Request, res: Response): Promise<void> => {
    const course = await this.container.courseService.createCourse(req.user!, req.body as CreateCourseInput);
    res.status(201).json({ course });
  };

  listMembers = async (req: Request, res: Response): Promise<void> => {
    const items = await this.container.courseService.listMembers(req.user!, routeParam(req, "id"));
    res.json({ items });
  };

  addMember = async (req: Request, res: Response): Promise<void> => {
    const { email } = req.body as AddCourseMemberInput;
    const member = await this.container.courseService.addMember(req.user!, routeParam(req, "id"), email);
    res.status(201).json({ member });
  };

  removeMember = async (req: Request, res: Response): Promise<void> => {
    await this.container.courseService.removeMember(req.user!, routeParam(req, "id"), routeParam(req, "userId"));
    res.status(204).send();
  };
}
