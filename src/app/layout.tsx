import type { Metadata } from "next";
import "./globals.css";
import { ThemeProvider, themeInitScript } from "@/components/theme/ThemeProvider";
import { SessionProvider } from "@/components/session/SessionProvider";

export const metadata: Metadata = {
  metadataBase: new URL(
    process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000"
  ),
  title: {
    default: "Foldify — Turn Any Photo Into 3D Papercraft.",
    template: "%s · Foldify",
  },
  description:
    "Turn any photo into a buildable 3D papercraft model with interactive folding, GLB/OBJ/STL exports, and print-ready A4 PDFs.",
  keywords: [
    "Foldify",
    "papercraft",
    "3D model from photo",
    "papercraft PDF",
    "low-poly",
    "AI 3D generation",
    "paper craft sheets",
  ],
  openGraph: {
    type: "website",
    siteName: "Foldify",
    title: "Foldify — Turn Any Photo Into 3D Papercraft.",
    description:
      "Turn any photo into an interactive 3D papercraft model with print-ready A4 sheets.",
  },
  twitter: {
    card: "summary_large_image",
    title: "Foldify — Turn Any Photo Into 3D Papercraft.",
    description:
      "Turn any photo into an interactive 3D papercraft model with print-ready A4 sheets.",
  },
  robots: { index: true, follow: true },
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="min-h-dvh bg-[var(--kami-paper)] font-sans text-[var(--kami-ink)]">
        <ThemeProvider>
          <SessionProvider>{children}</SessionProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
