import { assertPublicHttpUrl, fetchPublic, htmlToText } from "./ssrf";

export type SearchHit = { title: string; url: string; snippet: string };

function decode(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function unwrapDuck(href: string): string {
  try {
    const url = new URL(decode(href), "https://duckduckgo.com");
    const target = url.searchParams.get("uddg");
    return target ? decodeURIComponent(target) : url.toString();
  } catch {
    return href;
  }
}

export async function searchWeb(query: string, limit = 6): Promise<SearchHit[]> {
  const q = query.trim().slice(0, 300);
  if (!q) return [];
  const hits: SearchHit[] = [];
  const seen = new Set<string>();

  const push = (hit: SearchHit) => {
    if (!hit.url.startsWith("http") || seen.has(hit.url) || hits.length >= limit) return;
    seen.add(hit.url);
    hits.push(hit);
  };

  try {
    const page = await fetchPublic(`https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(q)}`, { maxBytes: 800_000 });
    const html = page.body.toString("utf8");
    const pattern = /<a[^>]*href="([^"]+)"[^>]*class=['"]result-link['"][^>]*>([\s\S]*?)<\/a>/g;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(html))) {
      const title = htmlToText(match[2] ?? "");
      if (!title) continue;
      const after = html.slice(match.index, match.index + 700);
      const snippet = htmlToText(/result-snippet[^>]*>([\s\S]*?)<\/td>/.exec(after)?.[1] ?? "");
      push({ title, url: unwrapDuck(match[1] ?? ""), snippet });
    }
  } catch {
    // News remains available below.
  }

  try {
    const feed = await fetchPublic(
      `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=pt-BR&gl=BR&ceid=BR:pt-419`,
      { maxBytes: 500_000 },
    );
    const xml = feed.body.toString("utf8");
    for (const item of xml.split("<item>").slice(1)) {
      const title = htmlToText(/<title>([\s\S]*?)<\/title>/.exec(item)?.[1] ?? "");
      const url = decode((/<link>([\s\S]*?)<\/link>/.exec(item)?.[1] ?? "").trim());
      const snippet = htmlToText(/<description>([\s\S]*?)<\/description>/.exec(item)?.[1] ?? "");
      push({ title, url, snippet });
    }
  } catch {
    // Return whatever the web search already found.
  }

  return hits;
}

export async function readPage(url: string): Promise<{ url: string; title: string; text: string }> {
  await assertPublicHttpUrl(url);
  const browserless = process.env.BROWSERLESS_API_KEY?.trim();
  if (browserless) {
    const response = await fetch(`https://production-sfo.browserless.io/content?token=${encodeURIComponent(browserless)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url }),
      signal: AbortSignal.timeout(25000),
    });
    if (response.ok) {
      const html = await response.text();
      const title = htmlToText(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? url);
      return { url, title, text: htmlToText(html).slice(0, 12000) };
    }
  }
  const page = await fetchPublic(url, { maxBytes: 1_200_000 });
  const html = page.body.toString("utf8");
  const title = htmlToText(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? url);
  const text = page.contentType.includes("html") ? htmlToText(html) : html;
  return { url: page.url, title, text: text.slice(0, 12000) };
}
