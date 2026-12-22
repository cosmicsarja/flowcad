import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { lazy, Suspense, useEffect, useState } from "react";
import {
  useDesign,
  takeQueuedPrompt,
  resetDesign,
  runGeneration,
  loadProject,
  shareProject,
  saveUiState,
} from "@/lib/design-store";
import {
  Share2,
  Check,
  Download,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  SlidersHorizontal,
  ListChecks,
  X,
  Loader2,
} from "lucide-react";
import { Group, Panel, Separator } from "react-resizable-panels";
import { Logo } from "@/components/flowcad/Logo";
import { ThemeToggle } from "@/components/flowcad/ThemeToggle";
import { AccountMenu } from "@/components/flowcad/AccountMenu";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { PipelineStepper } from "@/components/flowcad/PipelineStepper";
import { BlockDiagram } from "@/components/flowcad/BlockDiagram";
import { SchematicView } from "@/components/flowcad/SchematicView";
import { PcbLayout } from "@/components/flowcad/PcbLayout";
import { ChatDock } from "@/components/flowcad/ChatDock";
import {
  DetailsPanel,
  VerificationPanel,
  BomPanel,
  AlternativesPanel,
} from "@/components/flowcad/ContextPanels";
import { MeterBar, StatusBadge } from "@/components/flowcad/StatusBadge";
import { CanvasEmpty } from "@/components/flowcad/CanvasEmpty";
import { cn } from "@/lib/utils";

const ThreeDView = lazy(() =>
  import("@/components/flowcad/ThreeDView").then((m) => ({ default: m.ThreeDView })),
);

export const Route = createFileRoute("/project/$id")({
  head: () => ({
    meta: [
      { title: "Workspace · FlowCAD" },
      {
        name: "description",
        content:
          "FlowCAD AI-powered PCB workspace — pipeline stepper, schematic, PCB layout, 3D preview, verification and BOM.",
      },
    ],
  }),
  component: Workspace,
});

const canvasTabs = [
  { v: "block", l: "Block Diagram" },
  { v: "schematic", l: "Schematic" },
  { v: "pcb", l: "PCB Layout" },
  { v: "3d", l: "3D View" },
];

const contextTabs = [
  { v: "details", l: "Details" },
  { v: "verification", l: "Verify" },
  { v: "bom", l: "BOM" },
  { v: "alternatives", l: "Alts" },
];

function InspectorTabs({
  value,
  onValueChange,
  onCollapse,
}: {
  value: string;
  onValueChange: (val: string) => void;
  onCollapse?: () => void;
}) {
  return (
    <Tabs
      value={value}
      onValueChange={onValueChange}
      className="flex min-h-0 flex-1 flex-col gap-0"
    >
      <div className="flex h-11 w-full shrink-0 items-center border-b border-border bg-panel px-2">
        <TabsList className="h-9 flex-1 justify-start gap-1 rounded-none bg-transparent p-0">
          {contextTabs.map(({ v, l }) => (
            <TabsTrigger
              key={v}
              value={v}
              className="rounded-lg px-2.5 py-1.5 font-mono text-[12px] font-medium data-[state=active]:bg-accent data-[state=active]:text-primary data-[state=active]:shadow-none"
            >
              {l}
            </TabsTrigger>
          ))}
        </TabsList>
        {onCollapse && (
          <button
            type="button"
            onClick={onCollapse}
            aria-label="Hide details sidebar"
            title="Hide details sidebar"
            className="ml-1 shrink-0 rounded-md border border-transparent p-1.5 text-muted-foreground transition-colors hover:border-border hover:bg-accent hover:text-foreground"
          >
            <PanelRightClose className="size-4" />
          </button>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <TabsContent value="details" className="m-0">
          <DetailsPanel />
        </TabsContent>
        <TabsContent value="verification" className="m-0">
          <VerificationPanel />
        </TabsContent>
        <TabsContent value="bom" className="m-0">
          <BomPanel />
        </TabsContent>
        <TabsContent value="alternatives" className="m-0">
          <AlternativesPanel />
        </TabsContent>
      </div>
    </Tabs>
  );
}

function Workspace() {
  const { id } = Route.useParams();
  const navigate = useNavigate();
  const [stage, setStage] = useState("requirements");
  const [canvasTab, setCanvasTab] = useState("block");
  const [rightTab, setRightTab] = useState("details");
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [mobileDrawer, setMobileDrawer] = useState<"stages" | "inspector" | null>(null);
  const [shareState, setShareState] = useState<"idle" | "busy" | "copied">("idle");
  const design = useDesign();

  const hasArch = (design.architecture?.nodes?.length ?? 0) > 0;
  const hasParts = design.parts.length > 0;
  const hasNets = design.nets.length > 0;
  const has3d = Boolean(design.glbUrl);
  const hasDesign = hasParts || hasArch || hasNets || has3d || design.gen.active;
  const showBlock = hasArch || design.gen.active;
  const showSchematic = hasParts || hasNets || design.gen.active;
  const showPcb = hasParts || Boolean(design.layout) || design.gen.active;
  const show3d = has3d || design.ready["3d"] || design.gen.active;

  useEffect(() => {
    const queued = takeQueuedPrompt();
    if (queued) {
      void runGeneration(queued, id);
    } else {
      void loadProject(id);
    }
  }, [id]);

  // Close mobile drawer on Escape
  useEffect(() => {
    if (!mobileDrawer) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileDrawer(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileDrawer]);

  // Auto-select Details when a component is clicked
  useEffect(() => {
    if (design.selected) {
      setRightTab("details");
      void saveUiState(id, { selected_part_ref: design.selected, active_inspector_tab: "details" });
    }
  }, [design.selected, id]);

  const handleStageSelect = (nextStage: string) => {
    setStage(nextStage);
    void saveUiState(id, { active_stage: nextStage });
    if (nextStage === "architecture" || nextStage === "requirements") setCanvasTab("block");
    else if (nextStage === "schematic") setCanvasTab("schematic");
    else if (nextStage === "placement" || nextStage === "routing") setCanvasTab("pcb");
    else if (nextStage === "3d") setCanvasTab("3d");
    else if (nextStage === "components") setRightTab("bom");
    else if (nextStage === "verification") setRightTab("verification");
    else if (nextStage === "export") void navigate({ to: "/export", search: { project: id } });
  };

  const handleCanvasTab = (next: string) => {
    setCanvasTab(next);
    void saveUiState(id, { active_canvas_tab: next });
  };

  const handleRightTab = (next: string) => {
    setRightTab(next);
    void saveUiState(id, { active_inspector_tab: next });
  };

  const handleShare = async () => {
    setShareState("busy");
    await shareProject(id);
    const shareUrl = `${window.location.origin}/project/${id}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
    } catch {
      // Clipboard API may be unavailable in non-HTTPS contexts
    }
    setShareState("copied");
    window.setTimeout(() => setShareState("idle"), 2000);
  };

  const handleNewProject = () => {
    const newId = crypto.randomUUID();
    resetDesign();
    void navigate({ to: "/project/$id", params: { id: newId } });
  };

  const projectTitle = design.meta.title || (design.gen.active ? "Generating…" : "New Project");
  const headerStatus =
    design.gen.active || design.verifying
      ? "RUNNING"
      : design.checks.some((c) => c.status === "FAIL")
        ? "FAIL"
        : design.checks.some((c) => c.status === "WARNING")
          ? "WARNING"
          : hasDesign
            ? "PASS"
            : "IDLE";

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-background">
      <header className="glass-header flex h-14 shrink-0 items-center gap-2.5 px-3 sm:gap-3 sm:px-4">
        <Logo />
        <span className="hidden truncate font-mono text-[12.5px] text-muted-foreground sm:inline">
          / <span className="font-medium text-foreground">{projectTitle}</span>
          {design.meta.slug && <span className="text-teal"> {design.meta.slug}</span>}
        </span>
        <StatusBadge status={headerStatus} className="hidden md:inline-flex" />
        <div className="ml-auto flex items-center gap-1 sm:gap-1.5">
          <ThemeToggle />
          <AccountMenu compact />
          <Button
            variant="ghost"
            size="sm"
            className="px-2 lg:hidden"
            aria-label="Pipeline stages"
            onClick={() => setMobileDrawer((v) => (v === "stages" ? null : "stages"))}
          >
            <ListChecks className="size-4" />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="gap-1 px-2 text-[11px] xl:hidden"
            aria-label="Details, BOM and Verification"
            onClick={() => setMobileDrawer((v) => (v === "inspector" ? null : "inspector"))}
          >
            <SlidersHorizontal className="size-3.5" />
            <span className="hidden sm:inline">BOM</span>
          </Button>
          <Button
            variant="secondary"
            size="sm"
            className="px-2 text-[11px] sm:px-3 sm:text-[12px]"
            onClick={handleNewProject}
          >
            <Plus className="size-3.5" />
            <span className="hidden sm:inline">New Project</span>
            <span className="sm:hidden">New</span>
          </Button>
          <Button
            variant="secondary"
            size="sm"
            className="hidden text-[12px] sm:inline-flex"
            disabled={shareState === "busy"}
            onClick={() => void handleShare()}
          >
            {shareState === "copied" ? (
              <>
                <Check className="size-3.5 text-pass" /> Copied
              </>
            ) : shareState === "busy" ? (
              <>
                <Loader2 className="size-3.5 animate-spin" /> Sharing…
              </>
            ) : (
              <>
                <Share2 className="size-3.5" /> Share
              </>
            )}
          </Button>
          <Button size="sm" className="px-2 text-[11px] sm:px-3 sm:text-[12px]" asChild>
            <Link to="/export" search={{ project: id }}>
              <Download className="size-3.5" />
              <span className="hidden sm:inline">Export</span>
            </Link>
          </Button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        {leftOpen && (
          <aside className="hidden w-60 shrink-0 border-r border-border bg-sidebar backdrop-blur-xl transition-all lg:block xl:w-72">
            <PipelineStepper
              activeId={stage}
              onSelect={handleStageSelect}
              onCollapse={() => setLeftOpen(false)}
            />
          </aside>
        )}

        <div className="flex min-w-0 flex-1 flex-col">
          <Group orientation="vertical" className="min-h-0 flex-1">
            <Panel defaultSize="70%" minSize="35%" className="flex min-h-0 flex-col">
              <Tabs
                value={canvasTab}
                onValueChange={handleCanvasTab}
                className="flex min-h-0 flex-1 flex-col gap-0"
              >
                <div className="no-scrollbar flex h-11 shrink-0 items-center overflow-x-auto border-b border-border bg-panel px-2">
                  {!leftOpen && (
                    <button
                      type="button"
                      onClick={() => setLeftOpen(true)}
                      aria-label="Show pipeline sidebar"
                      title="Show pipeline sidebar"
                      className="mr-1.5 hidden shrink-0 rounded-md border border-border bg-background/80 p-1.5 text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary lg:inline-flex"
                    >
                      <PanelLeftOpen className="size-3.5" />
                    </button>
                  )}
                  <TabsList className="h-9 shrink-0 gap-1 bg-transparent p-0">
                    {canvasTabs.map(({ v, l }) => (
                      <TabsTrigger
                        key={v}
                        value={v}
                        className="shrink-0 rounded-lg px-3 py-1.5 font-mono text-[12px] font-medium tracking-wide data-[state=active]:bg-accent data-[state=active]:text-primary data-[state=active]:shadow-none sm:px-3.5"
                      >
                        {l}
                      </TabsTrigger>
                    ))}
                  </TabsList>
                  <span className="ml-auto hidden font-mono text-[11.5px] font-medium text-muted-foreground md:inline">
                    {hasDesign
                      ? `grid 0.25 mm · units mm · ${design.board.w.toFixed(1)} × ${design.board.h.toFixed(1)} mm · ${design.parts.length} parts`
                      : "Enter a prompt below to generate a design"}
                  </span>
                  {!rightOpen && (
                    <button
                      type="button"
                      onClick={() => setRightOpen(true)}
                      aria-label="Show details sidebar"
                      title="Show details sidebar"
                      className="ml-2 hidden shrink-0 rounded-md border border-border bg-background/80 p-1.5 text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary xl:inline-flex"
                    >
                      <PanelRightOpen className="size-3.5" />
                    </button>
                  )}
                </div>

                {design.gen.active &&
                  (() => {
                    const activeStage = design.gen.stages.find((s) => s.status === "active");
                    const doneCount = design.gen.stages.filter((s) => s.status === "done").length;
                    const totalStages = design.gen.stages.length || 9;
                    const percent = Math.min(
                      100,
                      Math.round(((doneCount + (activeStage ? 0.5 : 0)) / totalStages) * 100),
                    );
                    return (
                      <div className="flex shrink-0 items-center gap-3 border-b border-teal/20 bg-teal/5 px-4 py-2">
                        <span className="relative flex size-2.5 shrink-0">
                          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-teal opacity-75" />
                          <span className="relative inline-flex size-2.5 rounded-full bg-teal" />
                        </span>
                        <div className="flex min-w-0 flex-1 flex-col gap-1">
                          <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                            <span className="truncate font-semibold text-teal">
                              {activeStage ? `Stage: ${activeStage.label}` : "Generating PCB..."}
                              {activeStage?.running ? ` — ${activeStage.running}` : ""}
                            </span>
                            <span className="shrink-0 text-muted-foreground">
                              {percent}% ({(design.gen.elapsedMs / 1000).toFixed(0)}s)
                            </span>
                          </div>
                          <MeterBar value={percent} tone="teal" />
                        </div>
                      </div>
                    );
                  })()}

                <div className="min-h-0 flex-1 overflow-hidden bg-background">
                  <TabsContent value="block" className="m-0 h-full">
                    {showBlock ? (
                      <BlockDiagram />
                    ) : (
                      <CanvasEmpty
                        label="Block Diagram"
                        description="No design yet — enter a prompt below to generate the block diagram"
                      />
                    )}
                  </TabsContent>
                  <TabsContent value="schematic" className="m-0 h-full">
                    {showSchematic ? (
                      <SchematicView />
                    ) : (
                      <CanvasEmpty
                        label="Schematic"
                        description="No schematic yet — enter a prompt below to generate the circuit"
                      />
                    )}
                  </TabsContent>
                  <TabsContent value="pcb" className="m-0 h-full">
                    {showPcb ? (
                      <PcbLayout projectId={id} />
                    ) : (
                      <CanvasEmpty
                        label="PCB Layout"
                        description="No PCB layout yet — enter a prompt to generate and place components"
                      />
                    )}
                  </TabsContent>
                  <TabsContent value="3d" className="m-0 h-full">
                    {show3d ? (
                      <Suspense
                        fallback={
                          <div className="flex h-full items-center justify-center gap-2 font-mono text-[12px] text-teal">
                            <Loader2 className="size-4 animate-spin" /> Loading 3D viewer…
                          </div>
                        }
                      >
                        <ThreeDView />
                      </Suspense>
                    ) : (
                      <CanvasEmpty
                        label="3D View"
                        description="No 3D model yet — generate a design first to see the board render"
                      />
                    )}
                  </TabsContent>
                </div>
              </Tabs>
            </Panel>

            <Separator
              aria-label="Resize chat dock"
              className="group flex h-1.5 cursor-row-resize items-center justify-center border-y border-border bg-panel-raised transition-colors hover:bg-teal/20"
            >
              <span className="h-0.5 w-10 rounded-full bg-border group-hover:bg-teal" />
            </Separator>

            <Panel defaultSize="30%" minSize="16%" maxSize="55%" className="min-h-0">
              <ChatDock />
            </Panel>
          </Group>
        </div>

        {rightOpen && (
          <aside className="hidden w-[300px] shrink-0 flex-col border-l border-border bg-sidebar backdrop-blur-xl transition-all xl:flex 2xl:w-[340px]">
            <InspectorTabs
              value={rightTab}
              onValueChange={handleRightTab}
              onCollapse={() => setRightOpen(false)}
            />
          </aside>
        )}

        {mobileDrawer && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={mobileDrawer === "stages" ? "Pipeline stages" : "Inspector panel"}
            className={cn(
              "fixed inset-0 z-50 flex",
              mobileDrawer === "stages" ? "lg:hidden" : "xl:hidden",
            )}
          >
            <div
              className="fixed inset-0 bg-foreground/25 backdrop-blur-xs"
              onClick={() => setMobileDrawer(null)}
            />
            <div
              className={cn(
                "relative z-10 flex h-full w-[88vw] max-w-sm flex-col border-border bg-sidebar shadow-xl",
                mobileDrawer === "stages" ? "mr-auto border-r" : "ml-auto border-l",
              )}
            >
              <div className="flex h-11 shrink-0 items-center justify-between border-b border-border bg-panel px-3">
                <span className="label-mono">
                  {mobileDrawer === "stages" ? "Pipeline Stages" : "Details · Verify · BOM"}
                </span>
                <button
                  type="button"
                  onClick={() => setMobileDrawer(null)}
                  className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                  aria-label="Close panel"
                >
                  <X className="size-4" />
                </button>
              </div>
              {mobileDrawer === "stages" ? (
                <div className="min-h-0 flex-1 overflow-y-auto">
                  <PipelineStepper
                    activeId={stage}
                    onSelect={(s) => {
                      handleStageSelect(s);
                      setMobileDrawer(null);
                    }}
                  />
                </div>
              ) : (
                <InspectorTabs value={rightTab} onValueChange={handleRightTab} />
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
