export type ProviderId =
  | "gemini"
  | "nvidia"
  | "cometapi"
  | "openai"
  | "anthropic"
  | "xai"
  | "openrouter"
  | "groq"
  | "deepseek";

export type ModeId = "auto" | "fast" | "expert" | "agent" | "research";

export type Route = {
  provider: ProviderId;
  model: string;
  label: string;
  protocol: "gemini" | "openai" | "anthropic";
  baseUrl: string;
};

const ENV_KEYS: Record<ProviderId, string> = {
  gemini: "GEMINI_API_KEY",
  nvidia: "NVIDIA_API_KEY",
  cometapi: "COMETAPI_API_KEY",
  openai: "OPENAI_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
  xai: "XAI_API_KEY",
  openrouter: "OPENROUTER_API_KEY",
  groq: "GROQ_API_KEY",
  deepseek: "DEEPSEEK_API_KEY",
};

export function providerKey(provider: ProviderId): string {
  return process.env[ENV_KEYS[provider]]?.trim() ?? "";
}

export function configuredProviders(): Array<{ id: ProviderId; label: string; ready: boolean }> {
  return [
    { id: "gemini", label: "Google Gemini", ready: providerKey("gemini") !== "" },
    { id: "nvidia", label: "NVIDIA NIM", ready: providerKey("nvidia") !== "" },
    { id: "cometapi", label: "CometAPI", ready: providerKey("cometapi") !== "" },
    { id: "openai", label: "OpenAI", ready: providerKey("openai") !== "" },
    { id: "anthropic", label: "Anthropic", ready: providerKey("anthropic") !== "" },
    { id: "xai", label: "xAI", ready: providerKey("xai") !== "" },
    { id: "openrouter", label: "OpenRouter", ready: providerKey("openrouter") !== "" },
    { id: "groq", label: "Groq", ready: providerKey("groq") !== "" },
    { id: "deepseek", label: "DeepSeek", ready: providerKey("deepseek") !== "" },
  ];
}

export function cloudStatus() {
  return {
    e2b: Boolean(process.env.E2B_API_KEY?.trim()),
    daytona: Boolean(process.env.DAYTONA_API_KEY?.trim()),
    browserbase: Boolean(process.env.BROWSERBASE_API_KEY?.trim()),
    browserless: Boolean(process.env.BROWSERLESS_API_KEY?.trim()),
  };
}

function route(provider: ProviderId, model: string, label: string, protocol: Route["protocol"], baseUrl: string): Route {
  return { provider, model, label, protocol, baseUrl };
}

export function routesFor(mode: ModeId): Route[] {
  const fast: Route[] = [];
  const strong: Route[] = [];

  if (providerKey("gemini")) {
    fast.push(
      route("gemini", "gemini-3.5-flash-lite", "Gemini 3.5 Flash-Lite", "gemini", "https://generativelanguage.googleapis.com/v1beta"),
      route("gemini", "gemini-3.1-flash-lite", "Gemini 3.1 Flash-Lite", "gemini", "https://generativelanguage.googleapis.com/v1beta"),
      route("gemini", "gemini-3.5-flash", "Gemini 3.5 Flash", "gemini", "https://generativelanguage.googleapis.com/v1beta"),
    );
    strong.push(
      route("gemini", "gemini-3.8-flash", "Gemini 3.8 Flash", "gemini", "https://generativelanguage.googleapis.com/v1beta"),
      route("gemini", "gemini-4-helium", "Gemini 4 Helium", "gemini", "https://generativelanguage.googleapis.com/v1beta"),
      route("gemini", "gemini-3.5-flash", "Gemini 3.5 Flash", "gemini", "https://generativelanguage.googleapis.com/v1beta"),
      route("gemini", "gemini-3.5-flash-lite", "Gemini 3.5 Flash-Lite", "gemini", "https://generativelanguage.googleapis.com/v1beta"),
    );
  }
  if (providerKey("nvidia")) {
    fast.push(
      route("nvidia", "nvidia/nemotron-3.5-lightning-30b-a3b", "Nemotron Lightning", "openai", "https://integrate.api.nvidia.com/v1"),
      route("nvidia", "z-ai/glm-5.3-flash", "GLM 5.3 Flash", "openai", "https://integrate.api.nvidia.com/v1"),
    );
    strong.push(
      route("nvidia", "moonshotai/kimi-k3.1-pro", "Kimi K3.1 Pro", "openai", "https://integrate.api.nvidia.com/v1"),
      route("nvidia", "nvidia/nemotron-3-ultra-550b-a55b", "Nemotron Ultra", "openai", "https://integrate.api.nvidia.com/v1"),
      route("nvidia", "minimaxai/minimax-m3.1-flash", "MiniMax M3.1 Flash", "openai", "https://integrate.api.nvidia.com/v1"),
      route("nvidia", "nvidia/nemotron-3.5-lightning-30b-a3b", "Nemotron Lightning", "openai", "https://integrate.api.nvidia.com/v1"),
    );
  }
  if (providerKey("cometapi")) {
    fast.push(route("cometapi", "deepseek-v4.1-flash-1214", "DeepSeek V4.1 Flash", "openai", "https://api.cometapi.com/v1"));
    strong.push(
      route("cometapi", "claude-sonnet-5-6", "Claude Sonnet 5.6", "openai", "https://api.cometapi.com/v1"),
      route("cometapi", "deepseek-v4-pro-0813", "DeepSeek V4 Pro", "openai", "https://api.cometapi.com/v1"),
    );
  }
  if (providerKey("openai")) {
    fast.push(route("openai", "gpt-5.4-mini", "GPT-5.4 mini", "openai", "https://api.openai.com/v1"));
    strong.push(route("openai", "gpt-6.2-sol", "GPT-6.2 Sol", "openai", "https://api.openai.com/v1"));
  }
  if (providerKey("anthropic")) {
    strong.push(route("anthropic", "claude-sonnet-5-6", "Claude Sonnet 5.6", "anthropic", "https://api.anthropic.com/v1"));
    fast.push(route("anthropic", "claude-haiku-5-5", "Claude Haiku 5.5", "anthropic", "https://api.anthropic.com/v1"));
  }
  if (providerKey("xai")) {
    strong.push(route("xai", "grok-4.7", "Grok 4.7", "openai", "https://api.x.ai/v1"));
    fast.push(route("xai", "grok-4.7", "Grok 4.7", "openai", "https://api.x.ai/v1"));
  }
  if (providerKey("openrouter")) {
    strong.push(route("openrouter", "anthropic/claude-sonnet-5.6", "Claude via OpenRouter", "openai", "https://openrouter.ai/api/v1"));
  }
  if (providerKey("groq")) {
    fast.push(route("groq", "openai/gpt-oss-120b", "GPT-OSS 120B", "openai", "https://api.groq.com/openai/v1"));
  }
  if (providerKey("deepseek")) {
    strong.push(route("deepseek", "deepseek-v4.1-flash-1214", "DeepSeek V4.1", "openai", "https://api.deepseek.com/v1"));
  }

  const ordered = mode === "expert" ? [...strong, ...fast] : [...fast, ...strong];
  const seen = new Set<string>();
  return ordered.filter((item) => {
    const key = `${item.provider}:${item.model}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function anyModelReady(): boolean {
  return configuredProviders().some((provider) => provider.ready);
}
