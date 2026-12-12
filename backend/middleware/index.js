import cors from "cors";
import express from "express";
import { env } from "../config/env.js";

export function applyMiddleware(app) {
  app.use(
    cors({
      // Configured via CORS_ORIGIN (with sensible defaults for local dev and
      // deployed frontends). CORS constrains browsers rather than acting as an
      // authentication control; auth is enforced by requireAuth.
      origin: env.corsOrigins,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      credentials: true,
    })
  );

  app.use(express.json());
}
