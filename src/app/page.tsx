import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Box, Camera, Download, GraduationCap, Layers, Printer } from "lucide-react";

export const metadata: Metadata = {
  title: "Kami 3D Papercraft Studio — Turn Photos into Buildable Paper Art",
  description:
    "Upload a photo and Kami's AI builds a low-poly 3D papercraft model: interactive exploded views, educational part guides, GLB/OBJ/STL exports and print-ready A4 cut-and-fold sheets.",
  alternates: { canonical: "/" },
};

const FEATURES = [
  {
    icon: Camera,
    title: "Photo to 3D, automatically",
    body: "Upload a photo and Gemini vision analysis decomposes your subject into clean geometric modules — then Meshy or Tripo image-to-3D providers sculpt the full low-poly mesh with automatic failover.",
  },
  {
    icon: Layers,
    title: "Interactive 3D workbench",
    body: "Rotate, zoom and inspect the real generated artifact. Slide between assembled and exploded views, move individual parts, hide and restore them, and highlight glued connections.",
  },
  {
    icon: GraduationCap,
    title: "Educational part guides",
    body: "Every part explains its function, material, connections and interesting facts — dynamically generated for any subject, from animals to vehicles to buildings.",
  },
  {
    icon: Box,
    title: "GLB, OBJ and STL exports",
    body: "Download your model in the formats that matter: GLB for web and AR, OBJ for CAD pipelines, STL for 3D printing — all straight from the generated artifact.",
  },
  {
    icon: Printer,
    title: "Print-ready A4 sheets",
    body: "Solid cutting lines, dashed fold lines, dotted glue tabs, part labels and a legend — proper A4 sheets with correct proportions and margins, ready for cardstock.",
  },
  {
    icon: Download,
    title: "Assembly guide included",
    body: "A step-by-step PDF guide walks you from flat sheets to the finished sculpture, referencing the exact part codes on your printed pages.",
  },
];

const STEPS = [
  {
    title: "Upload a photo",
    body: "JPEG, PNG or WebP up to 10 MB. Kami validates the real file signature — not just the extension — before anything else happens.",
  },
  {
    title: "Choose your quality",
    body: "Simple, Standard or Detailed — the AI decomposes your subject into 4 to 7 parts and the pipeline sculpts each one.",
  },
  {
    title: "Watch it build",
    body: "A 9-stage pipeline runs with live progress: analysis, 3D generation, geometry processing, papercraft sheets and the assembly guide.",
  },
  {
    title: "Explore, print, build",
    body: "Inspect the model in 3D, export GLB/OBJ/STL, print the A4 sheets and build the real thing with the assembly guide.",
  },
];

const FAQS = [
  {
    q: "What do I get with a free account?",
    a: "Five successful generations per month and up to five saved projects with full artifact storage. Guest sessions can try one demo generation without signing up.",
  },
  {
    q: "Can I really build the paper model?",
    a: "Yes — every generation produces an A4 papercraft PDF with cutting lines, folding lines and glue tabs per part, plus an assembly guide that references the part codes as you glue.",
  },
  {
    q: "What happens to my photos and projects?",
    a: "Uploads and generated artifacts are stored in your private storage with signed, short-lived download links. Projects are private to your account and never exposed to search engines.",
  },
];

export default function LandingPage() {
  const structuredData = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "SoftwareApplication",
        name: "Kami 3D Papercraft Studio",
        applicationCategory: "DesignApplication",
        operatingSystem: "Web",
        offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
        description:
          "Turn photos into low-poly 3D papercraft models with interactive exploded views, exports and print-ready A4 sheets.",
      },
      {
        "@type": "FAQPage",
        mainEntity: FAQS.map((faq) => ({
          "@type": "Question",
          name: faq.q,
          acceptedAnswer: { "@type": "Answer", text: faq.a },
        })),
      },
    ],
  };

  return (
    <div className="flex min-h-dvh flex-col">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }}
      />
      <a href="#main" className="kami-skip-link">
        Skip to main content
      </a>

      {/* Hero */}
      <section id="main" className="relative overflow-hidden">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-[0.35]"
          style={{
            background:
              "radial-gradient(600px 300px at 80% 0%, color-mix(in srgb, var(--kami-vermilion) 20%, transparent), transparent), radial-gradient(500px 300px at 10% 20%, color-mix(in srgb, var(--kami-indigo) 18%, transparent), transparent)",
          }}
        />
        <div className="mx-auto max-w-7xl px-4 pb-16 pt-16 sm:px-6 sm:pt-24">
          <div className="mx-auto max-w-3xl text-center">
            <p className="mb-4 inline-flex items-center gap-2 rounded-full border border-[var(--kami-border)] bg-[var(--kami-surface)] px-3 py-1 text-xs font-semibold text-[var(--kami-muted)]">
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--kami-accent-surface)]" aria-hidden="true" />
              AI-powered papercraft engineering
            </p>
            <h1 className="text-balance text-4xl font-extrabold leading-tight tracking-tight sm:text-5xl md:text-6xl">
              Turn any photo into a{" "}
              <span className="text-[var(--kami-accent-text)]">buildable papercraft sculpture</span>
            </h1>
            <p className="mx-auto mt-5 max-w-2xl text-pretty text-lg text-[var(--kami-muted)]">
              Kami decomposes your subject into low-poly modules, generates the 3D model, and prints
              the exact A4 sheets to build it with scissors and glue — with an interactive workbench
              to explore every part first.
            </p>
            <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <Link
                href="/register"
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[var(--kami-accent-surface)] px-6 py-3.5 text-base font-bold text-white shadow-lg shadow-[color-mix(in_srgb,var(--kami-vermilion)_30%,transparent)] transition-transform hover:scale-[1.02] sm:w-auto kami-focus"
              >
                Start free — 5 models/month
                <ArrowRight size={18} aria-hidden="true" />
              </Link>
              <Link
                href="/studio"
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-[var(--kami-border)] bg-[var(--kami-surface)] px-6 py-3.5 text-base font-bold text-[var(--kami-ink)] transition-colors hover:bg-[var(--kami-surface-2)] sm:w-auto kami-focus"
              >
                Try the studio demo
              </Link>
            </div>
            <p className="mt-3 text-xs text-[var(--kami-muted)]">
              No credit card. Guest demo available without an account.
            </p>
          </div>

          {/* Sample models strip */}
          <div className="mx-auto mt-14 grid max-w-4xl grid-cols-1 gap-4 sm:grid-cols-3">
            {[
              { name: "Corgi", parts: 7, difficulty: "Intermediate", hue: "#e25d3b" },
              { name: "Woodland Fox", parts: 6, difficulty: "Beginner", hue: "#2b5b84" },
              { name: "Tabby Cat", parts: 6, difficulty: "Beginner", hue: "#1a7f4e" },
            ].map((sample) => (
              <Link
                key={sample.name}
                href="/studio"
                className="kami-card group flex items-center gap-4 p-4 transition-transform hover:scale-[1.02] kami-focus"
              >
                <span
                  aria-hidden="true"
                  className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-white"
                  style={{ background: sample.hue }}
                >
                  <Box size={22} />
                </span>
                <span>
                  <span className="block text-sm font-bold">{sample.name}</span>
                  <span className="block text-xs text-[var(--kami-muted)]">
                    {sample.parts} parts · {sample.difficulty}
                  </span>
                </span>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* Features */}
      <section id="features" className="border-t border-[var(--kami-border)] py-16 sm:py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="mx-auto max-w-2xl text-center">
            <h2 className="text-3xl font-extrabold tracking-tight sm:text-4xl">
              Everything from one photo
            </h2>
            <p className="mt-3 text-[var(--kami-muted)]">
              The full pipeline — analysis, sculpting, unfolding, documentation — runs automatically.
            </p>
          </div>
          <div className="mt-12 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map(({ icon: Icon, title, body }) => (
              <article key={title} className="kami-card p-6">
                <span
                  aria-hidden="true"
                  className="mb-4 inline-flex h-10 w-10 items-center justify-center rounded-lg bg-[color-mix(in_srgb,var(--kami-vermilion)_14%,transparent)] text-[var(--kami-accent-text)]"
                >
                  <Icon size={20} />
                </span>
                <h3 className="text-base font-bold">{title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-[var(--kami-muted)]">{body}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* How it works */}
      <section id="how-it-works" className="border-t border-[var(--kami-border)] py-16 sm:py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="mx-auto max-w-2xl text-center">
            <h2 className="text-3xl font-extrabold tracking-tight sm:text-4xl">How it works</h2>
            <p className="mt-3 text-[var(--kami-muted)]">From photo to finished paper sculpture in four steps.</p>
          </div>
          <ol className="mt-12 grid grid-cols-1 gap-5 md:grid-cols-4">
            {STEPS.map((step, index) => (
              <li key={step.title} className="kami-card relative p-6">
                <span
                  aria-hidden="true"
                  className="absolute -top-3 left-6 flex h-7 w-7 items-center justify-center rounded-full bg-[var(--kami-accent-surface)] text-xs font-bold text-white"
                >
                  {index + 1}
                </span>
                <h3 className="mt-2 text-base font-bold">{step.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-[var(--kami-muted)]">{step.body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* FAQ */}
      <section className="border-t border-[var(--kami-border)] py-16 sm:py-20">
        <div className="mx-auto max-w-3xl px-4 sm:px-6">
          <h2 className="text-center text-3xl font-extrabold tracking-tight">Questions, answered</h2>
          <div className="mt-10 space-y-4">
            {FAQS.map((faq) => (
              <details key={faq.q} className="kami-card group p-5">
                <summary className="cursor-pointer list-none text-sm font-bold kami-focus">
                  {faq.q}
                </summary>
                <p className="mt-3 text-sm leading-relaxed text-[var(--kami-muted)]">{faq.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      {/* Final CTA */}
      <section className="border-t border-[var(--kami-border)] py-16">
        <div className="mx-auto max-w-3xl px-4 text-center sm:px-6">
          <h2 className="text-3xl font-extrabold tracking-tight">Ready to build something?</h2>
          <p className="mt-3 text-[var(--kami-muted)]">
            Create a free account or try the studio demo with preset models — no account needed.
          </p>
          <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <Link
              href="/register"
              className="inline-flex items-center gap-2 rounded-xl bg-[var(--kami-accent-surface)] px-6 py-3 text-base font-bold text-white transition-transform hover:scale-[1.02] kami-focus"
            >
              Create free account
              <ArrowRight size={18} aria-hidden="true" />
            </Link>
            <Link
              href="/studio"
              className="inline-flex items-center gap-2 rounded-xl border border-[var(--kami-border)] bg-[var(--kami-surface)] px-6 py-3 text-base font-bold kami-focus"
            >
              Open the studio demo
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
