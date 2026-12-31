"use client";

import { FormEvent, useEffect, useMemo, useRef, useState } from "react";

type Mode = "auto" | "fast" | "expert" | "agent" | "research";
type View = "chat" | "projects" | "library" | "memory" | "skills" | "schedules" | "settings";

type Session = { id: string; title: string; mode: string; updated_at: string };
type Message = { id: string; role: string; content: string };
type Artifact = { id: string; kind: string; title: string; mime: string };
type ToolEvent = { id: string; name: string; status: string; summary?: string };
type Boot = {
  viewer?: { name?: string };
  providers?: Array<{ id: string; label: string; ready: boolean }>;
  cloud?: Record<string, boolean>;
  sessions?: Session[];
  artifacts?: Artifact[];
  projects?: Array<{ id: string; name: string; instructions: string }>;
  memories?: Array<{ id: string; content: string }>;
  skills?: Array<{ id: string; name: string; instructions: string }>;
  schedules?: Array<{ id: string; title: string; prompt: string; enabled?: boolean; next_run_at?: string }>;
  settings?: { custom_instructions?: string; memory_enabled?: boolean };
};
type ComputerState = {
  files?: Array<{ id: string; path: string }>;
  runs?: Array<{ id: string; kind: string; output: string }>;
  last?: { output?: string };
};

const MODES: Array<{ id: Mode; label: string }> = [
  { id: "auto", label: "Auto" },
  { id: "fast", label: "Rápido" },
  { id: "expert", label: "Especialista" },
  { id: "agent", label: "Agente" },
  { id: "research", label: "Pesquisa" },
];

const SUGGESTIONS = [
  "Pesquise as novidades de hoje sobre agentes de IA e cite as fontes.",
  "Crie um documento com um plano de lançamento de um produto.",
  "Monte uma apresentação de 5 slides sobre energia solar.",
  "Escreva e execute um Python que calcule os primeiros 12 números primos.",
];

function renderMarkdown(text: string) {
  const escaped = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const html = escaped
    .replace(/```([\s\S]*?)```/g, "<pre>$1</pre>")
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/^### (.*)$/gm, "<h3>$1</h3>")
    .replace(/^## (.*)$/gm, "<h2>$1</h2>")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>')
    .replace(/\n/g, "<br>");
  return { __html: html };
}

export function LumenApp() {
  const [ready, setReady] = useState(false);
  const [view, setView] = useState<View>("chat");
  const [mode, setMode] = useState<Mode>("auto");
  const [sessions, setSessions] = useState<Session[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [live, setLive] = useState("");
  const [tools, setTools] = useState<ToolEvent[]>([]);
  const [plan, setPlan] = useState<string[]>([]);
  const [artifacts, setArtifacts] = useState<Artifact[]>([]);
  const [activeArtifact, setActiveArtifact] = useState<{ title: string; mime: string; content: string; kind: string } | null>(null);
  const [panel, setPanel] = useState<"artifact" | "computer">("artifact");
  const [menu, setMenu] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [boot, setBoot] = useState<Boot | null>(null);
  const [computer, setComputer] = useState<ComputerState | null>(null);
  const [code, setCode] = useState("print('Lumen')");
  const [runId, setRunId] = useState<string | null>(null);
  const [image, setImage] = useState<{ mime: string; data: string } | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const endRef = useRef<HTMLDivElement>(null);

  const providersReady = useMemo(() => (boot?.providers ?? []).some((item) => item.ready), [boot]);

  async function refresh() {
    const response = await fetch("/api/bootstrap");
    if (!response.ok) throw new Error("Não foi possível abrir a Lumen");
    const data = await response.json();
    setBoot(data);
    setSessions(data.sessions ?? []);
    setArtifacts(data.artifacts ?? []);
    setReady(true);
    if (data.schedules?.some((item: { next_run_at?: string; enabled?: boolean }) => item.enabled && item.next_run_at && new Date(item.next_run_at) <= new Date())) {
      void fetch("/api/schedules/run", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ due: true }) });
    }
  }

  useEffect(() => {
    refresh().catch((err: Error) => setError(err.message));
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, live, tools]);

  async function openSession(id: string) {
    setSessionId(id);
    setView("chat");
    setMenu(false);
    const response = await fetch(`/api/sessions/${id}`);
    const data = await response.json();
    setMessages(((data.messages ?? []) as Message[]).filter((message) => message.role === "user" || message.role === "assistant"));
    setLive("");
    setTools([]);
    const computerResponse = await fetch(`/api/computer?sessionId=${id}`);
    if (computerResponse.ok) setComputer(await computerResponse.json());
  }

  async function newChat() {
    const response = await fetch("/api/sessions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mode }) });
    const data = await response.json();
    setSessionId(data.id);
    setMessages([]);
    setLive("");
    setTools([]);
    setPlan([]);
    setView("chat");
    setMenu(false);
    await refresh();
  }

  async function openArtifact(id: string) {
    const response = await fetch(`/api/artifacts/${id}`);
    if (!response.ok) return;
    const data = await response.json();
    setActiveArtifact(data);
    setPanel("artifact");
    setPanelOpen(true);
  }

  async function send(text: string) {
    const content = text.trim();
    if (!content || busy) return;
    setError("");
    let current = sessionId;
    if (!current) {
      const created = await fetch("/api/sessions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mode }) });
      const data = await created.json();
      current = data.id;
      setSessionId(current);
    }
    setMessages((prev) => [...prev, { id: `local-${Date.now()}`, role: "user", content }]);
    setDraft("");
    setBusy(true);
    setLive("");
    setTools([]);
    setStatus("Preparando");
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sessionId: current, text: content, mode, image }),
    });
    setImage(null);
    if (!response.body) {
      setBusy(false);
      setError("A resposta não chegou");
      return;
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let assistant = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split("\n\n");
      buffer = parts.pop() ?? "";
      for (const part of parts) {
        const event = /event: (.*)/.exec(part)?.[1];
        const raw = /data: (.*)/.exec(part)?.[1];
        if (!event || !raw) continue;
        const data = JSON.parse(raw);
        if (event === "run") setRunId(data.runId);
        if (event === "status") setStatus(data.text);
        if (event === "token") {
          assistant += data.text;
          setLive(assistant);
        }
        if (event === "replace") {
          assistant = data.text;
          setLive(assistant);
        }
        if (event === "tool") {
          setTools((prev) => {
            const next = prev.filter((item) => item.id !== data.id);
            return [...next, data];
          });
        }
        if (event === "plan") setPlan(data.steps ?? []);
        if (event === "artifact") {
          setArtifacts((prev) => [data, ...prev]);
          void openArtifact(data.id);
        }
        if (event === "computer") setStatus(`Computador ${data.runtime}`);
        if (event === "error") setError(data.message);
        if (event === "done") setStatus(data.model ? `Respondido com ${data.model}` : "");
      }
    }
    if (assistant) setMessages((prev) => [...prev, { id: `asst-${Date.now()}`, role: "assistant", content: assistant }]);
    setLive("");
    setBusy(false);
    setRunId(null);
    await refresh();
    if (current) {
      const computerResponse = await fetch(`/api/computer?sessionId=${current}`);
      if (computerResponse.ok) setComputer(await computerResponse.json());
    }
  }

  async function stop() {
    if (runId) await fetch("/api/chat/stop", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ runId }) });
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    await send(draft);
  }

  async function upload(file: File) {
    let current = sessionId;
    if (!current) {
      const created = await fetch("/api/sessions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mode }) });
      current = (await created.json()).id;
      setSessionId(current);
    }
    const form = new FormData();
    form.set("sessionId", current!);
    form.set("file", file);
    const response = await fetch("/api/upload", { method: "POST", body: form });
    const data = await response.json();
    if (!response.ok) {
      setError(data.error || "Falha no envio");
      return;
    }
    if (data.image) setImage(data.image);
    setDraft((prev) => `${prev}${prev ? "\n" : ""}Arquivo anexado: ${data.path}${data.text ? `\n${data.text.slice(0, 1500)}` : ""}`);
  }

  async function saveWorkspace(kind: string, payload: Record<string, unknown>) {
    const response = await fetch("/api/workspace", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind, ...payload }) });
    if (!response.ok) {
      const data = await response.json().catch(() => ({ error: "Não foi possível salvar" }));
      setError(data.error || "Não foi possível salvar");
      return;
    }
    setNotice("Salvo");
    await refresh();
  }

  async function runComputer() {
    if (!sessionId) return;
    setStatus("Executando no computador");
    const response = await fetch("/api/computer", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sessionId, language: "python", code }),
    });
    const data = await response.json();
    setComputer((prev) => ({ ...(prev ?? {}), last: data }));
    const refreshed = await fetch(`/api/computer?sessionId=${sessionId}`);
    if (refreshed.ok) setComputer(await refreshed.json());
    setStatus("");
  }

  if (!ready) {
    return (
      <main className="hero" style={{ padding: 32 }}>
        <div className="brand"><span className="mark" /><h1>Lumen</h1></div>
        <div className="stack" style={{ marginTop: 24 }}>
          <div className="shimmer" />
          <div className="shimmer" style={{ width: "70%" }} />
          <div className="shimmer" style={{ width: "46%" }} />
        </div>
      </main>
    );
  }

  return (
    <div className="app">
      {menu && <button className="backdrop" aria-label="Fechar menu" onClick={() => setMenu(false)} />}
      <aside className={`sidebar ${menu ? "open" : ""}`}>
        <div className="row">
          <div className="brand"><span className="mark" /><h1>Lumen</h1></div>
          <button className="ghost mobile-bar" onClick={() => setMenu(false)}>Fechar</button>
        </div>
        <button className="primary" onClick={() => void newChat()}>Nova conversa</button>
        <nav className="nav">
          {[
            ["chat", "Conversas"],
            ["projects", "Projetos"],
            ["library", "Biblioteca"],
            ["memory", "Memória"],
            ["skills", "Habilidades"],
            ["schedules", "Agendas"],
            ["settings", "Ajustes"],
          ].map(([id, label]) => (
            <button key={id} className={view === id ? "active" : ""} onClick={() => { setView(id as View); setMenu(false); }}>{label}</button>
          ))}
        </nav>
        <div className="sessions">
          {sessions.map((session) => (
            <button key={session.id} className={`session ${session.id === sessionId ? "active" : ""}`} onClick={() => void openSession(session.id)}>
              {session.title}
              <small>{session.mode}</small>
            </button>
          ))}
        </div>
        <p className="muted" style={{ fontSize: 12, padding: "0 8px" }}>{boot?.viewer?.name}</p>
      </aside>

      <div className={view === "chat" ? "workspace" : ""}>
        <section className="main">
          <header className="top">
            <div className="mobile-bar">
              <button className="ghost" onClick={() => setMenu((value) => !value)}>Menu</button>
              <button className="ghost" onClick={() => setPanelOpen(true)}>Painel</button>
            </div>
            <div className="modes">
              {MODES.map((item) => (
                <button key={item.id} className={`chip ${mode === item.id ? "active" : ""}`} onClick={() => setMode(item.id)}>{item.label}</button>
              ))}
            </div>
            <button className="ghost" onClick={() => { setPanel("computer"); setPanelOpen(true); }}>Computador</button>
          </header>

          {view === "chat" && (
            <>
              <div className="thread">
                {messages.length === 0 && !live && (
                  <div className="hero">
                    <h2>O trabalho começa na luz.</h2>
                    <p>Converse, pesquise, crie documentos e execute tarefas com ferramentas reais.</p>
                    {!providersReady && <p>Nenhum modelo está configurado neste ambiente. A interface funciona, e a conversa começa quando uma chave de provedor estiver disponível.</p>}
                    <div className="suggestions">
                      {SUGGESTIONS.map((item) => <button key={item} onClick={() => void send(item)}>{item}</button>)}
                    </div>
                  </div>
                )}
                {messages.map((message) => (
                  <article key={message.id} className={`msg ${message.role}`}>
                    <div className="bubble">
                      {message.role === "assistant" ? <div className="prose" dangerouslySetInnerHTML={renderMarkdown(message.content)} /> : message.content}
                    </div>
                  </article>
                ))}
                {tools.length > 0 && (
                  <div className="tools" style={{ maxWidth: 820, margin: "0 auto 12px" }}>
                    {tools.map((tool) => <div key={tool.id} className="tool">{tool.name} · {tool.status}{tool.summary ? ` · ${tool.summary}` : ""}</div>)}
                  </div>
                )}
                {plan.length > 0 && (
                  <div className="card" style={{ maxWidth: 820, margin: "0 auto 12px" }}>
                    <h3>Plano</h3>
                    {plan.map((step) => <div key={step}>{step}</div>)}
                  </div>
                )}
                {live && (
                  <article className="msg assistant">
                    <div className="bubble"><div className="prose" dangerouslySetInnerHTML={renderMarkdown(live)} /></div>
                  </article>
                )}
                {busy && <div className="status">{status || "Trabalhando"}<div className="shimmer" style={{ marginTop: 8 }} /></div>}
                {error && <p className="status" style={{ color: "var(--danger)" }}>{error}</p>}
                <div ref={endRef} />
              </div>
              <form className="composer" onSubmit={(event) => void onSubmit(event)}>
                <div className="box">
                  <textarea value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Peça uma pesquisa, um documento, um código ou uma imagem" />
                  <div className="row">
                    <label className="ghost">
                      Anexar
                      <input type="file" hidden onChange={(event) => { const file = event.target.files?.[0]; if (file) void upload(file); }} />
                    </label>
                    <div className="row">
                      {busy && <button type="button" className="ghost" onClick={() => void stop()}>Parar</button>}
                      <button className="primary" disabled={busy || !draft.trim()}>Enviar</button>
                    </div>
                  </div>
                </div>
              </form>
            </>
          )}

          {view !== "chat" && (
            <div className="thread">
              {notice && <p className="status">{notice}</p>}
              {error && <p className="status" style={{ color: "var(--danger)" }}>{error}</p>}
              {view === "projects" && <LibraryForm title="Projetos" placeholder="Nome do projeto" extra="Instruções do projeto" onSave={(name, instructions) => saveWorkspace("project", { name, instructions })} items={(boot?.projects ?? []).map((item) => ({ id: item.id, title: item.name, body: item.instructions }))} onDelete={(id) => saveWorkspace("delete", { id, name: "projects" })} />}
              {view === "memory" && <LibraryForm title="Memória" placeholder="Fato para lembrar" onSave={(content) => saveWorkspace("memory", { content })} items={(boot?.memories ?? []).map((item) => ({ id: item.id, title: item.content, body: "" }))} onDelete={(id) => saveWorkspace("delete", { id, name: "memories" })} />}
              {view === "skills" && <LibraryForm title="Habilidades" placeholder="Nome" extra="Instruções" onSave={(name, instructions) => saveWorkspace("skill", { name, instructions })} items={(boot?.skills ?? []).map((item) => ({ id: item.id, title: item.name, body: item.instructions }))} onDelete={(id) => saveWorkspace("delete", { id, name: "skills" })} />}
              {view === "schedules" && <SchedulePanel items={boot?.schedules ?? []} onSave={(title, prompt) => saveWorkspace("schedule", { title, prompt, intervalMinutes: 60 })} onRun={async (id) => { await fetch("/api/schedules/run", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id }) }); await refresh(); }} onDelete={(id) => saveWorkspace("delete", { id, name: "schedules" })} />}
              {view === "library" && (
                <div className="stack">
                  <h2>Biblioteca</h2>
                  {artifacts.map((artifact) => (
                    <button key={artifact.id} className="card" onClick={() => void openArtifact(artifact.id)}>
                      <h3>{artifact.title}</h3>
                      <span className="muted">{artifact.kind}</span>
                    </button>
                  ))}
                </div>
              )}
              {view === "settings" && (
                <SettingsPanel
                  settings={boot?.settings}
                  providers={boot?.providers ?? []}
                  cloud={boot?.cloud}
                  onSave={(customInstructions, memoryEnabled) => saveWorkspace("settings", { customInstructions, memoryEnabled })}
                />
              )}
            </div>
          )}
        </section>

        {view === "chat" && (
          <aside className={`panel ${panelOpen ? "open" : ""}`}>
            <div className="row" style={{ marginBottom: 12 }}>
              <button className={`chip ${panel === "artifact" ? "active" : ""}`} onClick={() => setPanel("artifact")}>Artefato</button>
              <button className={`chip ${panel === "computer" ? "active" : ""}`} onClick={() => setPanel("computer")}>Computador</button>
              <button className="ghost" onClick={() => setPanelOpen(false)}>Fechar</button>
            </div>
            {panel === "artifact" && !activeArtifact && <p className="muted">Documentos, slides, sites e imagens aparecem aqui.</p>}
            {panel === "artifact" && activeArtifact && <ArtifactView artifact={activeArtifact} />}
            {panel === "computer" && (
              <div className="stack">
                <p className="muted">Arquivos da conversa e execução real de código. Com E2B, o comando vai para um computador em nuvem; sem ele, roda no ambiente local isolado.</p>
                <textarea className="field" value={code} onChange={(event) => setCode(event.target.value)} rows={6} />
                <button className="primary" onClick={() => void runComputer()} disabled={!sessionId}>Executar Python</button>
                {(computer?.files ?? []).map((file) => <div key={file.id} className="card"><h3>{file.path}</h3></div>)}
                {(computer?.runs ?? []).map((run) => <pre key={run.id} className="prose">{run.kind}{"\n"}{run.output}</pre>)}
                {computer?.last?.output && <pre>{computer.last.output}</pre>}
              </div>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}

function ArtifactView({ artifact }: { artifact: { title: string; mime: string; content: string; kind: string } }) {
  if (artifact.mime === "image/svg+xml") {
    return <iframe className="preview" sandbox="" srcDoc={artifact.content} title={artifact.title} />;
  }
  if (artifact.mime.startsWith("image/")) {
    // Data URLs from generated artifacts are not static assets.
    // eslint-disable-next-line @next/next/no-img-element
    return <img className="preview" alt={artifact.title} src={`data:${artifact.mime};base64,${artifact.content}`} />;
  }
  if (artifact.mime.includes("presentation")) {
    return <a href={`data:${artifact.mime};base64,${artifact.content}`} download={artifact.title}>Baixar apresentação</a>;
  }
  return (
    <div className="stack">
      <h3>{artifact.title}</h3>
      <iframe className="preview" sandbox="" srcDoc={artifact.content} title={artifact.title} />
    </div>
  );
}

function LibraryForm({ title, placeholder, extra, items, onSave, onDelete }: {
  title: string;
  placeholder: string;
  extra?: string;
  items: Array<{ id: string; title: string; body: string }>;
  onSave: (a: string, b: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}) {
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  return (
    <div className="stack">
      <h2>{title}</h2>
      <input value={a} onChange={(event) => setA(event.target.value)} placeholder={placeholder} />
      {extra && <textarea className="field" value={b} onChange={(event) => setB(event.target.value)} placeholder={extra} />}
      <button className="primary" onClick={() => { void onSave(a, b); setA(""); setB(""); }}>Salvar</button>
      {items.map((item) => (
        <div key={item.id} className="card">
          <h3>{item.title}</h3>
          {item.body && <p className="muted">{item.body}</p>}
          <button className="ghost" onClick={() => void onDelete(item.id)}>Apagar</button>
        </div>
      ))}
    </div>
  );
}

function SchedulePanel({ items, onSave, onRun, onDelete }: {
  items: Array<{ id: string; title: string; prompt: string; next_run_at?: string }>;
  onSave: (title: string, prompt: string) => Promise<void>;
  onRun: (id: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}) {
  const [title, setTitle] = useState("");
  const [prompt, setPrompt] = useState("");
  return (
    <div className="stack">
      <h2>Agendas</h2>
      <p className="muted">As agendas ficam salvas. Executar agora roda a tarefa na hora. As pendentes também disparam quando a Lumen é aberta, porque este ambiente não mantém um processo em segundo plano.</p>
      <input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Título" />
      <textarea className="field" value={prompt} onChange={(event) => setPrompt(event.target.value)} placeholder="O que a Lumen deve fazer" />
      <button className="primary" onClick={() => { void onSave(title, prompt); setTitle(""); setPrompt(""); }}>Salvar agenda</button>
      {items.map((item) => (
        <div key={item.id} className="card">
          <h3>{item.title}</h3>
          <p className="muted">{item.prompt}</p>
          <div className="row">
            <button className="ghost" onClick={() => void onRun(item.id)}>Executar agora</button>
            <button className="ghost" onClick={() => void onDelete(item.id)}>Apagar</button>
          </div>
        </div>
      ))}
    </div>
  );
}

function SettingsPanel({ settings, providers, cloud, onSave }: {
  settings?: { custom_instructions?: string; memory_enabled?: boolean };
  providers: Array<{ id: string; label: string; ready: boolean }>;
  cloud?: Record<string, boolean>;
  onSave: (instructions: string, memory: boolean) => Promise<void>;
}) {
  const [text, setText] = useState(settings?.custom_instructions ?? "");
  const [memory, setMemory] = useState(settings?.memory_enabled !== false);
  return (
    <div className="stack">
      <h2>Ajustes</h2>
      <textarea className="field" value={text} onChange={(event) => setText(event.target.value)} placeholder="Instruções permanentes" />
      <label><input type="checkbox" checked={memory} onChange={(event) => setMemory(event.target.checked)} /> Memória ativa</label>
      <button className="primary" onClick={() => void onSave(text, memory)}>Salvar ajustes</button>
      <h3>Modelos</h3>
      {providers.map((provider) => <div key={provider.id}>{provider.label}: {provider.ready ? "pronto" : "sem chave"}</div>)}
      <h3>Nuvem</h3>
      {cloud && Object.entries(cloud).map(([name, ready]) => <div key={name}>{name}: {ready ? "pronto" : "sem chave"}</div>)}
    </div>
  );
}
