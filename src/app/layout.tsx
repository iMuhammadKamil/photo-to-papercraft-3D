import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Kami 3D Papercraft Studio",
  description:
    "Transform photos into low-poly 3D papercraft models with interactive fold animations and printable cut-and-fold net sheets.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="h-full overflow-hidden bg-[#FAF8F5] text-neutral-900 font-sans selection:bg-neutral-900/10 selection:text-neutral-900">
        {children}
      </body>
    </html>
  );
}
