import { sql } from "@/lib/db";
import { runCode } from "@/lib/sandbox";
import { getSession, listFileContents, listFiles, upsertFile } from "@/lib/store";
import { safeWorkspacePath } from "@/lib/paths";
import { fail, json, requireViewer, scope } from "@/lib/viewer";
import { id } from "@/lib/ids";
import { cloudStatus } from "@/lib/providers";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const viewer = await requireViewer(request);
  if (viewer instanceof Response) return viewer;
  const sessionId = new URL(request.url).searchParams.get("sessionId") || "";
  if (!sessionId || !(await getSession(viewer, sessionId))) return fail("Conversa não encontrada", 404);
  const { owner, stage } = scope(viewer);
  const runs = await sql(
    `select id, kind, command, output, created_at from computer_runs
     where owner_sub = $1 and stage = $2 and session_id = $3 order by created_at desc limit 12`,
    [owner, stage, sessionId],
  );
  return json({ cloud: cloudStatus(), files: await listFiles(viewer, sessionId), runs });
}

export async function POST(request: Request) {
  const viewer = await requireViewer(request);
  if (viewer instanceof Response) return viewer;
  const body = (await request.json()) as { sessionId?: string; language?: "python" | "node" | "shell"; code?: string };
  if (!body.sessionId || !(await getSession(viewer, body.sessionId))) return fail("Conversa não encontrada", 404);
  const language = body.language === "node" || body.language === "shell" ? body.language : "python";
  const files = await listFileContents(viewer, body.sessionId);
  const result = await runCode(files, language, body.code || "print('lumen')");
  for (const file of result.files) {
    await upsertFile(viewer, body.sessionId, safeWorkspacePath(file.path), file.mime, file.content);
  }
  const { owner, stage } = scope(viewer);
  await sql(
    `insert into computer_runs (id, owner_sub, stage, session_id, kind, command, output) values ($1, $2, $3, $4, $5, $6, $7)`,
    [id("run"), owner, stage, body.sessionId, result.runtime, (body.code || "").slice(0, 2000), result.output.slice(0, 20000)],
  );
  return json(result);
}
