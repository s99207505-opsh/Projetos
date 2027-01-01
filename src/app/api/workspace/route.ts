import { sql } from "@/lib/db";
import { id } from "@/lib/ids";
import { fail, json, requireViewer, scope } from "@/lib/viewer";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const viewer = await requireViewer(request);
  if (viewer instanceof Response) return viewer;
  const { owner, stage } = scope(viewer);
  const body = (await request.json()) as {
    kind?: string;
    name?: string;
    instructions?: string;
    content?: string;
    title?: string;
    prompt?: string;
    intervalMinutes?: number;
    memoryEnabled?: boolean;
    customInstructions?: string;
    id?: string;
  };

  if (body.kind === "project") {
    const projectId = id("prj");
    await sql(`insert into projects (id, owner_sub, stage, name, instructions) values ($1, $2, $3, $4, $5)`, [
      projectId, owner, stage, (body.name || "Projeto").slice(0, 80), (body.instructions || "").slice(0, 4000),
    ]);
    return json({ id: projectId });
  }
  if (body.kind === "memory") {
    const memoryId = id("mem");
    const content = (body.content || "").trim().slice(0, 500);
    if (!content) return fail("Memória vazia");
    await sql(`insert into memories (id, owner_sub, stage, content) values ($1, $2, $3, $4)`, [memoryId, owner, stage, content]);
    return json({ id: memoryId });
  }
  if (body.kind === "skill") {
    const skillId = id("skl");
    await sql(`insert into skills (id, owner_sub, stage, name, instructions) values ($1, $2, $3, $4, $5)`, [
      skillId, owner, stage, (body.name || "Habilidade").slice(0, 80), (body.instructions || "").slice(0, 4000),
    ]);
    return json({ id: skillId });
  }
  if (body.kind === "schedule") {
    const scheduleId = id("sch");
    const minutes = Math.min(Math.max(Number(body.intervalMinutes) || 60, 15), 10080);
    const next = new Date(Date.now() + minutes * 60_000).toISOString();
    await sql(
      `insert into schedules (id, owner_sub, stage, title, prompt, interval_minutes, next_run_at)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [scheduleId, owner, stage, (body.title || "Agenda").slice(0, 80), (body.prompt || "").slice(0, 4000), minutes, next],
    );
    return json({ id: scheduleId });
  }
  if (body.kind === "settings") {
    await sql(
      `insert into settings (owner_sub, stage, memory_enabled, custom_instructions) values ($1, $2, $3, $4)
       on conflict (owner_sub, stage) do update set memory_enabled = excluded.memory_enabled, custom_instructions = excluded.custom_instructions`,
      [owner, stage, body.memoryEnabled !== false, (body.customInstructions || "").slice(0, 4000)],
    );
    return json({ ok: true });
  }
  if (body.kind === "delete" && body.id) {
    const table = body.name;
    if (table === "projects") await sql(`delete from projects where id = $1 and owner_sub = $2 and stage = $3`, [body.id, owner, stage]);
    else if (table === "memories") await sql(`delete from memories where id = $1 and owner_sub = $2 and stage = $3`, [body.id, owner, stage]);
    else if (table === "skills") await sql(`delete from skills where id = $1 and owner_sub = $2 and stage = $3`, [body.id, owner, stage]);
    else if (table === "schedules") await sql(`delete from schedules where id = $1 and owner_sub = $2 and stage = $3`, [body.id, owner, stage]);
    else return fail("Tipo inválido");
    return json({ ok: true });
  }
  return fail("Ação inválida");
}
