import { runAgent } from "@/lib/agent";
import { id } from "@/lib/ids";
import { requireViewer } from "@/lib/viewer";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST(request: Request) {
  const viewer = await requireViewer(request);
  if (viewer instanceof Response) return viewer;
  const body = (await request.json()) as {
    sessionId?: string;
    text?: string;
    mode?: string;
    image?: { mime?: string; data?: string };
  };
  const text = body.text?.trim() ?? "";
  if (!body.sessionId || !text) return Response.json({ error: "Mensagem vazia" }, { status: 400 });
  if (text.length > 20000) return Response.json({ error: "Mensagem longa demais" }, { status: 400 });

  const runId = id("run");
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const emit = (event: string, data: unknown) => {
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      };
      emit("run", { runId });
      try {
        await runAgent({
          viewer,
          sessionId: body.sessionId!,
          runId,
          text,
          mode: body.mode || "auto",
          image: body.image?.data && body.image.mime ? { mime: body.image.mime, data: body.image.data } : undefined,
          emit,
        });
      } catch (error) {
        emit("error", { message: error instanceof Error ? error.message : "Falha ao responder" });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "private, no-store",
      connection: "keep-alive",
    },
  });
}
