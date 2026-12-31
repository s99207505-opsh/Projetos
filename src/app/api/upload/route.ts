import { getSession, upsertFile } from "@/lib/store";
import { fail, json, requireViewer } from "@/lib/viewer";
import { safeWorkspacePath } from "@/lib/paths";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const viewer = await requireViewer(request);
  if (viewer instanceof Response) return viewer;
  const form = await request.formData();
  const sessionId = String(form.get("sessionId") || "");
  const file = form.get("file");
  if (!sessionId || !(await getSession(viewer, sessionId))) return fail("Conversa não encontrada", 404);
  if (!(file instanceof File)) return fail("Arquivo ausente");
  if (file.size > 6_000_000) return fail("Arquivo maior que 6 MB");
  const buf = Buffer.from(await file.arrayBuffer());
  const name = safeWorkspacePath(file.name.replace(/[^\w.\-]+/g, "-") || "arquivo");
  const mime = file.type || "application/octet-stream";
  const content = mime.startsWith("text/") || mime.includes("json") || mime.includes("markdown")
    ? buf.toString("utf8")
    : buf.toString("base64");
  await upsertFile(viewer, sessionId, name, mime.startsWith("text/") ? mime : mime || "application/octet-stream", content);
  return json({
    path: name,
    mime,
    text: mime.startsWith("text/") ? content.slice(0, 12000) : "",
    image: mime.startsWith("image/") ? { mime, data: content } : null,
  });
}
