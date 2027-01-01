import { sql } from "@/lib/db";
import { cloudStatus, configuredProviders } from "@/lib/providers";
import { ensureSettings, listArtifacts, listSessions } from "@/lib/store";
import { json, requireViewer, scope } from "@/lib/viewer";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const viewer = await requireViewer(request);
  if (viewer instanceof Response) return viewer;
  await ensureSettings(viewer);
  const { owner, stage } = scope(viewer);
  const [sessions, artifacts, projects, memories, skills, schedules, settings] = await Promise.all([
    listSessions(viewer),
    listArtifacts(viewer),
    sql(`select id, name, instructions, updated_at from projects where owner_sub = $1 and stage = $2 order by updated_at desc`, [owner, stage]),
    sql(`select id, content, project_id, created_at from memories where owner_sub = $1 and stage = $2 order by created_at desc limit 50`, [owner, stage]),
    sql(`select id, name, instructions, created_at from skills where owner_sub = $1 and stage = $2 order by created_at desc`, [owner, stage]),
    sql(`select id, title, prompt, interval_minutes, enabled, last_run_at, next_run_at from schedules where owner_sub = $1 and stage = $2 order by created_at desc`, [owner, stage]),
    sql(`select memory_enabled, custom_instructions from settings where owner_sub = $1 and stage = $2`, [owner, stage]),
  ]);
  return json({
    viewer: { name: viewer.name || "Você", kind: viewer.kind },
    providers: configuredProviders(),
    cloud: cloudStatus(),
    sessions,
    artifacts,
    projects,
    memories,
    skills,
    schedules,
    settings: settings[0] ?? { memory_enabled: true, custom_instructions: "" },
  });
}
