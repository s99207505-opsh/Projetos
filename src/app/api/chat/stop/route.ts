import { stopRun } from "@/lib/agent";
import { json, requireViewer } from "@/lib/viewer";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const viewer = await requireViewer(request);
  if (viewer instanceof Response) return viewer;
  const body = (await request.json().catch(() => ({}))) as { runId?: string };
  if (body.runId) stopRun(body.runId);
  return json({ ok: true });
}
