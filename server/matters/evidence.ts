// GET /api/evidence/:id: one evidence with what the viewer needs to show it.
import { Hono } from "hono";
import type { AppEnv } from "../context.ts";

export const evidence = new Hono<AppEnv>();
