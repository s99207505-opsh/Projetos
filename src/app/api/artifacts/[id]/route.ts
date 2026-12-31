import { getArtifact } from "@/lib/store";
import { fail, json, requireViewer } from "@/lib/viewer";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const viewer = await requireViewer(request);
  if (viewer instanceof Response) return viewer;
  const { id } = await context.params;
  const artifact = await getArtifact(viewer, id);
  if (!artifact) return fail("Artefato não encontrado", 404);
  return json(artifact);
}
