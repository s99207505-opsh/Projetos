export async function generateImage(prompt: string): Promise<{ mime: string; base64: string; provider: string }> {
  const clean = prompt.trim().slice(0, 1500);
  if (!clean) throw new Error("Descreva a imagem");
  const errors: string[] = [];

  const nvidia = process.env.NVIDIA_API_KEY?.trim();
  if (nvidia) {
    try {
      const response = await fetch("https://ai.api.nvidia.com/v1/genai/black-forest-labs/flux.2-klein-4b", {
        method: "POST",
        headers: { authorization: `Bearer ${nvidia}`, "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ prompt: clean, height: 1024, width: 1024, cfg_scale: 1, steps: 4 }),
        signal: AbortSignal.timeout(60000),
      });
      const body = await response.text();
      if (!response.ok) throw new Error(`NVIDIA HTTP ${response.status}`);
      const json = JSON.parse(body) as { artifacts?: Array<{ base64?: string; finishReason?: string }> };
      const artifact = json.artifacts?.[0];
      if (!artifact?.base64) throw new Error("NVIDIA não devolveu imagem");
      if (artifact.finishReason && artifact.finishReason !== "SUCCESS") {
        throw new Error(`NVIDIA não gerou a imagem (${artifact.finishReason})`);
      }
      return { mime: sniff(artifact.base64), base64: artifact.base64, provider: "nvidia-flux" };
    } catch (error) {
      errors.push(error instanceof Error ? error.message : "NVIDIA falhou");
    }
  }

  const gemini = process.env.GEMINI_API_KEY?.trim();
  if (gemini) {
    for (const model of ["gemini-3.1-flash-image", "gemini-2.5-flash-image"]) {
      try {
        const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: "POST",
          headers: { "x-goog-api-key": gemini, "content-type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: clean }] }],
            generationConfig: { responseModalities: ["TEXT", "IMAGE"] },
          }),
          signal: AbortSignal.timeout(60000),
        });
        const json = (await response.json()) as {
          error?: { message?: string };
          candidates?: Array<{ content?: { parts?: Array<{ inlineData?: { mimeType?: string; data?: string }; inline_data?: { mime_type?: string; data?: string } }> } }>;
        };
        if (!response.ok) throw new Error(json.error?.message || `Gemini HTTP ${response.status}`);
        const parts = json.candidates?.[0]?.content?.parts ?? [];
        for (const part of parts) {
          const inline = part.inlineData ?? part.inline_data;
          const data = inline && "data" in inline ? inline.data : undefined;
          if (data) {
            const mime = (part.inlineData?.mimeType || part.inline_data?.mime_type || sniff(data));
            return { mime, base64: data, provider: model };
          }
        }
        throw new Error("Gemini não devolveu imagem");
      } catch (error) {
        errors.push(error instanceof Error ? error.message : "Gemini falhou");
      }
    }
  }

  throw new Error(errors.join(" | ") || "Nenhum provedor de imagem configurado");
}

function sniff(base64: string): string {
  if (base64.startsWith("/9j/")) return "image/jpeg";
  if (base64.startsWith("iVBOR")) return "image/png";
  if (base64.startsWith("UklG")) return "image/webp";
  return "image/jpeg";
}
