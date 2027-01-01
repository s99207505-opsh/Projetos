import { spawn } from "node:child_process";
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { safeWorkspacePath } from "./paths";

export type WorkspaceFile = { path: string; content: string; mime: string };

const BLOCKED = /\b(rm\s+-rf\s+\/|mkfs|shutdown|reboot|dd\s+if=|: \(\)\s*\{)/i;

function run(command: string, args: string[], cwd: string, timeoutMs: number, input?: string): Promise<{ code: number; output: string }> {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd,
      env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: cwd, LANG: "C.UTF-8", NODE_ENV: "production" },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let output = "";
    const push = (chunk: Buffer) => {
      output += chunk.toString("utf8");
      if (output.length > 80_000) output = output.slice(0, 80_000) + "\n[saída truncada]";
    };
    child.stdout.on("data", push);
    child.stderr.on("data", push);
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, output: output.trim() });
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({ code: 1, output: error.message });
    });
    if (input) child.stdin.end(input);
    else child.stdin.end();
  });
}

async function materialize(files: WorkspaceFile[]): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "lumen-"));
  for (const file of files) {
    const path = safeWorkspacePath(file.path);
    const full = join(dir, path);
    await mkdir(dirname(full), { recursive: true });
    if (file.mime.startsWith("image/") || file.mime === "application/octet-stream") {
      await writeFile(full, Buffer.from(file.content, "base64"));
    } else {
      await writeFile(full, file.content, "utf8");
    }
  }
  return dir;
}

async function collect(dir: string, prefix = ""): Promise<WorkspaceFile[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: WorkspaceFile[] = [];
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await collect(full, rel)));
    else if (entry.isFile()) {
      const buf = await readFile(full);
      const image = /\.(png|jpe?g|gif|webp)$/i.test(entry.name);
      files.push({
        path: rel,
        mime: image ? "image/png" : "text/plain",
        content: image ? buf.toString("base64") : buf.toString("utf8").slice(0, 200_000),
      });
    }
  }
  return files;
}

export async function runLocal(files: WorkspaceFile[], language: "python" | "node" | "shell", code: string): Promise<{ output: string; files: WorkspaceFile[]; runtime: string }> {
  if (code.length > 40_000) throw new Error("Código longo demais");
  if (BLOCKED.test(code)) throw new Error("Comando bloqueado pelo ambiente local");
  const dir = await materialize(files);
  try {
    let result: { code: number; output: string };
    if (language === "python") {
      await writeFile(join(dir, "_lumen_main.py"), code, "utf8");
      result = await run("python3", ["_lumen_main.py"], dir, 20_000);
    } else if (language === "node") {
      await writeFile(join(dir, "_lumen_main.mjs"), code, "utf8");
      result = await run("node", ["_lumen_main.mjs"], dir, 20_000);
    } else {
      result = await run("bash", ["-lc", code], dir, 20_000);
    }
    const next = await collect(dir);
    return {
      runtime: "local",
      output: `código ${result.code}\n${result.output}`.slice(0, 20_000),
      files: next.filter((file) => !file.path.startsWith("_lumen_main")),
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

type E2bSandbox = { sandboxID: string; domain?: string; envdAccessToken?: string };

async function e2bCreate(): Promise<E2bSandbox> {
  const key = process.env.E2B_API_KEY?.trim();
  if (!key) throw new Error("E2B indisponível");
  const response = await fetch("https://api.e2b.app/sandboxes", {
    method: "POST",
    headers: { "X-API-Key": key, "content-type": "application/json" },
    body: JSON.stringify({ templateID: "base", timeout: 120 }),
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw new Error(`E2B HTTP ${response.status}`);
  return (await response.json()) as E2bSandbox;
}

async function e2bKill(id: string) {
  const key = process.env.E2B_API_KEY?.trim();
  if (!key) return;
  await fetch(`https://api.e2b.app/sandboxes/${id}`, {
    method: "DELETE",
    headers: { "X-API-Key": key },
  }).catch(() => undefined);
}

function connectFrame(payload: string): Buffer {
  const body = Buffer.from(payload, "utf8");
  const frame = Buffer.alloc(5 + body.length);
  frame.writeUInt8(0, 0);
  frame.writeUInt32BE(body.length, 1);
  body.copy(frame, 5);
  return frame;
}

function decodeConnect(data: Buffer): string {
  const chunks: string[] = [];
  let offset = 0;
  while (offset + 5 <= data.length) {
    const length = data.readUInt32BE(offset + 1);
    const start = offset + 5;
    const end = start + length;
    if (end > data.length) break;
    const json = data.subarray(start, end).toString("utf8");
    try {
      const parsed = JSON.parse(json) as { event?: { data?: { stdout?: string; stderr?: string }; end?: { exitCode?: number } } };
      if (parsed.event?.data?.stdout) chunks.push(Buffer.from(parsed.event.data.stdout, "base64").toString("utf8"));
      if (parsed.event?.data?.stderr) chunks.push(Buffer.from(parsed.event.data.stderr, "base64").toString("utf8"));
    } catch {
      chunks.push(json);
    }
    offset = end;
  }
  return chunks.join("");
}

export async function runCloud(command: string): Promise<{ output: string; runtime: string }> {
  if (command.length > 8000) throw new Error("Comando longo demais");
  const sandbox = await e2bCreate();
  try {
    const payload = JSON.stringify({ process: { cmd: "/bin/bash", args: ["-lc", command] }, stdin: false });
    const headers: Record<string, string> = {
      "content-type": "application/connect+json",
      "Connect-Protocol-Version": "1",
      "E2b-Sandbox-Id": sandbox.sandboxID,
      "E2b-Sandbox-Port": "49983",
      "Connect-Timeout-Ms": "60000",
    };
    if (sandbox.envdAccessToken) headers["X-Access-Token"] = sandbox.envdAccessToken;
    const domain = sandbox.domain || "e2b.app";
    const response = await fetch(`https://sandbox.${domain}/process.Process/Start`, {
      method: "POST",
      headers,
      body: new Uint8Array(connectFrame(payload)),
      signal: AbortSignal.timeout(70000),
    });
    const buf = Buffer.from(await response.arrayBuffer());
    if (!response.ok) throw new Error(`E2B envd HTTP ${response.status}: ${buf.toString("utf8").slice(0, 180)}`)
    return { runtime: "e2b", output: decodeConnect(buf).slice(0, 20_000) || buf.toString("utf8").slice(0, 2000) };
  } finally {
    await e2bKill(sandbox.sandboxID);
  }
}

export async function runCode(files: WorkspaceFile[], language: "python" | "node" | "shell", code: string) {
  if (process.env.E2B_API_KEY?.trim() && language === "shell") {
    try {
      return { ...(await runCloud(code)), files };
    } catch (error) {
      const local = await runLocal(files, language, code);
      return { ...local, output: `${local.output}\n[E2B indisponível: ${error instanceof Error ? error.message : "erro"}]` };
    }
  }
  if (process.env.E2B_API_KEY?.trim() && (language === "python" || language === "node")) {
    const escaped = code.replace(/'/g, `'\\''`);
    const command = language === "python" ? `python3 - <<'PY'\n${code}\nPY` : `node --input-type=module - <<'JS'\n${code}\nJS`;
    void escaped;
    try {
      const cloud = await runCloud(command);
      return { ...cloud, files };
    } catch {
      return runLocal(files, language, code);
    }
  }
  return runLocal(files, language, code);
}
