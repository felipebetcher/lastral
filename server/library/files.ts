// GET /api/files/:name: the bytes of files/<name>, when it belongs to a document the person reads.
import { Hono } from "hono";
import type { AppEnv } from "../context.ts";

export const files = new Hono<AppEnv>();
