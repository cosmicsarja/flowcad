import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import {
  ArrowRight,
  MessagesSquare,
  ShieldCheck,
  Workflow,
  Factory,
  CircuitBoard,
  Plus,
  FolderOpen,
  Trash2,
  Clock,
  Cpu,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Logo } from "@/components/flowcad/Logo";
import { ThemeToggle } from "@/components/flowcad/ThemeToggle";
import { AccountMenu } from "@/components/flowcad/AccountMenu";
import { useAuth } from "@/lib/auth-context";
import { PcbIsometricPreview, shortProjectName } from "@/components/flowcad/PcbIsometricPreview";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { StatusBadge } from "@/components/flowcad/StatusBadge";
import { samplePrompt } from "@/lib/flowcad-data";
import {
  resetDesign,
  queuePrompt,
  listSavedProjects,
  deleteSavedProject,
  fmtINR,
  type ProjectSummary,
} from "@/lib/design-store";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "FlowCAD — Prompt-to-PCB AI Design Platform" },
      {
        name: "description",
        content:
          "FlowCAD turns a plain-language description into a verified schematic, PCB layout, 3D model and manufacturing files.",
      },
      { property: "og:title", content: "FlowCAD — Prompt-to-PCB AI Design Platform" },
      {
        property: "og:description",
        content:
          "Describe an electronic system. FlowCAD designs the schematic, PCB, verification report and Gerbers.",
      },
    ],
  }),
  component: Landing,
});

const features = [
  {
    icon: MessagesSquare,
    title: "Conversational Design",
    body: "Iterate in natural language — 'move USB-C to the left edge' re-places, re-routes and re-verifies the board.",
  },
  {
    icon: ShieldCheck,
    title: "Verification-Aware AI",
    body: "ERC, DRC, power integrity and manufacturability checks run inside the loop, not after it.",
  },
  {
    icon: Workflow,
    title: "Multi-Agent Pipeline",
    body: "Specialised agents for architecture, part selection, placement and routing hand off with traceable reasoning.",
  },
  {
    icon: Factory,
    title: "Manufacturing-Ready",
    body: "Gerber X2, drill files, pick-and-place, LCSC-matched BOM and a design report on export.",
  },
];

const pipeline = ["Prompt", "Architecture", "Schematic", "PCB", "Verification", "3D", "Export"];

function statusTone(status: string): "PASS" | "WARNING" | "FAIL" | "RUNNING" | "IDLE" {
  const s = status.toLowerCase();
  if (s === "done") return "PASS";
  if (s === "generating") return "RUNNING";
  if (s === "failed") return "FAIL";
  return "IDLE";
}

function relativeTime(iso: string) {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

const NAV_ITEMS = [
  { id: "projects", label: "Projects" },
  { id: "pipeline", label: "Pipeline" },
  { id: "features", label: "Features" },
  { id: "examples", label: "Examples" },
] as const;

type SectionId = (typeof NAV_ITEMS)[number]["id"];

function Landing() {
  const [prompt, setPrompt] = useState("");
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [loadingProjects, setLoadingProjects] = useState(true);
  const [activeSection, setActiveSection] = useState<SectionId | null>(null);
  const [highlightedSection, setHighlightedSection] = useState<SectionId | null>(null);
  const [pendingDelete, setPendingDelete] = useState<ProjectSummary | null>(null);
  const [deleting, setDeleting] = useState(false);
  const { user, loading: authLoading } = useAuth();
  const navigate = useNavigate();

  const scrollToSection = (id: SectionId, updateHash = true) => {
    const el = document.getElementById(id);
    if (!el) return;
    const header = document.querySelector("header");
    const headerH = header ? header.getBoundingClientRect().height : 64;
    const targetTop = Math.max(0, el.getBoundingClientRect().top + window.scrollY - headerH - 8);
    window.scrollTo({ top: targetTop, behavior: "smooth" });
    setActiveSection(id);
    setHighlightedSection(id);
    if (updateHash) {
      window.history.replaceState(null, "", `#${id}`);
    }
    window.setTimeout(() => {
      setHighlightedSection((curr) => (curr === id ? null : curr));
    }, 1100);
  };

  useEffect(() => {
    if (authLoading) return;
    let active = true;
    setLoadingProjects(true);
    void listSavedProjects(12).then((rows) => {
      if (!active) return;
      setProjects(rows);
      setLoadingProjects(false);
    });
    return () => {
      active = false;
    };
  }, [authLoading, user?.id]);

  // Scroll to hash on direct load (e.g. /#features) and track active nav item on scroll
  useEffect(() => {
    const initialHash = window.location.hash.replace(/^#/, "") as SectionId;
    if (NAV_ITEMS.some((item) => item.id === initialHash)) {
      const t = window.setTimeout(() => scrollToSection(initialHash, false), 120);
      return () => window.clearTimeout(t);
    }
    return undefined;
  }, []);

  useEffect(() => {
    const onScroll = () => {
      const headerOffset = 96;
      const scrollPos = window.scrollY + headerOffset;
      let current: SectionId | null = null;
      for (const item of NAV_ITEMS) {
        const el = document.getElementById(item.id);
        if (el && el.offsetTop <= scrollPos) {
          current = item.id;
        }
      }
      // Also mark last visible section active when scrolled to bottom
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 24) {
        current = "examples";
      }
      setActiveSection(current);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  function startNewProject(promptText: string) {
    const trimmed = promptText.trim();
    if (!trimmed) return;
    const id = crypto.randomUUID();
    resetDesign();
    queuePrompt(trimmed);
    void navigate({ to: "/project/$id", params: { id } });
  }

  function openBlankProject() {
    const id = crypto.randomUUID();
    resetDesign();
    void navigate({ to: "/project/$id", params: { id } });
  }

  async function confirmDelete() {
    if (!pendingDelete) return;
    const targetId = pendingDelete.id;
    setDeleting(true);
    setProjects((prev) => prev.filter((p) => p.id !== targetId));
    try {
      await deleteSavedProject(targetId);
    } finally {
      setDeleting(false);
      setPendingDelete(null);
    }
  }

  return (
    <div className="min-h-screen bg-background">
      <header className="glass-header sticky top-0 z-50">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-4 px-4 sm:gap-6 sm:px-6">
          <Logo />
          <nav className="hidden items-center gap-1 md:flex" aria-label="Primary">
            {NAV_ITEMS.map((item) => {
              const isActive = activeSection === item.id;
              return (
                <a
                  key={item.id}
                  href={`#${item.id}`}
                  aria-current={isActive ? "true" : undefined}
                  onClick={(e) => {
                    e.preventDefault();
                    scrollToSection(item.id);
                  }}
                  className={cn(
                    "cursor-pointer rounded-lg px-3 py-1.5 font-mono text-[12px] font-medium tracking-wider uppercase transition-colors",
                    isActive
                      ? "bg-primary/12 text-primary"
                      : "text-foreground/75 hover:bg-muted/50 hover:text-primary",
                  )}
                >
                  {item.label}
                </a>
              );
            })}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <ThemeToggle />
            <AccountMenu />
            <Button size="sm" className="text-[13px] font-medium" onClick={openBlankProject}>
              <Plus className="size-4" /> New Project
            </Button>
          </div>
        </div>
        <nav
          aria-label="Primary mobile"
          className="no-scrollbar flex items-center gap-1 overflow-x-auto border-t border-border/60 px-4 py-1.5 md:hidden"
        >
          {NAV_ITEMS.map((item) => {
            const isActive = activeSection === item.id;
            return (
              <a
                key={item.id}
                href={`#${item.id}`}
                aria-current={isActive ? "true" : undefined}
                onClick={(e) => {
                  e.preventDefault();
                  scrollToSection(item.id);
                }}
                className={cn(
                  "shrink-0 rounded-md px-2.5 py-1 font-mono text-[11px] font-medium tracking-wider uppercase transition-colors",
                  isActive ? "bg-primary/12 text-primary" : "text-foreground/75 hover:text-primary",
                )}
              >
                {item.label}
              </a>
            );
          })}
        </nav>
      </header>

      <main>
        <section className="relative overflow-hidden border-b border-border">
          <div className="cad-grid-fine absolute inset-0 opacity-50" />
          <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-teal/50 to-transparent" />
          <div className="relative mx-auto max-w-4xl px-4 py-14 text-center sm:px-6 sm:py-24">
            <span className="inline-flex items-center gap-2 rounded-full border border-teal/30 bg-teal/8 px-3 py-1 font-mono text-[10px] tracking-widest text-teal uppercase">
              <CircuitBoard className="size-3" /> EDA · rev 0.9 preview
            </span>
            <h1 className="mt-6 text-3xl font-semibold tracking-tight text-balance sm:text-5xl md:text-6xl">
              Describe it. <span className="text-gradient-teal">FlowCAD designs it.</span>
            </h1>
            <p className="mx-auto mt-5 max-w-xl text-[15px] leading-relaxed text-muted-foreground">
              A prompt-to-PCB platform that reasons like a hardware engineer — from requirements to
              Gerbers, with verification in every loop.
            </p>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                startNewProject(prompt);
              }}
              className="glass-panel mx-auto mt-9 max-w-2xl rounded-2xl p-2 glow-ring"
            >
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <div className="flex flex-1 items-center gap-2">
                  <span className="pl-2 font-mono text-[13px] text-teal sm:pl-3" aria-hidden="true">
                    ›
                  </span>
                  <input
                    id="prompt-input"
                    aria-label="Describe the PCB you want to design"
                    value={prompt}
                    onChange={(e) => setPrompt(e.target.value)}
                    placeholder={samplePrompt}
                    className="h-11 min-w-0 flex-1 bg-transparent font-mono text-[13px] outline-none placeholder:text-muted-foreground"
                  />
                </div>
                <Button type="submit" className="h-9 w-full shrink-0 text-[12px] sm:w-auto">
                  Generate design <ArrowRight className="size-3.5" />
                </Button>
              </div>
            </form>
            <p className="mt-3 font-mono text-[11px] tracking-wider text-muted-foreground uppercase">
              Prompt → Schematic → PCB → Verification → 3D → Export
            </p>
          </div>
        </section>

        <section
          id="projects"
          className={cn(
            "scroll-mt-20 border-b border-border transition-colors duration-500",
            highlightedSection === "projects" && "bg-primary/6",
          )}
        >
          <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <FolderOpen className="size-4 text-teal" />
                <h2 className="text-[15px] font-medium">Recent Projects</h2>
                <span className="font-mono text-[11px] text-muted-foreground">
                  {loadingProjects ? "loading…" : `${projects.length} saved`}
                </span>
              </div>
              <Button variant="secondary" size="sm" onClick={openBlankProject}>
                <Plus className="size-3.5" /> Blank Workspace
              </Button>
            </div>

            {loadingProjects ? (
              <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {[0, 1, 2].map((i) => (
                  <div
                    key={i}
                    className="h-32 animate-pulse rounded-xl border border-border bg-panel p-4"
                  />
                ))}
              </div>
            ) : projects.length === 0 ? (
              <div className="mt-5 rounded-xl border border-dashed border-border bg-panel/60 px-6 py-10 text-center">
                <p className="text-[13px] font-medium text-foreground">No saved projects yet</p>
                <p className="mt-1 text-[12px] text-muted-foreground">
                  Enter a prompt above or launch the example below — your designs save automatically
                  to Supabase.
                </p>
              </div>
            ) : (
              <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {projects.map((p) => (
                  <article
                    key={p.id}
                    className="glass-panel group flex flex-col overflow-hidden rounded-2xl p-3.5 transition-all hover:border-primary/80 hover:shadow-md"
                  >
                    <Link
                      to="/project/$id"
                      params={{ id: p.id }}
                      className="mb-3 block focus-visible:outline-none"
                      aria-label={`Open ${p.name || p.title || "Untitled PCB"}`}
                    >
                      <PcbIsometricPreview project={p} />
                    </Link>
                    <div className="flex items-start justify-between gap-2 px-1">
                      <div className="min-w-0 flex-1">
                        <h3 className="truncate text-[14.5px] font-semibold text-foreground">
                          {shortProjectName(p)}
                        </h3>
                        <p className="mt-1 line-clamp-2 font-mono text-[12px] text-muted-foreground">
                          {p.prompt || "Empty workspace"}
                        </p>
                      </div>
                      <StatusBadge status={statusTone(p.status)} className="shrink-0" />
                    </div>
                    <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 px-1 font-mono text-[11px] text-muted-foreground">
                      <span className="inline-flex items-center gap-1">
                        <Cpu className="size-3" />
                        {p.part_count} parts
                      </span>
                      <span>
                        {p.board_width_mm.toFixed(0)}×{p.board_height_mm.toFixed(0)} mm · {p.layers}
                        L
                      </span>
                      {p.bom_total_usd > 0 && (
                        <span className="text-teal">{fmtINR(p.bom_total_usd)}</span>
                      )}
                      {p.confidence_score > 0 && (
                        <span className="text-foreground/80">{p.confidence_score}%</span>
                      )}
                    </div>
                    <div className="mt-3 flex items-center justify-between border-t border-border/70 px-1 pt-3">
                      <span className="inline-flex items-center gap-1 font-mono text-[10px] text-muted-foreground">
                        <Clock className="size-3" />
                        {relativeTime(p.updated_at)}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          aria-label={`Delete ${shortProjectName(p)}`}
                          title="Delete project"
                          onClick={() => setPendingDelete(p)}
                          className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                        <Button size="sm" variant="secondary" asChild>
                          <Link to="/project/$id" params={{ id: p.id }}>
                            Open <ArrowRight className="size-3" />
                          </Link>
                        </Button>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
        </section>

        <section
          id="pipeline"
          className={cn(
            "scroll-mt-20 border-b border-border transition-colors duration-500",
            highlightedSection === "pipeline" && "bg-primary/6",
          )}
        >
          <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6">
            <p className="label-mono text-center">The pipeline</p>
            <div className="mt-7 flex flex-wrap items-center justify-center gap-2">
              {pipeline.map((p, i) => (
                <div key={p} className="flex items-center gap-2">
                  <div className="rounded-md border border-border bg-panel px-3.5 py-2 font-mono text-[11px] tracking-wide transition-colors hover:border-teal/60 hover:text-teal">
                    <span className="mr-2 text-[10px] text-muted-foreground">
                      {String(i + 1).padStart(2, "0")}
                    </span>
                    {p}
                  </div>
                  {i < pipeline.length - 1 && (
                    <span className="hidden h-px w-6 bg-gradient-to-r from-teal/60 to-primary/40 sm:block" />
                  )}
                </div>
              ))}
            </div>
          </div>
        </section>

        <section
          id="features"
          className={cn(
            "mx-auto max-w-6xl scroll-mt-20 rounded-2xl px-4 py-16 transition-colors duration-500 sm:px-6",
            highlightedSection === "features" && "bg-primary/6",
          )}
        >
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            {features.map((f) => (
              <article
                key={f.title}
                className="glass-panel group rounded-2xl p-5 transition-all hover:border-primary/70"
              >
                <f.icon className="size-5 text-teal" />
                <h2 className="mt-4 text-[14px] font-medium">{f.title}</h2>
                <p className="mt-2 text-[12px] leading-relaxed text-muted-foreground">{f.body}</p>
              </article>
            ))}
          </div>
        </section>

        <section
          id="examples"
          className={cn(
            "scroll-mt-20 border-t border-border transition-colors duration-500",
            highlightedSection === "examples" && "bg-primary/6",
          )}
        >
          <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-4 px-4 py-10 sm:px-6">
            <div>
              <p className="text-[15px] font-medium">Start with an example prompt</p>
              <p className="mt-1 font-mono text-[11px] text-muted-foreground">
                ESP32 irrigation controller · LED blinker · BME280 weather station
              </p>
            </div>
            <Button
              size="sm"
              className="ml-auto"
              onClick={() =>
                startNewProject(
                  "Design an ESP32-based smart irrigation controller with soil moisture sensor, DHT22 temp/humidity sensor, 12V relay driver, USB-C 5V power, and 3.3V LDO regulator.",
                )
              }
            >
              Launch example <ArrowRight className="size-3.5" />
            </Button>
          </div>
        </section>
      </main>

      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-6 sm:px-6">
          <Logo />
          <span className="font-mono text-[11px] tracking-wider text-muted-foreground uppercase">
            © 2026 FlowCAD · build 0.9.2-rc
          </span>
        </div>
      </footer>

      <AlertDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open && !deleting) setPendingDelete(null);
        }}
      >
        <AlertDialogContent className="glass-panel max-w-md rounded-2xl border-destructive/35">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-[16px] font-semibold text-foreground">
              Delete project permanently?
            </AlertDialogTitle>
            <AlertDialogDescription className="text-[13px] text-muted-foreground">
              {pendingDelete ? (
                <>
                  This will permanently delete{" "}
                  <span className="font-semibold text-foreground">
                    {shortProjectName(pendingDelete)}
                  </span>{" "}
                  along with its schematic, PCB layout, 3D model, and saved files. This action
                  cannot be undone.
                </>
              ) : null}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="mt-2 gap-2">
            <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={deleting}
              onClick={(e) => {
                e.preventDefault();
                void confirmDelete();
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleting ? "Deleting…" : "Delete Permanently"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
