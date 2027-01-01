import { safeWorkspacePath } from "@/lib/paths";
import { getSession, listFiles, readFile, upsertFile } from "@/lib/store";
import { fail, json, requireViewer } from "@/lib/viewer";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const viewer = await requireViewer(request);
  if (viewer instanceof Response) return viewer;
  const url = new URL(request.url);
  const sessionId = url.searchParams.get("sessionId") || "";
  const path = url.searchParams.get("path");
  if (!sessionId || !(await getSession(viewer, sessionId))) return fail("Conversa não encontrada", 404);
  if (path) {
    const file = await readFile(viewer, sessionId, safeWorkspacePath(path));
    if (!file) return fail("Arquivo não encontrado", 404);
    return json(file);
  }
  return json(await listFiles(viewer, sessionId));
}

export async function POST(request: Request) {
  const viewer = await requireViewer(request);
  if (viewer instanceof Response) return viewer;
  const body = (await request.json()) as { sessionId?: string; path?: string; content?: string; mime?: string };
  if (!body.sessionId || !(await getSession(viewer, body.sessionId))) return fail("Conversa não encontrada", 404);
  const path = safeWorkspacePath(body.path || "nota.txt");
  const content = (body.content || "").slice(0, 400_000);
  await upsertFile(viewer, body.sessionId, path, body.mime || "text/plain", content);
  return json({ ok: true, path });
}
