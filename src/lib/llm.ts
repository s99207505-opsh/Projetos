import { providerKey, type Route } from "./providers";

export type ToolSpec = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
};

export type LlmMessage = {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  name?: string;
  toolCallId?: string;
  toolCalls?: Array<{ id: string; name: string; arguments: string }>;
  image?: { mime: string; data: string };
};

export type LlmEvent =
  | { type: "text"; text: string }
  | { type: "tool"; id: string; name: string; arguments: string }
  | { type: "done" };

function authHeaders(route: Route): Record<string, string> {
  const key = providerKey(route.provider);
  if (route.protocol === "gemini") return { "x-goog-api-key": key, "content-type": "application/json" };
  if (route.protocol === "anthropic") {
    return { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" };
  }
  const headers: Record<string, string> = { authorization: `Bearer ${key}`, "content-type": "application/json" };
  if (route.provider === "openrouter") {
    headers["HTTP-Referer"] = "https://lumen.local";
    headers["X-Title"] = "Lumen";
  }
  return headers;
}

async function readError(response: Response): Promise<string> {
  const text = await response.text();
  try {
    const parsed = JSON.parse(text) as { error?: { message?: string } | string; message?: string };
    if (typeof parsed.error === "string") return parsed.error;
    return parsed.error?.message || parsed.message || text.slice(0, 240);
  } catch {
    return text.slice(0, 240) || `HTTP ${response.status}`;
  }
}

function geminiContents(messages: LlmMessage[]) {
  const contents: Array<Record<string, unknown>> = [];
  for (const message of messages) {
    if (message.role === "system") continue;
    if (message.role === "tool") {
      contents.push({
        role: "user",
        parts: [{ functionResponse: { name: message.name, response: { result: message.content } } }],
      });
      continue;
    }
    const parts: Array<Record<string, unknown>> = [];
    if (message.content) parts.push({ text: message.content });
    if (message.image) parts.push({ inlineData: { mimeType: message.image.mime, data: message.image.data } });
    if (message.toolCalls) {
      for (const call of message.toolCalls) {
        let args: unknown = {};
        try { args = JSON.parse(call.arguments || "{}"); } catch { args = {}; }
        parts.push({ functionCall: { name: call.name, args } });
      }
    }
    contents.push({ role: message.role === "assistant" ? "model" : "user", parts });
  }
  return contents;
}

async function* streamGemini(route: Route, messages: LlmMessage[], tools: ToolSpec[], signal: AbortSignal): AsyncGenerator<LlmEvent> {
  const system = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
  const body: Record<string, unknown> = {
    contents: geminiContents(messages),
    generationConfig: { temperature: 0.6, maxOutputTokens: 8192 },
  };
  if (system) body.systemInstruction = { parts: [{ text: system }] };
  if (tools.length) {
    body.tools = [{
      functionDeclarations: tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
      })),
    }];
  }
  const response = await fetch(`${route.baseUrl}/models/${route.model}:streamGenerateContent?alt=sse`, {
    method: "POST",
    headers: authHeaders(route),
    body: JSON.stringify(body),
    signal: AbortSignal.any([signal, AbortSignal.timeout(18000)]),
  });
  if (!response.ok || !response.body) throw new Error(`${route.label}: ${await readError(response)}`);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const pending = new Map<string, { name: string; args: string }>();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const chunks = buffer.split("\n");
    buffer = chunks.pop() ?? "";
    for (const line of chunks) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) continue;
      const payload = trimmed.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;
      const json = JSON.parse(payload) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string; functionCall?: { name?: string; args?: unknown } }> } }>;
      };
      const parts = json.candidates?.[0]?.content?.parts ?? [];
      for (const part of parts) {
        if (part.text) yield { type: "text", text: part.text };
        if (part.functionCall?.name) {
          const id = `call_${pending.size + 1}`;
          const args = JSON.stringify(part.functionCall.args ?? {});
          pending.set(id, { name: part.functionCall.name, args });
          yield { type: "tool", id, name: part.functionCall.name, arguments: args };
        }
      }
    }
  }
  yield { type: "done" };
}

function openaiMessages(messages: LlmMessage[]) {
  return messages.map((message) => {
    if (message.role === "tool") {
      return { role: "tool", tool_call_id: message.toolCallId, content: message.content };
    }
    if (message.toolCalls?.length) {
      return {
        role: "assistant",
        content: message.content || null,
        tool_calls: message.toolCalls.map((call) => ({
          id: call.id,
          type: "function",
          function: { name: call.name, arguments: call.arguments },
        })),
      };
    }
    if (message.image && message.role === "user") {
      return {
        role: "user",
        content: [
          { type: "text", text: message.content },
          { type: "image_url", image_url: { url: `data:${message.image.mime};base64,${message.image.data}` } },
        ],
      };
    }
    return { role: message.role, content: message.content };
  });
}

async function* streamOpenAI(route: Route, messages: LlmMessage[], tools: ToolSpec[], signal: AbortSignal): AsyncGenerator<LlmEvent> {
  const body: Record<string, unknown> = {
    model: route.model,
    messages: openaiMessages(messages),
    stream: true,
    temperature: 0.6,
    max_tokens: 4096,
  };
  if (tools.length) {
    body.tools = tools.map((tool) => ({
      type: "function",
      function: { name: tool.name, description: tool.description, parameters: tool.parameters },
    }));
  }
  const response = await fetch(`${route.baseUrl}/chat/completions`, {
    method: "POST",
    headers: authHeaders(route),
    body: JSON.stringify(body),
    signal: AbortSignal.any([signal, AbortSignal.timeout(18000)]),
  });
  if (!response.ok || !response.body) throw new Error(`${route.label}: ${await readError(response)}`);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const calls = new Map<number, { id: string; name: string; arguments: string }>();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) continue;
      const payload = trimmed.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;
      const json = JSON.parse(payload) as {
        choices?: Array<{
          delta?: {
            content?: string | null;
            reasoning_content?: string | null;
            tool_calls?: Array<{ index?: number; id?: string; function?: { name?: string; arguments?: string } }>;
          };
        }>;
      };
      const delta = json.choices?.[0]?.delta;
      const text = delta?.content || "";
      if (text) yield { type: "text", text };
      for (const call of delta?.tool_calls ?? []) {
        const index = call.index ?? 0;
        const current = calls.get(index) ?? { id: call.id || `call_${index}`, name: "", arguments: "" };
        if (call.id) current.id = call.id;
        if (call.function?.name) current.name += call.function.name;
        if (call.function?.arguments) current.arguments += call.function.arguments;
        calls.set(index, current);
      }
    }
  }
  for (const call of calls.values()) {
    if (call.name) yield { type: "tool", id: call.id, name: call.name, arguments: call.arguments || "{}" };
  }
  yield { type: "done" };
}

async function* streamAnthropic(route: Route, messages: LlmMessage[], tools: ToolSpec[], signal: AbortSignal): AsyncGenerator<LlmEvent> {
  const system = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
  const converted = messages.filter((m) => m.role !== "system").map((message) => {
    if (message.role === "tool") {
      return { role: "user", content: [{ type: "tool_result", tool_use_id: message.toolCallId, content: message.content }] };
    }
    if (message.toolCalls?.length) {
      return {
        role: "assistant",
        content: message.toolCalls.map((call) => ({
          type: "tool_use",
          id: call.id,
          name: call.name,
          input: JSON.parse(call.arguments || "{}"),
        })),
      };
    }
    return { role: message.role, content: message.content };
  });
  const response = await fetch(`${route.baseUrl}/messages`, {
    method: "POST",
    headers: authHeaders(route),
    body: JSON.stringify({
      model: route.model,
      max_tokens: 4096,
      system,
      messages: converted,
      stream: true,
      tools: tools.map((tool) => ({ name: tool.name, description: tool.description, input_schema: tool.parameters })),
    }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(18000)]),
  });
  if (!response.ok || !response.body) throw new Error(`${route.label}: ${await readError(response)}`);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let current: { id: string; name: string; arguments: string } | null = null;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) continue;
      const json = JSON.parse(trimmed.slice(5).trim()) as {
        type?: string;
        delta?: { type?: string; text?: string; partial_json?: string };
        content_block?: { type?: string; id?: string; name?: string };
      };
      if (json.type === "content_block_start" && json.content_block?.type === "tool_use") {
        current = { id: json.content_block.id || "call", name: json.content_block.name || "", arguments: "" };
      }
      if (json.delta?.text) yield { type: "text", text: json.delta.text };
      if (json.delta?.partial_json && current) current.arguments += json.delta.partial_json;
      if (json.type === "content_block_stop" && current) {
        yield { type: "tool", id: current.id, name: current.name, arguments: current.arguments || "{}" };
        current = null;
      }
    }
  }
  yield { type: "done" };
}

export async function* streamRoute(
  route: Route,
  messages: LlmMessage[],
  tools: ToolSpec[],
  signal: AbortSignal,
): AsyncGenerator<LlmEvent> {
  if (route.protocol === "gemini") yield* streamGemini(route, messages, tools, signal);
  else if (route.protocol === "anthropic") yield* streamAnthropic(route, messages, tools, signal);
  else yield* streamOpenAI(route, messages, tools, signal);
}

export async function completeText(route: Route, prompt: string, signal?: AbortSignal): Promise<string> {
  let text = "";
  for await (const event of streamRoute(route, [{ role: "user", content: prompt }], [], signal ?? new AbortController().signal)) {
    if (event.type === "text") text += event.text;
  }
  return text.trim();
}
