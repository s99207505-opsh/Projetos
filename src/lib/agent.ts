import { sql } from "./db";
import { completeText, streamRoute, type LlmMessage } from "./llm";
import { anyModelReady, routesFor, type ModeId } from "./providers";
import { addMessage, getSession, listMessages } from "./store";
import { executeTool, TOOLS } from "./tools";
import { scope, type Viewer } from "./viewer";

const runs = globalThis as unknown as { lumenRuns?: Map<string, AbortController> };
runs.lumenRuns ??= new Map();

export function stopRun(runId: string) {
  runs.lumenRuns?.get(runId)?.abort();
}

function looksLikeScratch(text: string): boolean {
  const head = text.trim().slice(0, 320);
  return /\b(the user|i need to|i should|now i have|we need to|thinking process|i'll write|let me)\b/i.test(head)
    || /narrar o raciocínio|without narrat/i.test(head);
}

function extractFinalAnswer(text: string): string {
  const quoted = [...text.matchAll(/"([^"]{40,})"/g)].map((match) => match[1]);
  const last = quoted.at(-1);
  if (last && /[áàâãéêíóôõúç]/i.test(last)) return last;
  return text;
}

function fallbackAnswer(toolText: string): string {
  const links = [...toolText.matchAll(/https?:\/\/[^\s"'\\]+/g)].map((match) => match[0]).slice(0, 5);
  if (links.length === 0) return "Concluí a tarefa com as ferramentas disponíveis.";
  return `Encontrei estas fontes:\n${links.map((link) => `- ${link}`).join("\n")}`;
}

function modeOf(value: string): ModeId {
  if (value === "fast" || value === "expert" || value === "agent" || value === "research") return value;
  return "auto";
}

async function contextBlock(viewer: Viewer, sessionId: string, projectId: string | null) {
  const { owner, stage } = scope(viewer);
  const settings = await sql<{ memory_enabled: boolean; custom_instructions: string }>(
    `select memory_enabled, custom_instructions from settings where owner_sub = $1 and stage = $2`,
    [owner, stage],
  );
  const memories = settings[0]?.memory_enabled === false
    ? []
    : await sql<{ content: string }>(
      `select content from memories where owner_sub = $1 and stage = $2 and (project_id is null or project_id = $3) order by created_at desc limit 20`,
      [owner, stage, projectId],
    );
  const project = projectId
    ? await sql<{ name: string; instructions: string }>(
      `select name, instructions from projects where id = $1 and owner_sub = $2 and stage = $3`,
      [projectId, owner, stage],
    )
    : [];
  const skills = await sql<{ name: string; instructions: string }>(
    `select name, instructions from skills where owner_sub = $1 and stage = $2 order by created_at desc limit 8`,
    [owner, stage],
  );
  return { settings: settings[0], memories, project: project[0], skills, sessionId };
}

function systemPrompt(mode: ModeId, ctx: Awaited<ReturnType<typeof contextBlock>>): string {
  const lines = [
    "Você é a Lumen, uma plataforma de trabalho com inteligência artificial.",
    "Responda em português, com clareza, e use ferramentas quando a tarefa pedir fatos atuais, arquivos, código, páginas, imagens ou documentos.",
    "Não narre o próprio raciocínio. Entregue só a resposta final.",
    "Se a geração de imagem falhar, diga isso e ofereça uma ilustração em SVG com create_site ou write_file.",
    "Não invente resultados de ferramentas. Se uma ferramenta falhar, diga o que falhou e siga com o que for verdadeiro.",
    "Quando criar um documento, apresentação, site ou imagem, use a ferramenta correspondente.",
    "Cite as fontes com links quando usar pesquisa.",
    `Modo atual: ${mode}.`,
  ];
  if (mode === "research") lines.push("Faça várias buscas, leia as páginas principais e entregue um relatório com fontes.");
  if (mode === "agent") lines.push("Planeje a tarefa, execute os passos e só então entregue o resultado.");
  if (mode === "expert") lines.push("Raciocine com cuidado antes de responder. Mostre a conclusão, não o rascunho interno.");
  if (ctx.settings?.custom_instructions) lines.push(`Instruções da pessoa: ${ctx.settings.custom_instructions}`);
  if (ctx.project) lines.push(`Projeto ${ctx.project.name}: ${ctx.project.instructions}`);
  if (ctx.memories.length) lines.push(`Memórias:\n${ctx.memories.map((item) => `- ${item.content}`).join("\n")}`);
  if (ctx.skills.length) lines.push(`Habilidades:\n${ctx.skills.map((item) => `- ${item.name}: ${item.instructions}`).join("\n")}`);
  return lines.join("\n");
}

export async function runAgent(options: {
  viewer: Viewer;
  sessionId: string;
  runId: string;
  text: string;
  mode: string;
  image?: { mime: string; data: string };
  emit: (event: string, data: unknown) => void;
}) {
  const session = await getSession(options.viewer, options.sessionId);
  if (!session) throw new Error("Conversa não encontrada");
  if (!anyModelReady()) {
    throw new Error("Nenhum provedor de modelo está configurado. Adicione uma chave de API para conversar.");
  }

  const controller = new AbortController();
  runs.lumenRuns?.set(options.runId, controller);
  const mode = modeOf(options.mode || session.mode);
  const history = await listMessages(options.viewer, options.sessionId);
  const ctx = await contextBlock(options.viewer, options.sessionId, session.project_id);
  const messages: LlmMessage[] = [
    { role: "system", content: systemPrompt(mode, ctx) },
    ...history.filter((message) => message.role === "user" || message.role === "assistant").map((message) => ({
      role: message.role as "user" | "assistant",
      content: message.content,
    })),
    { role: "user", content: `${options.text}\n\nResponda em português, sem narrar o raciocínio.`, image: options.image },
  ];

  await addMessage(options.viewer, options.sessionId, "user", options.text, { image: Boolean(options.image) });
  if (session.title === "Nova conversa") {
    const { owner, stage } = scope(options.viewer);
    await sql(`update sessions set title = $1, mode = $2 where id = $3 and owner_sub = $4 and stage = $5`, [
      options.text.slice(0, 72),
      mode,
      options.sessionId,
      owner,
      stage,
    ]);
  }

  const routes = routesFor(mode).slice(0, 5);
  const useTools = mode !== "fast";
  let answer = "";
  let used = routes[0];
  const errors: string[] = [];

  try {
    for (let round = 0; round < 8; round++) {
      let streamed = false;
      let toolCalls: Array<{ id: string; name: string; arguments: string }> = [];
      let lastError = "";
      for (const route of routes) {
        try {
          options.emit("status", { text: round === 0 ? `Pensando com ${route.label}` : `Continuando com ${route.label}` });
          toolCalls = [];
          let piece = "";
          for await (const event of streamRoute(route, messages, useTools ? TOOLS : [], controller.signal)) {
            if (event.type === "text") {
              piece += event.text;
            }
            if (event.type === "tool") toolCalls.push({ id: event.id, name: event.name, arguments: event.arguments });
          }
          used = route;
          streamed = true;
          if (toolCalls.length === 0) {
            const toolText = messages.filter((m) => m.role === "tool").map((m) => m.content).join("\n");
            if (looksLikeScratch(piece) || piece.trim() === options.text.trim() || piece.trim().length < 8) {
              const extracted = extractFinalAnswer(piece);
              if (!looksLikeScratch(extracted) && extracted !== piece) {
                piece = extracted;
              } else {
                const rewritten = await completeText(
                  route,
                  `Escreva somente a resposta final em português do Brasil. Não descreva etapas, não use inglês e não repita estas instruções.\nPedido: ${options.text}\nMaterial:\n${toolText.slice(0, 4000) || piece}`,
                  controller.signal,
                );
                const cleaned = rewritten ? extractFinalAnswer(rewritten) : "";
                piece = cleaned && !looksLikeScratch(cleaned) ? cleaned : fallbackAnswer(toolText || piece);
              }
            }
            if (!piece.trim()) piece = fallbackAnswer(toolText);
            answer = piece;
            options.emit("token", { text: piece });
            messages.push({ role: "assistant", content: piece });
          } else {
            messages.push({ role: "assistant", content: piece, toolCalls });
          }
          break;
        } catch (error) {
          if (controller.signal.aborted) throw error;
          lastError = error instanceof Error ? error.message : "falha no modelo";
          errors.push(lastError);
        }
      }
      if (!streamed) throw new Error(lastError || "Nenhum modelo respondeu");
      if (toolCalls.length === 0) break;

      for (const call of toolCalls) {
        options.emit("tool", { id: call.id, name: call.name, status: "running" });
        let result = "";
        try {
          result = await executeTool(call.name, call.arguments, {
            viewer: options.viewer,
            sessionId: options.sessionId,
            projectId: session.project_id,
            emit: options.emit,
          });
          options.emit("tool", { id: call.id, name: call.name, status: "done", summary: result.slice(0, 280) });
        } catch (error) {
          result = error instanceof Error ? error.message : "A ferramenta falhou";
          options.emit("tool", { id: call.id, name: call.name, status: "error", summary: result });
        }
        messages.push({ role: "tool", name: call.name, toolCallId: call.id, content: result.slice(0, 12000) });
      }
    }

    if (!answer.trim()) answer = "Concluí a tarefa. Veja o painel ao lado para os arquivos e artefatos.";
    await addMessage(options.viewer, options.sessionId, "assistant", answer, { model: used?.label, mode });
    options.emit("done", { model: used?.label ?? "", mode });

    if (ctx.settings?.memory_enabled !== false && options.text.length > 40 && routes[0]) {
      void completeText(routes[0], `Extraia no máximo um fato duradouro desta mensagem, ou responda VAZIO.\n${options.text}`).then(async (fact) => {
        if (!fact || fact.toUpperCase().includes("VAZIO") || fact.length > 240) return;
        const { owner, stage } = scope(options.viewer);
        await sql(`insert into memories (id, owner_sub, stage, project_id, content) values ($1, $2, $3, $4, $5)`, [
          `mem_${crypto.randomUUID().slice(0, 12)}`,
          owner,
          stage,
          session.project_id,
          fact.slice(0, 240),
        ]);
      }).catch(() => undefined);
    }
  } finally {
    runs.lumenRuns?.delete(options.runId);
  }
}
