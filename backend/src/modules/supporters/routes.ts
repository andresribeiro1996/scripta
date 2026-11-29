import type { FastifyInstance } from "fastify";
import type { SupporterStatus } from "@scripta/shared/supporters";
import { authGuard } from "../auth/index.js";
import type { SupportersService } from "./service.js";

export function buildSupportersRoutes(service: SupportersService, sides: { stripe: boolean; play: boolean }) {
  return async function supportersRoutes(app: FastifyInstance) {
    app.get("/supporters/me", { preHandler: authGuard }, async (request): Promise<SupporterStatus> => ({
      ...service.status(request.user.id),
      ...sides
    }));
  };
}
