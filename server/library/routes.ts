// The library API: folders, documents, versions, notes, grants and the viewer's data.
import { Hono } from "hono";
import type { AppEnv } from "../context.ts";

export const library = new Hono<AppEnv>();
