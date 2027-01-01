import { sql } from "@/lib/db";
import { getSession, listFiles, listMessages } from "@/lib/store";
import { fail, json, requireViewer, scope } from "@/lib/viewer";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const viewer = await requireViewer(request);
  if (viewer instanceof Response) return viewer;
  const { id } = await context.params;
  const session = await getSession(viewer, id);
  if (!session) return fail("Conversa não encontrada", 404);
  const [messages, files] = await Promise.all([listMessages(viewer, id), listFiles(viewer, id)]);
  return json({ session, messages, files });
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const viewer = await requireViewer(request);
  if (viewer instanceof Response) return viewer;
  const { id } = await context.params;
  const { owner, stage } = scope(viewer);
  await sql(`delete from messages where session_id = $1 and owner_sub = $2 and stage = $3`, [id, owner, stage]);
  await sql(`delete from files where session_id = $1 and owner_sub = $2 and stage = $3`, [id, owner, stage]);
  await sql(`delete from sessions where id = $1 and owner_sub = $2 and stage = $3`, [id, owner, stage]);
  return json({ ok: true });
}
