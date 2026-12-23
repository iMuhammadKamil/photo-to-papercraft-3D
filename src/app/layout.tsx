import type { Metadata } from "next";
import "./globals.css";
import { ThemeProvider, themeInitScript } from "@/components/theme/ThemeProvider";
import { SessionProvider } from "@/components/session/SessionProvider";

export const metadata: Metadata = {
  metadataBase: new URL(
    process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000"
  ),
  title: {
    default: "Kami 3D Papercraft Studio — Turn Photos into Buildable Paper Art",
    template: "%s · Kami 3D Papercraft Studio",
  },
  description:
    "Upload a photo and Kami's AI turns it into a low-poly 3D papercraft model: interactive exploded views, educational part information, GLB/OBJ/STL exports and print-ready A4 cut-and-fold sheets.",
  keywords: [
    "papercraft",
    "3D model from photo",
    "papercraft PDF",
    "low-poly",
    "AI 3D generation",
    "paper craft sheets",
  ],
  openGraph: {
    type: "website",
    siteName: "Kami 3D Papercraft Studio",
    title: "Kami 3D Papercraft Studio",
    description:
      "Turn your photos into interactive 3D papercraft models with print-ready A4 sheets and educational part guides.",
  },
  twitter: {
    card: "summary_large_image",
    title: "Kami 3D Papercraft Studio",
    description:
      "Turn your photos into interactive 3D papercraft models with print-ready A4 sheets.",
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
