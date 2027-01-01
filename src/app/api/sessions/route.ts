import { createSession, listSessions } from "@/lib/store";
import { fail, json, requireViewer } from "@/lib/viewer";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const viewer = await requireViewer(request);
  if (viewer instanceof Response) return viewer;
  return json(await listSessions(viewer));
}

export async function POST(request: Request) {
  const viewer = await requireViewer(request);
  if (viewer instanceof Response) return viewer;
  const body = (await request.json().catch(() => ({}))) as { mode?: string; projectId?: string; temporary?: boolean };
  const id = await createSession(viewer, { mode: body.mode, projectId: body.projectId ?? null, temporary: body.temporary });
  return json({ id });
}

export async function DELETE(request: Request) {
  const viewer = await requireViewer(request);
  if (viewer instanceof Response) return viewer;
  return fail("Informe a conversa", 405);
}
