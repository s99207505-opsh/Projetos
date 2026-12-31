import { assertPublicHttpUrl } from "./ssrf";
import { readPage } from "./search";

export async function browse(url: string): Promise<{ url: string; title: string; text: string; screenshot?: string; engine: string }> {
  await assertPublicHttpUrl(url);
  const browserless = process.env.BROWSERLESS_API_KEY?.trim();
  if (browserless) {
    const token = encodeURIComponent(browserless);
    const [content, shot] = await Promise.all([
      fetch(`https://production-sfo.browserless.io/content?token=${token}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url }),
        signal: AbortSignal.timeout(30000),
      }),
      fetch(`https://production-sfo.browserless.io/screenshot?token=${token}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url, options: { fullPage: false, type: "jpeg", quality: 60 } }),
        signal: AbortSignal.timeout(30000),
      }),
    ]);
    if (content.ok) {
      const html = await content.text();
      const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]?.replace(/\s+/g, " ").trim() || url;
      const text = html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
      let screenshot: string | undefined;
      if (shot.ok) screenshot = Buffer.from(await shot.arrayBuffer()).toString("base64");
      return { url, title, text: text.slice(0, 12000), screenshot, engine: "browserless" };
    }
  }
  const page = await readPage(url);
  return { ...page, engine: "fetch" };
}

export async function pagePdf(url: string): Promise<Buffer> {
  await assertPublicHttpUrl(url);
  const browserless = process.env.BROWSERLESS_API_KEY?.trim();
  if (!browserless) throw new Error("PDF de página exige o navegador em nuvem");
  const response = await fetch(`https://production-sfo.browserless.io/pdf?token=${encodeURIComponent(browserless)}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ url }),
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw new Error(`PDF HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}
