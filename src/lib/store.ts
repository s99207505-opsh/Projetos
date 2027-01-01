import { sql } from "./db";
import { id } from "./ids";
import type { Viewer } from "./viewer";
import { scope } from "./viewer";

export type SessionRow = {
  id: string;
  project_id: string | null;
  title: string;
  mode: string;
  temporary: boolean;
  updated_at: string;
};

export type MessageRow = {
  id: string;
  role: string;
  content: string;
  meta: string;
  created_at: string;
};

export async function ensureSettings(viewer: Viewer) {
  const { owner, stage } = scope(viewer);
  await sql(
    `insert into settings (owner_sub, stage) values ($1, $2) on conflict (owner_sub, stage) do nothing`,
    [owner, stage],
  );
  const existing = await sql<{ id: string }>(`select id from skills where owner_sub = $1 and stage = $2 limit 1`, [owner, stage]);
  if (existing.length === 0) {
    const defaults = [
      ["Pesquisa citada", "Busque fontes atuais, leia as páginas principais e cite cada afirmação com o link."],
      ["Documento executivo", "Entregue um documento com contexto, decisão, riscos e próximos passos."],
      ["Revisão de código", "Leia o código, aponte falhas concretas e proponha a correção mínima."],
    ];
    for (const [name, instructions] of defaults) {
      await sql(`insert into skills (id, owner_sub, stage, name, instructions) values ($1, $2, $3, $4, $5)`, [
        id("skl"), owner, stage, name, instructions,
      ]);
    }
  }
}

export async function listSessions(viewer: Viewer) {
  const { owner, stage } = scope(viewer);
  return sql<SessionRow>(
    `select id, project_id, title, mode, temporary, updated_at from sessions
     where owner_sub = $1 and stage = $2 and temporary = false
     order by updated_at desc limit 80`,
    [owner, stage],
  );
}

export async function createSession(viewer: Viewer, input: { title?: string; mode?: string; projectId?: string | null; temporary?: boolean }) {
  const { owner, stage } = scope(viewer);
  const sessionId = id("ses");
  await sql(
    `insert into sessions (id, owner_sub, stage, project_id, title, mode, temporary)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [sessionId, owner, stage, input.projectId ?? null, input.title?.slice(0, 120) || "Nova conversa", input.mode || "auto", Boolean(input.temporary)],
  );
  return sessionId;
}

export async function getSession(viewer: Viewer, sessionId: string) {
  const { owner, stage } = scope(viewer);
  const rows = await sql<SessionRow>(
    `select id, project_id, title, mode, temporary, updated_at from sessions where id = $1 and owner_sub = $2 and stage = $3`,
    [sessionId, owner, stage],
  );
  return rows[0] ?? null;
}

export async function listMessages(viewer: Viewer, sessionId: string) {
  const { owner, stage } = scope(viewer);
  return sql<MessageRow>(
    `select id, role, content, meta, created_at from messages
     where session_id = $1 and owner_sub = $2 and stage = $3 order by created_at asc`,
    [sessionId, owner, stage],
  );
}

export async function addMessage(viewer: Viewer, sessionId: string, role: string, content: string, meta: unknown = {}) {
  const { owner, stage } = scope(viewer);
  const messageId = id("msg");
  await sql(
    `insert into messages (id, session_id, owner_sub, stage, role, content, meta) values ($1, $2, $3, $4, $5, $6, $7)`,
    [messageId, sessionId, owner, stage, role, content, JSON.stringify(meta)],
  );
  await sql(`update sessions set updated_at = now() where id = $1 and owner_sub = $2 and stage = $3`, [sessionId, owner, stage]);
  return messageId;
}

export async function saveArtifact(viewer: Viewer, sessionId: string | null, kind: string, title: string, mime: string, content: string) {
  const { owner, stage } = scope(viewer);
  const artifactId = id("art");
  await sql(
    `insert into artifacts (id, owner_sub, stage, session_id, kind, title, mime, content) values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [artifactId, owner, stage, sessionId, kind, title.slice(0, 160), mime, content],
  );
  return artifactId;
}

export async function listArtifacts(viewer: Viewer) {
  const { owner, stage } = scope(viewer);
  return sql<{ id: string; kind: string; title: string; mime: string; created_at: string; session_id: string | null }>(
    `select id, kind, title, mime, created_at, session_id from artifacts where owner_sub = $1 and stage = $2 order by created_at desc limit 80`,
    [owner, stage],
  );
}

export async function getArtifact(viewer: Viewer, artifactId: string) {
  const { owner, stage } = scope(viewer);
  const rows = await sql<{ id: string; kind: string; title: string; mime: string; content: string }>(
    `select id, kind, title, mime, content from artifacts where id = $1 and owner_sub = $2 and stage = $3`,
    [artifactId, owner, stage],
  );
  return rows[0] ?? null;
}

export async function upsertFile(viewer: Viewer, sessionId: string, path: string, mime: string, content: string) {
  const { owner, stage } = scope(viewer);
  const existing = await sql<{ id: string }>(
    `select id from files where owner_sub = $1 and stage = $2 and session_id = $3 and path = $4`,
    [owner, stage, sessionId, path],
  );
  if (existing[0]) {
    await sql(`update files set mime = $1, content = $2, updated_at = now() where id = $3 and owner_sub = $4`, [
      mime, content, existing[0].id, owner,
    ]);
    return existing[0].id;
  }
  const fileId = id("fil");
  await sql(
    `insert into files (id, owner_sub, stage, session_id, path, mime, content) values ($1, $2, $3, $4, $5, $6, $7)`,
    [fileId, owner, stage, sessionId, path, mime, content],
  );
  return fileId;
}

export async function listFiles(viewer: Viewer, sessionId: string) {
  const { owner, stage } = scope(viewer);
  return sql<{ id: string; path: string; mime: string; updated_at: string }>(
    `select id, path, mime, updated_at from files where owner_sub = $1 and stage = $2 and session_id = $3 order by path`,
    [owner, stage, sessionId],
  );
}

export async function readFile(viewer: Viewer, sessionId: string, path: string) {
  const { owner, stage } = scope(viewer);
  const rows = await sql<{ path: string; mime: string; content: string }>(
    `select path, mime, content from files where owner_sub = $1 and stage = $2 and session_id = $3 and path = $4`,
    [owner, stage, sessionId, path],
  );
  return rows[0] ?? null;
}

export async function listFileContents(viewer: Viewer, sessionId: string) {
  const { owner, stage } = scope(viewer);
  return sql<{ path: string; mime: string; content: string }>(
    `select path, mime, content from files where owner_sub = $1 and stage = $2 and session_id = $3`,
    [owner, stage, sessionId],
  );
}
