export function safeWorkspacePath(input: string): string {
  const raw = input.replace(/\\/g, "/").trim();
  if (!raw || raw.startsWith("/") || raw.includes("\0")) throw new Error("Caminho inválido");
  const parts = raw.split("/").filter((part) => part && part !== ".");
  if (parts.some((part) => part === ".." || part.startsWith("."))) throw new Error("Caminho inválido");
  if (parts.length > 8) throw new Error("Caminho profundo demais");
  const path = parts.join("/");
  if (path.length > 180) throw new Error("Caminho longo demais");
  return path;
}
