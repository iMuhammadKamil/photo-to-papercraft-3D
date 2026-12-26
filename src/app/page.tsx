import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowRight,
  Box,
  Camera,
  Check,
  Download,
  GraduationCap,
  Layers,
  Printer,
  Sparkles,
} from "lucide-react";
import { ThemeToggle } from "@/components/ThemeToggle";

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
    body: "Upload any clear photo. Gemini vision decomposes your subject into clean geometric modules and builds a watertight low-poly 3D mesh.",
  },
  {
    icon: Layers,
    title: "Interactive 3D workbench",
    body: "Rotate, zoom, pan, explode, fold/unfold, hide or isolate individual A–J parts, and inspect every glued connection before printing.",
  },
  {
    icon: GraduationCap,
    title: "Educational part guides",
    body: "Every part includes its name, function, material, connections, and educational facts — tailored for kids, classrooms, and adult makers.",
  },
  {
    icon: Box,
    title: "GLB, OBJ and STL exports",
    body: "Export production-ready meshes in GLB for web/AR, OBJ for 3D software, and STL for 3D printing straight from your saved project.",
  },
  {
    icon: Printer,
    title: "Print-ready A4 PDF sheets",
    body: "Solid cut lines, dashed mountain/valley fold lines, dotted glue tabs, and lettered labels laid out with exact A4 margins.",
  },
  {
    icon: Download,
    title: "Step-by-step assembly guide",
    body: "Follow a structured assembly sequence referencing the exact part codes on your printed sheets from first fold to final sculpture.",
  },
];

const STEPS = [
  {
    title: "Upload a photo",
    body: "Drop a JPEG, PNG or WebP up to 10 MB. Real file-signature validation keeps uploads clean and safe.",
  },
  {
    title: "Pick a quality level",
    body: "Choose Simple, Standard, or Detailed depending on how many facets and parts you want to fold.",
  },
  {
    title: "9-stage AI pipeline",
    body: "Watch live progress through vision analysis, educational guide generation, 3D sculpting, unfolding, and PDF layout.",
  },
  {
    title: "Inspect, export & build",
    body: "Explore the interactive 3D workbench, export GLB/OBJ/STL, print the A4 sheets, and assemble your model.",
  },
];

const EXAMPLES = [
  { name: "Pembroke Corgi", parts: 7, sheets: 3, difficulty: "Intermediate", tag: "Animal" },
  { name: "Woodland Fox", parts: 6, sheets: 2, difficulty: "Beginner", tag: "Wildlife" },
  { name: "Origami Tabby Cat", parts: 6, sheets: 2, difficulty: "Beginner", tag: "Pet" },
];

const FAQS = [
  {
    q: "What do I get with a free account?",
    a: "Five successful 3D generations per month and up to five saved projects with private artifact storage, plus full GLB, OBJ, STL and printable A4 PDF exports.",
  },
  {
    q: "Can I test Kami without creating an account?",
    a: "Yes — open the 3D Studio demo right away, start a 1-generation guest session, or use the shared public demo account on the Sign In page.",
  },
  {
    q: "Are my uploaded photos and projects private?",
    a: "Yes. Every user's uploads and generated files are stored in private cloud storage and served only through short-lived signed URLs scoped to your account.",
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
    <div className="flex min-h-dvh flex-col bg-[var(--kami-paper)] text-[var(--kami-ink)]">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }}
      />
      <a href="#main" className="kami-skip-link">
        Skip to main content
      </a>

      {/* Top Navigation */}
      <header className="sticky top-0 z-40 border-b border-[var(--kami-border)] bg-[color-mix(in_srgb,var(--kami-paper)_90%,transparent)] backdrop-blur">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6">
          <Link href="/" className="inline-flex items-center gap-2.5 kami-focus rounded-md">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#252525] dark:bg-[#d0f701]">
              <svg width="18" height="18" viewBox="0 0 32 32" aria-hidden="true">
                <path d="M6 12 16 4l10 8v10l-10 6-10-6z" className="fill-[#d0f701] dark:fill-[#252525]" />
                <path d="M16 4v10m0 0 10-2m-10 2L6 12m10 2v14" className="stroke-[#252525] dark:stroke-[#d0f701]" strokeWidth="1.8" fill="none" />
              </svg>
            </span>
            <span className="text-sm font-extrabold tracking-tight">
              Kami <span className="font-semibold text-[var(--kami-muted)]">Studio</span>
            </span>
          </Link>

          <nav aria-label="Landing navigation" className="hidden items-center gap-6 text-sm font-semibold text-[var(--kami-muted)] md:flex">
            <a href="#features" className="hover:text-[var(--kami-ink)] kami-focus">Features</a>
            <a href="#how-it-works" className="hover:text-[var(--kami-ink)] kami-focus">How it works</a>
            <a href="#examples" className="hover:text-[var(--kami-ink)] kami-focus">Examples</a>
            <a href="#pricing" className="hover:text-[var(--kami-ink)] kami-focus">Free Plan</a>
          </nav>

          <div className="flex items-center gap-2">
            <ThemeToggle />
            <Link
              href="/login"
              className="rounded-lg px-3 py-2 text-sm font-semibold text-[var(--kami-ink)] hover:bg-[var(--kami-surface-2)] kami-focus"
            >
              Sign in
            </Link>
            <Link
              href="/register"
              className="rounded-lg bg-[#d0f701] px-3.5 py-2 text-sm font-bold text-[#252525] transition-all hover:brightness-95 kami-focus"
            >
              Start free
            </Link>
          </div>
        </div>
      </header>

      {/* Hero */}
      <section id="main" className="relative overflow-hidden border-b border-[var(--kami-border)]">
        <div className="mx-auto max-w-7xl px-4 pb-16 pt-10 sm:px-6 sm:pt-16">
          <div className="rounded-3xl bg-[#252525] px-6 py-14 text-[#f5f5f5] shadow-xl sm:px-12 sm:py-20">
            <div className="mx-auto max-w-3xl text-center">
              <p className="mb-5 inline-flex items-center gap-2 rounded-full border border-[#3a3a3a] bg-[#2e2e2e] px-3.5 py-1 text-xs font-bold uppercase tracking-wider text-[#d0f701]">
                <Sparkles size={13} aria-hidden="true" />
                AI 3D Papercraft Engineering
              </p>
              <h1 className="text-balance text-4xl font-extrabold leading-[1.08] tracking-tight sm:text-5xl md:text-6xl">
                Turn any photo into a{" "}
                <span className="text-[#d0f701]">buildable 3D paper sculpture</span>
              </h1>
              <p className="mx-auto mt-6 max-w-2xl text-pretty text-base text-[#c4c4c4] sm:text-lg">
                Kami decomposes your photo into lettered low-poly parts, builds an interactive 3D
                model you can explode and unfold, and exports print-ready A4 cut-and-fold PDFs.
              </p>

              <div className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
                <Link
                  href="/register"
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#d0f701] px-6 py-3.5 text-sm font-extrabold text-[#252525] transition-transform hover:scale-[1.02] sm:w-auto kami-focus"
                >
                  Create free account
                  <ArrowRight size={17} aria-hidden="true" />
                </Link>
                <Link
                  href="/studio"
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-[#444444] bg-[#2f2f2f] px-6 py-3.5 text-sm font-bold text-[#f5f5f5] transition-colors hover:bg-[#3a3a3a] sm:w-auto kami-focus"
                >
                  Launch 3D Studio Demo
                </Link>
                <Link
                  href="/login"
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3.5 text-sm font-semibold text-[#d0f701] hover:underline sm:w-auto kami-focus"
                >
                  Try Public Demo Login
                </Link>
              </div>
              <p className="mt-4 text-xs text-[#929292]">
                Free plan included · 5 generations/month · 5 saved projects · No credit card required
              </p>
            </div>
          </div>

          {/* Example papercraft models */}
          <div id="examples" className="mt-10 grid grid-cols-1 gap-4 sm:grid-cols-3">
            {EXAMPLES.map((sample) => (
              <Link
                key={sample.name}
                href="/studio"
                className="kami-card group flex items-center justify-between gap-4 p-5 transition-all hover:border-[#252525] dark:hover:border-[#d0f701] kami-focus"
              >
                <div className="flex items-center gap-4">
                  <span
                    aria-hidden="true"
                    className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#252525] text-[#d0f701]"
                  >
                    <Box size={22} />
                  </span>
                  <div>
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--kami-muted)]">
                      {sample.tag}
                    </span>
                    <span className="block text-sm font-extrabold">{sample.name}</span>
                    <span className="block text-xs text-[var(--kami-muted)]">
                      {sample.parts} parts · {sample.sheets} A4 sheets · {sample.difficulty}
                    </span>
                  </div>
                </div>
                <ArrowRight
                  size={16}
                  aria-hidden="true"
                  className="shrink-0 text-[var(--kami-muted)] transition-transform group-hover:translate-x-1 group-hover:text-[var(--kami-ink)]"
                />
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* Features */}
      <section id="features" className="border-b border-[var(--kami-border)] py-16 sm:py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="mx-auto max-w-2xl text-center">
            <p className="text-xs font-bold uppercase tracking-widest text-[var(--kami-muted)]">
              Capabilities
            </p>
            <h2 className="mt-2 text-3xl font-extrabold tracking-tight sm:text-4xl">
              Everything from a single photo
            </h2>
            <p className="mt-3 text-[var(--kami-muted)]">
              Vision analysis, 3D geometry, educational part notes, and printable templates in one workflow.
            </p>
          </div>
          <div className="mt-12 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map(({ icon: Icon, title, body }) => (
              <article key={title} className="kami-card p-6">
                <span
                  aria-hidden="true"
                  className="mb-4 inline-flex h-10 w-10 items-center justify-center rounded-lg bg-[#252525] text-[#d0f701]"
                >
                  <Icon size={20} />
                </span>
                <h3 className="text-base font-extrabold">{title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-[var(--kami-muted)]">{body}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* How it works */}
      <section id="how-it-works" className="border-b border-[var(--kami-border)] py-16 sm:py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="mx-auto max-w-2xl text-center">
            <p className="text-xs font-bold uppercase tracking-widest text-[var(--kami-muted)]">
              Workflow
            </p>
            <h2 className="mt-2 text-3xl font-extrabold tracking-tight sm:text-4xl">
              How it works
            </h2>
            <p className="mt-3 text-[var(--kami-muted)]">
              From photograph to physical cardstock sculpture in four clear steps.
            </p>
          </div>
          <ol className="mt-12 grid grid-cols-1 gap-5 md:grid-cols-4">
            {STEPS.map((step, index) => (
              <li key={step.title} className="kami-card relative p-6">
                <span
                  aria-hidden="true"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[#d0f701] text-xs font-extrabold text-[#252525]"
                >
                  0{index + 1}
                </span>
                <h3 className="mt-4 text-base font-extrabold">{step.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-[var(--kami-muted)]">{step.body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* Pricing / Free Plan */}
      <section id="pricing" className="border-b border-[var(--kami-border)] py-16 sm:py-20">
        <div className="mx-auto max-w-5xl px-4 sm:px-6">
          <div className="mx-auto max-w-2xl text-center">
            <p className="text-xs font-bold uppercase tracking-widest text-[var(--kami-muted)]">
              Transparent Free Access
            </p>
            <h2 className="mt-2 text-3xl font-extrabold tracking-tight sm:text-4xl">
              Start building for $0
            </h2>
            <p className="mt-3 text-[var(--kami-muted)]">
              Try instantly as a guest or create a free account to save and export your models.
            </p>
          </div>

          <div className="mt-10 grid grid-cols-1 gap-6 md:grid-cols-2">
            <div className="kami-card flex flex-col justify-between p-7">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-[var(--kami-muted)]">
                  Guest &amp; Public Demo
                </p>
                <p className="mt-2 text-3xl font-extrabold">$0</p>
                <p className="mt-1 text-sm text-[var(--kami-muted)]">No account required</p>
                <ul className="mt-6 space-y-2.5 text-sm text-[var(--kami-muted)]">
                  {[
                    "Interactive 3D Studio with preset models",
                    "1 free guest photo-to-3D generation",
                    "Exploded view, fold animation & part inspector",
                    "Shared demo account available on Sign In",
                  ].map((item) => (
                    <li key={item} className="flex items-start gap-2">
                      <Check size={16} className="mt-0.5 shrink-0 text-[var(--kami-ink)]" aria-hidden="true" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <Link
                href="/studio"
                className="mt-8 inline-flex w-full items-center justify-center rounded-xl border border-[var(--kami-border)] bg-[var(--kami-surface-2)] px-4 py-3 text-sm font-bold text-[var(--kami-ink)] hover:bg-[var(--kami-surface-3)] kami-focus"
              >
                Open 3D Studio Demo
              </Link>
            </div>

            <div className="flex flex-col justify-between rounded-2xl bg-[#252525] p-7 text-[#f5f5f5] shadow-lg ring-2 ring-[#d0f701]">
              <div>
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold uppercase tracking-wider text-[#d0f701]">
                    Free Creator Account
                  </p>
                  <span className="rounded-full bg-[#d0f701] px-2.5 py-0.5 text-[11px] font-extrabold text-[#252525]">
                    Recommended
                  </span>
                </div>
                <p className="mt-2 text-3xl font-extrabold">
                  $0 <span className="text-sm font-medium text-[#929292]">/ month</span>
                </p>
                <p className="mt-1 text-sm text-[#929292]">Private storage &amp; full exports</p>
                <ul className="mt-6 space-y-2.5 text-sm text-[#d4d4d4]">
                  {[
                    "5 AI 3D generations every month",
                    "Up to 5 saved private projects",
                    "Full GLB, OBJ, STL & printable A4 PDF downloads",
                    "Educational A–J part breakdown & assembly guide",
                    "Light, Dark & System themes synced to account",
                  ].map((item) => (
                    <li key={item} className="flex items-start gap-2">
                      <Check size={16} className="mt-0.5 shrink-0 text-[#d0f701]" aria-hidden="true" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <Link
                href="/register"
                className="mt-8 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#d0f701] px-4 py-3 text-sm font-extrabold text-[#252525] hover:brightness-95 kami-focus"
              >
                Create free account
                <ArrowRight size={16} aria-hidden="true" />
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section className="py-16 sm:py-20">
        <div className="mx-auto max-w-3xl px-4 sm:px-6">
          <h2 className="text-center text-3xl font-extrabold tracking-tight">Questions, answered</h2>
          <div className="mt-10 space-y-3">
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

      <footer className="border-t border-[var(--kami-border)] py-8">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-3 px-4 text-xs text-[var(--kami-muted)] sm:flex-row sm:px-6">
          <p>Kami 3D Papercraft Studio — turn photos into buildable paper art.</p>
          <div className="flex items-center gap-5">
            <Link href="/studio" className="hover:text-[var(--kami-ink)] kami-focus">3D Studio</Link>
            <Link href="/login" className="hover:text-[var(--kami-ink)] kami-focus">Sign in</Link>
            <Link href="/register" className="hover:text-[var(--kami-ink)] kami-focus">Register</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
