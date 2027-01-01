import { requireIdentity, type VerifiedIdentity } from "../../cursor/identity";

export type Viewer = VerifiedIdentity;

export async function requireViewer(request: Request): Promise<Viewer | Response> {
  return requireIdentity(request);
}

export function scope(viewer: Viewer): { owner: string; stage: string } {
  return { owner: viewer.sub, stage: viewer.stage };
}

export function json(data: unknown, status = 200): Response {
  return Response.json(data, {
    status,
    headers: { "cache-control": "private, no-store" },
  });
}

export function fail(message: string, status = 400): Response {
  return json({ error: message }, status);
}
