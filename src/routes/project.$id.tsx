import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import {
  useDesign,
  takeQueuedPrompt,
  resetDesign,
  runGeneration,
  loadProject,
} from "@/lib/design-store";
import { Share2, Download, PanelLeftClose, PanelRightClose, Plus, Zap, SlidersHorizontal, ListChecks, X } from "lucide-react";
import { Logo } from "@/components/flowcad/Logo";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { PipelineStepper } from "@/components/flowcad/PipelineStepper";
import { BlockDiagram } from "@/components/flowcad/BlockDiagram";
import { SchematicView } from "@/components/flowcad/SchematicView";
import { PcbLayout } from "@/components/flowcad/PcbLayout";
import { ThreeDView } from "@/components/flowcad/ThreeDView";
import { ChatDock } from "@/components/flowcad/ChatDock";
import {
  DetailsPanel,
  VerificationPanel,
  BomPanel,
  AlternativesPanel,
} from "@/components/flowcad/ContextPanels";
import { StatusBadge } from "@/components/flowcad/StatusBadge";
import { CanvasEmpty } from "@/components/flowcad/CanvasEmpty";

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

function Workspace() {
  const { id } = Route.useParams();
  const navigate = useNavigate();
  const [stage, setStage] = useState("requirements");
  const [rightTab, setRightTab] = useState("details");
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [mobileDrawer, setMobileDrawer] = useState<"stages" | "inspector" | null>(null);
  const design = useDesign();
  const hasArch = (design.architecture?.nodes?.length ?? 0) > 0;
  const hasParts = design.parts.length > 0;
  const hasNets = design.nets.length > 0;
  const has3d = Boolean(design.glbUrl);
  const hasDesign = hasParts || hasArch || hasNets || has3d || design.gen.active;
  const showBlock = hasArch || design.gen.active;
  const showSchematic = hasParts || hasNets || design.gen.active;
  const showPcb = hasParts || Boolean(design.layout) || design.gen.active;
  const show3d = has3d || design.ready['3d'] || design.gen.active;

  // On mount or when project id changes:
  // If a prompt was queued from another page, execute generation;
  // otherwise load the existing project PCB and design state.
  useEffect(() => {
    const queued = takeQueuedPrompt();
    if (queued) {
      void runGeneration(queued, id);
    } else if (!design.gen.active) {
      void loadProject(id);
    }
  }, [id]);

  const handleNewProject = () => {
    const newId = crypto.randomUUID();
    resetDesign();
    void navigate({ to: "/project/$id", params: { id: newId } });
  };

  // Auto-select Details when a component is clicked
  useEffect(() => {
    if (design.selected) setRightTab("details");
  }, [design.selected]);

  const projectTitle = design.meta.title || (design.gen.active ? "Generating…" : "New Project");

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-background">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border bg-panel px-2.5 sm:gap-3 sm:px-3">
        <Logo />
        <span className="hidden truncate font-mono text-[11px] text-muted-foreground sm:inline">
          / <span className="text-foreground/70">{projectTitle}</span>
          {design.meta.slug && <span className="text-teal"> {design.meta.slug}</span>}
        </span>
        <StatusBadge
          status={
            design.gen.active
              ? "RUNNING"
              : design.verifying
                ? "RUNNING"
                : design.checks.some((c) => c.status !== "PASS")
                  ? "WARNING"
                  : hasDesign
                    ? "PASS"
                    : "RUNNING"
          }
          className="hidden md:inline-flex"
        />
        <div className="ml-auto flex items-center gap-1 sm:gap-1.5">
          <Button
            variant="ghost"
            size="sm"
            className="lg:hidden px-2"
            aria-label="Pipeline stages"
            onClick={() => setMobileDrawer((v) => (v === "stages" ? null : "stages"))}
          >
            <ListChecks className="size-4" />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="xl:hidden px-2 gap-1 text-[11px]"
            aria-label="Details, BOM and Verification"
            onClick={() => setMobileDrawer((v) => (v === "inspector" ? null : "inspector"))}
          >
            <SlidersHorizontal className="size-3.5" />
            <span className="hidden xs:inline sm:inline">BOM</span>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="hidden lg:inline-flex"
            onClick={() => setLeftOpen((v) => !v)}
          >
            <PanelLeftClose className="size-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="hidden xl:inline-flex"
            onClick={() => setRightOpen((v) => !v)}
          >
            <PanelRightClose className="size-3.5" />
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
          <Button variant="secondary" size="sm" className="hidden text-[12px] sm:inline-flex">
            <Share2 className="size-3.5" /> Share
          </Button>
          <Link to="/export">
            <Button size="sm" className="px-2 text-[11px] sm:px-3 sm:text-[12px]">
              <Download className="size-3.5" />
              <span className="hidden sm:inline">Export</span>
            </Button>
          </Link>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        {leftOpen && (
          <aside className="hidden w-64 shrink-0 border-r border-border bg-sidebar lg:block">
            <PipelineStepper activeId={stage} onSelect={setStage} />
          </aside>
        )}

        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex min-h-0 flex-1 flex-col">
            <Tabs defaultValue="block" className="flex min-h-0 flex-1 flex-col gap-0">
              <div className="flex h-10 shrink-0 items-center overflow-x-auto border-b border-border bg-panel px-2">
                <TabsList className="h-8 shrink-0 bg-transparent p-0">
                  {canvasTabs.map(({ v, l }) => (
                    <TabsTrigger
                      key={v}
                      value={v}
                      className="shrink-0 rounded-md px-2.5 font-mono text-[11px] tracking-wide data-[state=active]:bg-accent data-[state=active]:text-teal sm:px-3"
                    >
                      {l}
                    </TabsTrigger>
                  ))}
                </TabsList>
                <span className="ml-auto hidden font-mono text-[10px] text-muted-foreground md:inline">
                  {hasDesign
                    ? `grid 0.25 mm · units mm · ${design.board.w.toFixed(1)} × ${design.board.h.toFixed(1)} mm · ${design.parts.length} parts`
                    : "Enter a prompt below to generate a design"}
                </span>
              </div>

              {design.gen.active && (() => {
                const activeStage = design.gen.stages.find((s) => s.status === "active");
                const doneCount = design.gen.stages.filter((s) => s.status === "done").length;
                const totalStages = design.gen.stages.length || 8;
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
                      <div className="flex items-center justify-between font-mono text-[11px]">
                        <span className="truncate font-semibold text-teal">
                          {activeStage ? `Stage: ${activeStage.label}` : "Generating PCB..."}
                          {activeStage?.running ? ` — ${activeStage.running}` : ""}
                        </span>
                        <span className="shrink-0 text-muted-foreground">
                          {percent}% ({(design.gen.elapsedMs / 1000).toFixed(0)}s)
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-secondary">
                        <div
                          className="h-full bg-teal transition-all duration-300 ease-out"
                          style={{ width: `${percent}%` }}
                        />
                      </div>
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
                    <ThreeDView />
                  ) : (
                    <CanvasEmpty
                      label="3D View"
                      description="No 3D model yet — generate a design first to see the board render"
                    />
                  )}
                </TabsContent>
              </div>
            </Tabs>
          </div>

          <div className="h-44 shrink-0 sm:h-60 md:h-72">
            <ChatDock />
          </div>
        </div>

        {rightOpen && (
          <aside className="hidden w-80 shrink-0 flex-col border-l border-border bg-sidebar xl:flex">
            <Tabs
              value={rightTab}
              onValueChange={setRightTab}
              className="flex min-h-0 flex-1 flex-col gap-0"
            >
              <TabsList className="h-10 w-full shrink-0 justify-start rounded-none border-b border-border bg-panel p-1">
                {contextTabs.map(({ v, l }) => (
                  <TabsTrigger
                    key={v}
                    value={v}
                    className="rounded-md px-2.5 font-mono text-[11px] data-[state=active]:bg-accent data-[state=active]:text-teal"
                  >
                    {l}
                  </TabsTrigger>
                ))}
              </TabsList>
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
          </aside>
        )}
        {mobileDrawer && (
          <div className="fixed inset-0 z-50 flex xl:hidden">
            <div
              className="fixed inset-0 bg-foreground/25 backdrop-blur-xs"
              onClick={() => setMobileDrawer(null)}
            />
            <div className="relative z-10 ml-auto flex h-full w-[88vw] max-w-sm flex-col border-l border-border bg-sidebar shadow-2xl">
              <div className="flex h-11 shrink-0 items-center justify-between border-b border-border bg-panel px-3">
                <span className="label-mono">
                  {mobileDrawer === "stages" ? "Pipeline Stages" : "Details · Verify · BOM"}
                </span>
                <button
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
                      setStage(s);
                      setMobileDrawer(null);
                    }}
                  />
                </div>
              ) : (
                <Tabs
                  value={rightTab}
                  onValueChange={setRightTab}
                  className="flex min-h-0 flex-1 flex-col gap-0"
                >
                  <TabsList className="h-10 w-full shrink-0 justify-start rounded-none border-b border-border bg-panel p-1">
                    {contextTabs.map(({ v, l }) => (
                      <TabsTrigger
                        key={v}
                        value={v}
                        className="rounded-md px-2.5 font-mono text-[11px] data-[state=active]:bg-accent data-[state=active]:text-teal"
                      >
                        {l}
                      </TabsTrigger>
                    ))}
                  </TabsList>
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
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
