import { createRemoteJWKSet, jwtVerify } from "jose";
import type { MiddlewareHandler } from "hono";
import type { Env } from "./env";

let jwks: ReturnType<typeof createRemoteJWKSet> | undefined;

/** Fails closed: every /api request needs a valid Cloudflare Access JWT unless AUTH_DISABLED=1 (local dev). */
export const requireAccess: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  const { ACCESS_TEAM_DOMAIN: team, ACCESS_AUD: aud, AUTH_DISABLED } = c.env;
  if (AUTH_DISABLED === "1") return next();
  if (!team || !aud) return c.json({ error: "Access is not configured" }, 500);
  const token = c.req.header("Cf-Access-Jwt-Assertion");
  if (!token) return c.json({ error: "Missing Access token" }, 401);
  jwks ??= createRemoteJWKSet(new URL(`${team}/cdn-cgi/access/certs`));
  try {
    await jwtVerify(token, jwks, { issuer: team, audience: aud });
  } catch {
    return c.json({ error: "Invalid Access token" }, 401);
  }
  return next();
};
