import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Download, FileCheck2, ArrowLeft, Package, Loader2 } from "lucide-react";
import { Logo } from "@/components/flowcad/Logo";
import { ThemeToggle } from "@/components/flowcad/ThemeToggle";
import { AccountMenu } from "@/components/flowcad/AccountMenu";
import { Button } from "@/components/ui/button";
import { MeterBar, StatusBadge } from "@/components/flowcad/StatusBadge";
import { exportArtifacts } from "@/lib/flowcad-data";
import { bomTotalNow, fmtINR, loadProject, useDesign } from "@/lib/design-store";
import { artifactFiles, artifactFormats, generateAll, generateArtifact } from "@/lib/export-files";

export const Route = createFileRoute("/export")({
  validateSearch: (search: Record<string, unknown>) => ({
    project: typeof search["project"] === "string" ? search["project"] : undefined,
  }),
  head: () => ({
    meta: [
      { title: "Export & Manufacturing Files — FlowCAD" },
      {
        name: "description",
        content:
          "Download Gerbers, drill files, netlist, BOM, 3D STEP model and the FlowCAD verification report for your generated PCB.",
      },
      { property: "og:title", content: "Export & Manufacturing Files — FlowCAD" },
      {
        property: "og:description",
        content: "Manufacturing-ready outputs and verification report for your PCB design.",
      },
    ],
  }),
  component: ExportPage,
});

function ExportPage() {
  const { project: projectId } = Route.useSearch();
  const d = useDesign();
  const [downloaded, setDownloaded] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (projectId && d.parts.length === 0 && !d.gen.active) {
      void loadProject(projectId);
    }
  }, [projectId, d.parts.length, d.gen.active]);

  const hasDesign = d.parts.length > 0;
  const projectLabel = (d.meta.title || d.meta.slug || "Untitled Board").toUpperCase();
  const slug =
    (d.meta.slug || d.meta.title || "flowcad_board")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_|_$/g, "")
      .slice(0, 32) || "flowcad_board";

  const exportStatus = !hasDesign
    ? "IDLE"
    : d.checks.some((c) => c.status === "FAIL")
      ? "FAIL"
      : d.checks.some((c) => c.status === "WARNING")
        ? "WARNING"
        : "PASS";

  const run = async (name: string, fn: () => Promise<void>) => {
    if (!hasDesign) return;
    setBusy(name);
    await new Promise((r) => setTimeout(r, 250));
    await fn();
    setBusy(null);
    setDownloaded((prev) => [...new Set([...prev, name])]);
  };

  return (
    <div className="min-h-screen bg-background">
      <header className="glass-header sticky top-0 z-30">
        <div className="mx-auto flex h-16 max-w-5xl items-center gap-4 px-4 sm:px-6">
          <Logo />
          <span className="label-mono hidden sm:inline">/ export</span>
          <div className="ml-auto flex items-center gap-2">
            <ThemeToggle />
            <AccountMenu compact />
            <Button variant="ghost" size="sm" className="text-[12px]" asChild>
              {projectId ? (
                <Link to="/project/$id" params={{ id: projectId }}>
                  <ArrowLeft className="size-3.5" /> Back to workspace
                </Link>
              ) : (
                <Link to="/">
                  <ArrowLeft className="size-3.5" /> Back to projects
                </Link>
              )}
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
        <div className="glass-panel relative overflow-hidden rounded-2xl p-7">
          <div className="cad-grid absolute inset-0 opacity-25" />
          <div className="relative flex flex-wrap items-center gap-6">
            <div>
              <p className="label-mono">Design Confidence</p>
              <p className="mt-1 font-mono text-5xl font-semibold text-teal">{d.confidence}%</p>
              <p className="mt-2 font-mono text-[11px] text-muted-foreground">
                {`${projectLabel} · ${d.board.w.toFixed(1)} × ${d.board.h.toFixed(1)} mm · ${d.parts.length} parts · ${fmtINR(bomTotalNow(d))} / board`}
              </p>
            </div>
            <div className="min-w-0 flex-1 space-y-2.5">
              {d.checks.length === 0 ? (
                <p className="font-mono text-[11px] text-muted-foreground">
                  No verification checks yet — open a generated project to export manufacturing
                  files.
                </p>
              ) : (
                d.checks.map((c) => (
                  <div key={c.name} className="flex items-center gap-3">
                    <span className="w-36 shrink-0 font-mono text-[11.5px] font-medium tracking-wide text-foreground/85 uppercase">
                      {c.name}
                    </span>
                    <MeterBar
                      value={c.score}
                      tone={c.status === "PASS" ? "pass" : c.status === "WARNING" ? "warn" : "fail"}
                      className="h-2"
                    />
                    <span className="w-10 shrink-0 text-right font-mono text-[12.5px] font-semibold">
                      {c.score}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        <div className="mt-8 flex items-center gap-3">
          <Package className="size-4 text-teal" />
          <h1 className="text-[15px] font-medium">Manufacturing outputs</h1>
          <StatusBadge status={exportStatus} className="ml-auto" />
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {exportArtifacts.map((a) => {
            const done = downloaded.includes(a.name);
            const fmt = artifactFormats[a.name] ?? a.fmt;
            const fileLabel = artifactFiles[a.name] ?? a.file;
            return (
              <article
                key={a.name}
                className="glass-panel group rounded-2xl p-5 transition-all hover:border-primary/80 hover:shadow-md"
              >
                <div className="flex items-center justify-between">
                  <span className="rounded-md border border-border bg-panel-raised px-2 py-0.5 font-mono text-[11px] font-semibold tracking-wider text-foreground/80">
                    {fmt}
                  </span>
                  <button
                    type="button"
                    onClick={() => void run(a.name, () => generateArtifact(a.name))}
                    disabled={!hasDesign || busy === a.name}
                    aria-label={`Download ${a.name}`}
                    className="rounded-lg border border-border bg-panel p-2 text-foreground/80 transition-colors hover:border-primary hover:bg-accent hover:text-primary disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {busy === a.name ? (
                      <Loader2 className="size-4 animate-spin text-teal" />
                    ) : done ? (
                      <FileCheck2 className="size-4 text-pass" />
                    ) : (
                      <Download className="size-4" />
                    )}
                  </button>
                </div>
                <h2 className="mt-3.5 text-[14.5px] font-semibold">{a.name}</h2>
                <p className="mt-1 truncate font-mono text-[12px] text-muted-foreground">
                  {fileLabel}
                </p>
                <p className="mt-2 font-mono text-[12px] font-medium text-teal">
                  {!hasDesign
                    ? "Generate a board first"
                    : busy === a.name
                      ? "Generating…"
                      : done
                        ? "Downloaded ✓"
                        : "Ready"}
                </p>
              </article>
            );
          })}
        </div>

        <div className="mt-8 flex flex-wrap items-center gap-3 rounded-lg border border-border bg-panel-raised px-5 py-4">
          <div>
            <p className="text-[13px] font-medium">Download complete fabrication package</p>
            <p className="mt-1 font-mono text-[11px] text-muted-foreground">
              {`${slug}_fab.zip · gerbers, drill, netlist, BOM, report`}
            </p>
          </div>
          <Button
            className="ml-auto text-[12px]"
            disabled={!hasDesign || busy === "all"}
            onClick={() => void run("all", generateAll)}
          >
            {busy === "all" ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : downloaded.includes("all") ? (
              <FileCheck2 className="size-3.5" />
            ) : (
              <Download className="size-3.5" />
            )}
            {busy === "all"
              ? "Generating…"
              : downloaded.includes("all")
                ? "Downloaded ✓"
                : "Download all"}
          </Button>
        </div>
      </main>
    </div>
  );
}
