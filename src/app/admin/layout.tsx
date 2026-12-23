import type { Metadata } from "next";

// Admin console: render per-request, never prerender.
export const instant = false;

export const metadata: Metadata = {
  title: "Admin console",
  robots: { index: false, follow: false },
};

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return children;
}
