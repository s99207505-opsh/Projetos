import { browse } from "./browser";
import { generateImage } from "./images";
import type { ToolSpec } from "./llm";
import { buildPptx, slidesHtml } from "./office";
import { safeWorkspacePath } from "./paths";
import { runCode } from "./sandbox";
import { readPage, searchWeb } from "./search";
import { sql } from "./db";
import { id } from "./ids";
import {
  listFileContents,
  listFiles,
  readFile,
  saveArtifact,
  upsertFile,
} from "./store";
import { scope, type Viewer } from "./viewer";

export const TOOLS: ToolSpec[] = [
  {
    name: "web_search",
    description: "Pesquisa a web e devolve títulos, links e trechos.",
    parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
  },
  {
    name: "read_page",
    description: "Lê o texto de uma página pública.",
    parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
  },
  {
    name: "browse_page",
    description: "Abre uma página no navegador em nuvem e devolve texto e captura.",
    parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
  },
  {
    name: "list_files",
    description: "Lista os arquivos do espaço de trabalho da conversa.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "read_file",
    description: "Lê um arquivo do espaço de trabalho.",
    parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
  },
  {
    name: "write_file",
    description: "Grava um arquivo de texto no espaço de trabalho.",
    parameters: {
      type: "object",
      properties: { path: { type: "string" }, content: { type: "string" } },
      required: ["path", "content"],
    },
  },
  {
    name: "run_code",
    description: "Executa Python, Node ou um comando de shell no computador da sessão.",
    parameters: {
      type: "object",
      properties: {
        language: { type: "string", enum: ["python", "node", "shell"] },
        code: { type: "string" },
      },
      required: ["language", "code"],
    },
  },
  {
    name: "create_document",
    description: "Cria um documento em Markdown e HTML.",
    parameters: {
      type: "object",
      properties: { title: { type: "string" }, markdown: { type: "string" } },
      required: ["title", "markdown"],
    },
  },
  {
    name: "create_slides",
    description: "Cria uma apresentação com slides e um arquivo PPTX.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string" },
        slides: {
          type: "array",
          items: { type: "object", properties: { title: { type: "string" }, body: { type: "string" } }, required: ["title", "body"] },
        },
      },
      required: ["title", "slides"],
    },
  },
  {
    name: "create_site",
    description: "Cria uma página HTML completa.",
    parameters: {
      type: "object",
      properties: { title: { type: "string" }, html: { type: "string" } },
      required: ["title", "html"],
    },
  },
  {
    name: "generate_image",
    description: "Gera uma imagem fotográfica a partir de uma descrição. Falha de forma explícita se o provedor não devolver uma imagem válida.",
    parameters: { type: "object", properties: { prompt: { type: "string" } }, required: ["prompt"] },
  },
  {
    name: "create_visual",
    description: "Cria uma ilustração SVG real e a salva como artefato.",
    parameters: {
      type: "object",
      properties: { title: { type: "string" }, svg: { type: "string" } },
      required: ["title", "svg"],
    },
  },
  {
    name: "save_memory",
    description: "Guarda um fato duradouro sobre a pessoa ou o projeto.",
    parameters: { type: "object", properties: { content: { type: "string" } }, required: ["content"] },
  },
  {
    name: "update_plan",
    description: "Atualiza o plano visível da tarefa.",
    parameters: {
      type: "object",
      properties: { steps: { type: "array", items: { type: "string" } } },
      required: ["steps"],
    },
  },
];

export type ToolContext = {
  viewer: Viewer;
  sessionId: string;
  projectId: string | null;
  emit: (event: string, data: unknown) => void;
};

function parseArgs(raw: string): Record<string, unknown> {
  try {
    const value = JSON.parse(raw || "{}") as unknown;
    return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export async function executeTool(name: string, rawArgs: string, ctx: ToolContext): Promise<string> {
  const args = parseArgs(rawArgs);
  const { owner, stage } = scope(ctx.viewer);

  if (name === "web_search") {
    const hits = await searchWeb(String(args.query ?? ""));
    return JSON.stringify(hits);
  }
  if (name === "read_page") {
    return JSON.stringify(await readPage(String(args.url ?? "")));
  }
  if (name === "browse_page") {
    const page = await browse(String(args.url ?? ""));
    if (page.screenshot) {
      const artifactId = await saveArtifact(ctx.viewer, ctx.sessionId, "image", `Captura de ${page.title}`, "image/jpeg", page.screenshot);
      ctx.emit("artifact", { id: artifactId, kind: "image", title: `Captura de ${page.title}`, mime: "image/jpeg" });
    }
    return JSON.stringify({ url: page.url, title: page.title, engine: page.engine, text: page.text.slice(0, 8000) });
  }
  if (name === "list_files") {
    return JSON.stringify(await listFiles(ctx.viewer, ctx.sessionId));
  }
  if (name === "read_file") {
    const path = safeWorkspacePath(String(args.path ?? ""));
    const file = await readFile(ctx.viewer, ctx.sessionId, path);
    if (!file) return "Arquivo não encontrado";
    return file.mime.startsWith("image/") ? `Imagem ${file.path}` : file.content.slice(0, 20000);
  }
  if (name === "write_file") {
    const path = safeWorkspacePath(String(args.path ?? ""));
    const content = String(args.content ?? "").slice(0, 200_000);
    await upsertFile(ctx.viewer, ctx.sessionId, path, "text/plain", content);
    return `Arquivo gravado: ${path}`;
  }
  if (name === "run_code") {
    const language = String(args.language ?? "python");
    if (language !== "python" && language !== "node" && language !== "shell") throw new Error("Linguagem inválida");
    const files = await listFileContents(ctx.viewer, ctx.sessionId);
    const result = await runCode(files, language, String(args.code ?? ""));
    for (const file of result.files) {
      await upsertFile(ctx.viewer, ctx.sessionId, safeWorkspacePath(file.path), file.mime, file.content);
    }
    await sql(
      `insert into computer_runs (id, owner_sub, stage, session_id, kind, command, output) values ($1, $2, $3, $4, $5, $6, $7)`,
      [id("run"), owner, stage, ctx.sessionId, result.runtime, String(args.code ?? "").slice(0, 2000), result.output.slice(0, 20000)],
    );
    ctx.emit("computer", { runtime: result.runtime, output: result.output.slice(0, 4000) });
    return result.output;
  }
  if (name === "create_document") {
    const title = String(args.title ?? "Documento").slice(0, 160);
    const markdown = String(args.markdown ?? "").slice(0, 100_000);
    const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${title.replace(/</g, "")}</title>
      <style>body{font-family:Georgia,serif;max-width:720px;margin:48px auto;padding:0 24px;line-height:1.6;color:#1c1915;background:#f7f3ea} pre{white-space:pre-wrap}</style>
      </head><body><pre>${markdown.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</pre></body></html>`;
    const artifactId = await saveArtifact(ctx.viewer, ctx.sessionId, "document", title, "text/html", html);
    await upsertFile(ctx.viewer, ctx.sessionId, safeWorkspacePath(`${title.replace(/[^\w\-]+/g, "-").slice(0, 40) || "documento"}.md`), "text/markdown", markdown);
    ctx.emit("artifact", { id: artifactId, kind: "document", title, mime: "text/html" });
    return `Documento criado: ${artifactId}`;
  }
  if (name === "create_slides") {
    const title = String(args.title ?? "Apresentação").slice(0, 160);
    const slides = Array.isArray(args.slides) ? args.slides as Array<{ title?: string; body?: string }> : [];
    const normalized = slides.slice(0, 20).map((slide) => ({ title: String(slide.title ?? ""), body: String(slide.body ?? "") }));
    if (normalized.length === 0) throw new Error("A apresentação precisa de slides");
    const html = slidesHtml(title, normalized);
    const artifactId = await saveArtifact(ctx.viewer, ctx.sessionId, "slides", title, "text/html", html);
    const pptx = buildPptx(title, normalized).toString("base64");
    await saveArtifact(ctx.viewer, ctx.sessionId, "pptx", `${title}.pptx`, "application/vnd.openxmlformats-officedocument.presentationml.presentation", pptx);
    ctx.emit("artifact", { id: artifactId, kind: "slides", title, mime: "text/html" });
    return `Apresentação criada: ${artifactId}`;
  }
  if (name === "create_site") {
    const title = String(args.title ?? "Site").slice(0, 160);
    let html = String(args.html ?? "").slice(0, 200_000);
    if (!/<html/i.test(html)) html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${title.replace(/</g, "")}</title></head><body>${html}</body></html>`;
    const artifactId = await saveArtifact(ctx.viewer, ctx.sessionId, "site", title, "text/html", html);
    await upsertFile(ctx.viewer, ctx.sessionId, "index.html", "text/html", html);
    ctx.emit("artifact", { id: artifactId, kind: "site", title, mime: "text/html" });
    return `Site criado: ${artifactId}`;
  }
  if (name === "create_visual") {
    const title = String(args.title ?? "Ilustração").slice(0, 120);
    let svg = String(args.svg ?? "").slice(0, 100_000);
    if (!svg.includes("<svg")) throw new Error("A ilustração precisa ser um SVG");
    svg = svg.replace(/<script[\s\S]*?<\/script>/gi, "");
    const artifactId = await saveArtifact(ctx.viewer, ctx.sessionId, "image", title, "image/svg+xml", svg);
    ctx.emit("artifact", { id: artifactId, kind: "svg", title, mime: "image/svg+xml" });
    return `Ilustração criada: ${artifactId}`;
  }
  if (name === "generate_image") {
    const image = await generateImage(String(args.prompt ?? ""));
    const artifactId = await saveArtifact(ctx.viewer, ctx.sessionId, "image", String(args.prompt ?? "Imagem").slice(0, 80), image.mime, image.base64);
    ctx.emit("artifact", { id: artifactId, kind: "image", title: String(args.prompt ?? "Imagem").slice(0, 80), mime: image.mime });
    return `Imagem criada com ${image.provider}: ${artifactId}`;
  }
  if (name === "save_memory") {
    const content = String(args.content ?? "").trim().slice(0, 500);
    if (!content) throw new Error("Memória vazia");
    await sql(
      `insert into memories (id, owner_sub, stage, project_id, content) values ($1, $2, $3, $4, $5)`,
      [id("mem"), owner, stage, ctx.projectId, content],
    );
    return "Memória guardada";
  }
  if (name === "update_plan") {
    const steps = Array.isArray(args.steps) ? args.steps.map((step) => String(step)).slice(0, 12) : [];
    ctx.emit("plan", { steps });
    return "Plano atualizado";
  }
  throw new Error(`Ferramenta desconhecida: ${name}`);
}
