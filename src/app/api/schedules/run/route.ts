import { sql } from "@/lib/db";
import { runAgent } from "@/lib/agent";
import { createSession } from "@/lib/store";
import { fail, json, requireViewer, scope } from "@/lib/viewer";
import { id } from "@/lib/ids";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST(request: Request) {
  const viewer = await requireViewer(request);
  if (viewer instanceof Response) return viewer;
  const body = (await request.json().catch(() => ({}))) as { id?: string; due?: boolean };
  const { owner, stage } = scope(viewer);
  const rows = body.due
    ? await sql<{ id: string; prompt: string; interval_minutes: number }>(
      `select id, prompt, interval_minutes from schedules
       where owner_sub = $1 and stage = $2 and enabled = true and (next_run_at is null or next_run_at <= now())
       limit 3`,
      [owner, stage],
    )
    : await sql<{ id: string; prompt: string; interval_minutes: number }>(
      `select id, prompt, interval_minutes from schedules where id = $1 and owner_sub = $2 and stage = $3`,
      [body.id || "", owner, stage],
    );
  if (rows.length === 0) return fail("Nada para executar", 404);

  const results = [];
  for (const row of rows) {
    const sessionId = await createSession(viewer, { title: "Agenda", mode: "agent" });
    let answer = "";
    await runAgent({
      viewer,
      sessionId,
      runId: id("run"),
      text: row.prompt,
      mode: "agent",
      emit: (event, data) => {
        if (event === "token" && data && typeof data === "object" && "text" in data) answer += String((data as { text: string }).text);
      },
    });
    const next = new Date(Date.now() + row.interval_minutes * 60_000).toISOString();
    await sql(
      `update schedules set last_run_at = now(), next_run_at = $1 where id = $2 and owner_sub = $3`,
      [next, row.id, owner],
    );
    results.push({ id: row.id, sessionId, answer: answer.slice(0, 500) });
  }
  return json({ results });
}
