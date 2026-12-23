// Dynamic job route: render per-request, never prerender (per-user data,
// client hooks and SSE streaming).
export const instant = false;

export default function GenerationJobLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
