import { Check, Loader2, Circle, AlertTriangle, PanelLeftClose } from "lucide-react";
import { useDesign } from "@/lib/design-store";
import { cn } from "@/lib/utils";

const STAGE_META = [
  { id: "requirements", name: "Requirement Extraction", short: "REQ" },
  { id: "architecture", name: "Architecture", short: "ARCH" },
  { id: "components", name: "Components", short: "BOM" },
  { id: "schematic", name: "Schematic", short: "SCH" },
  { id: "placement", name: "Placement", short: "PLC" },
  { id: "routing", name: "Routing", short: "RTE" },
  { id: "verification", name: "Verification", short: "VRF" },
  { id: "3d", name: "3D View", short: "3D" },
  { id: "export", name: "Export", short: "EXP" },
] as const;

export function PipelineStepper({
  activeId,
  onSelect,
  onCollapse,
}: {
  activeId: string;
  onSelect: (id: string) => void;
  onCollapse?: () => void;
}) {
  const design = useDesign();
  const hasWarnings = design.checks.some((c) => c.status !== "PASS");

  // Derive honest stage statuses from live generation state or loaded project data
  const activeStages = design.gen.active
    ? design.gen.stages.map((s) => ({
        id: s.id,
        name: s.label,
        short: s.id.slice(0, 4).toUpperCase(),
        status: s.status,
        detail: s.status === "active" ? s.running : s.snippet || "Pending",
      }))
    : STAGE_META.map((m) => {
        const ready = Boolean(design.ready[m.id]);
        let detail = "Not yet generated";
        let status: "done" | "warning" | "pending" = "pending";

        if (m.id === "requirements" && (ready || design.meta.prompt)) {
          status = design.meta.prompt ? "done" : "pending";
          detail = design.meta.prompt ? "Prompt parsed" : detail;
        } else if (m.id === "architecture" && (design.architecture?.nodes?.length ?? 0) > 0) {
          status = "done";
          detail = `${design.architecture?.nodes.length ?? 0} functional blocks`;
        } else if (m.id === "components" && design.parts.length > 0) {
          status = "done";
          detail = `${design.parts.length} parts selected`;
        } else if (m.id === "schematic" && (design.parts.length > 0 || design.nets.length > 0)) {
          status = "done";
          detail = `${design.nets.length} nets · ${design.parts.length} symbols`;
        } else if (m.id === "placement" && design.parts.length > 0) {
          status = "done";
          detail = `${design.parts.length} placed · ${design.board.w.toFixed(0)}×${design.board.h.toFixed(0)} mm`;
        } else if (m.id === "routing" && (design.layout || design.nets.length > 0)) {
          status = design.drcNote ? "warning" : "done";
          detail = `${design.layout?.routing?.length ?? design.nets.length} routed segments`;
        } else if (m.id === "verification" && design.checks.length > 0) {
          status = hasWarnings ? "warning" : "done";
          detail = `${design.confidence}% confidence · ${design.checks.filter((c) => c.status !== "PASS").length} warnings`;
        } else if (m.id === "3d" && (design.glbUrl || ready)) {
          status = "done";
          detail = design.glbUrl ? "3D model ready" : "Procedural 3D ready";
        } else if (m.id === "export" && design.parts.length > 0) {
          status = "done";
          detail = "Ready to export";
        }

        return { id: m.id, name: m.name, short: m.short, status, detail };
      });

  const completedCount = activeStages.filter(
    (s) => s.status === "done" || s.status === "warning",
  ).length;

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-start justify-between gap-2 border-b border-border bg-panel px-4 py-3.5">
        <div>
          <p className="label-mono">Pipeline</p>
          <p className="mt-1 font-mono text-[12px] font-medium text-teal">
            {completedCount} / {activeStages.length} stages complete
          </p>
        </div>
        {onCollapse && (
          <button
            type="button"
            onClick={onCollapse}
            aria-label="Hide pipeline sidebar"
            title="Hide pipeline sidebar"
            className="rounded-md border border-transparent p-1.5 text-muted-foreground transition-colors hover:border-border hover:bg-accent hover:text-foreground"
          >
            <PanelLeftClose className="size-4" />
          </button>
        )}
      </div>

      <nav className="flex-1 overflow-y-auto p-2.5" aria-label="Design pipeline stages">
        {activeStages.map((s, i) => {
          const isCurrent = s.id === activeId;
          return (
            <button
              key={s.id}
              type="button"
              onClick={() => onSelect(s.id)}
              aria-current={isCurrent ? "step" : undefined}
              className={cn(
                "group relative flex w-full gap-3 rounded-md px-2.5 py-2.5 text-left transition-colors",
                isCurrent ? "bg-accent" : "hover:bg-secondary/60",
              )}
            >
              <div className="relative flex flex-col items-center">
                <span
                  className={cn(
                    "flex size-6 shrink-0 items-center justify-center rounded-full border-2",
                    s.status === "done" && "border-pass/60 bg-pass/12 text-pass",
                    s.status === "warning" && "border-warn/60 bg-warn/12 text-warn",
                    s.status === "active" && "border-progress/70 bg-progress/12 text-progress",
                    s.status === "pending" && "border-border bg-muted text-muted-foreground",
                  )}
                >
                  {s.status === "done" ? (
                    <Check className="size-3.5" strokeWidth={3} />
                  ) : s.status === "warning" ? (
                    <AlertTriangle className="size-3.5 text-warn" />
                  ) : s.status === "active" ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Circle className="size-2 fill-current" />
                  )}
                </span>
                {i < activeStages.length - 1 && (
                  <span
                    className={cn(
                      "mt-1 w-0.5 flex-1",
                      s.status === "done" || s.status === "warning" ? "bg-pass/50" : "bg-border",
                    )}
                  />
                )}
              </div>

              <div className="min-w-0 flex-1 pb-1.5">
                <div className="flex items-baseline gap-2">
                  <span
                    className={cn(
                      "truncate text-[13.5px] font-semibold",
                      isCurrent ? "text-foreground" : "text-foreground/85",
                    )}
                  >
                    {s.name}
                  </span>
                  <span className="font-mono text-[10.5px] font-medium tracking-wider text-muted-foreground">
                    {s.short}
                  </span>
                </div>
                <p className="mt-0.5 truncate font-mono text-[11.5px] text-muted-foreground">
                  {s.detail}
                </p>
              </div>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
