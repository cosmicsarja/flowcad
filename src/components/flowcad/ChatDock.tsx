import { useEffect, useRef, useState } from "react";
import { ArrowUp, Loader2, Square, Terminal } from "lucide-react";
import {
  appendChatNote,
  loadProject,
  runCopilotChat,
  runGeneration,
  stopGeneration,
  triggerReroute,
  useDesign,
} from "@/lib/design-store";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { useParams } from "@tanstack/react-router";

export function ChatDock() {
  const d = useDesign();
  const { id: projectId } = useParams({ strict: false });
  const [value, setValue] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const isRunning = d.gen.active || d.verifying;
  const commandCount = d.chat.filter((e) => e.role === "user").length;

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [d.chat, isRunning]);

  const send = (text: string) => {
    if (isRunning) return;
    const trimmed = text.trim();
    if (!trimmed) return;
    setValue("");

    const lower = trimmed.toLowerCase();
    const activeId = (projectId as string) || d.projectId || "";

    // Built-in quick utility commands (never trigger a full LLM generation or 422 error)
    if (/^(refresh|reload|sync|resync)$/.test(lower)) {
      appendChatNote("user", trimmed);
      if (activeId) {
        appendChatNote("system", "Reloading project from backend…");
        void loadProject(activeId, true);
      } else {
        appendChatNote("system", "No active project to refresh yet.");
      }
      return;
    }
    if (/^(reroute|route|relayout|auto-?layout)$/.test(lower)) {
      appendChatNote("user", trimmed);
      if (activeId) {
        appendChatNote("system", "Re-routing PCB layout…");
        void triggerReroute(activeId);
      } else {
        appendChatNote("system", "Generate a PCB first before re-routing.");
      }
      return;
    }

    // When a board is already loaded, route all natural-language questions & edits
    // through the interactive AI Copilot (auto re-routes & re-verifies live!).
    if (activeId && d.parts.length > 0) {
      void runCopilotChat(trimmed, activeId);
      return;
    }

    if (trimmed.length < 10) {
      appendChatNote("user", trimmed);
      appendChatNote(
        "system",
        "Enter at least 10 characters to generate a new PCB design (e.g. \"5V NE555 LED blinker with USB-C input\").",
      );
      return;
    }

    void runGeneration(trimmed, activeId || crypto.randomUUID());
  };

  return (
    <div className="flex h-full flex-col bg-panel">
      {/* Compact professional console header */}
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border bg-panel-raised/70 px-4">
        <Terminal className="size-3.5 text-teal" />
        <span className="label-mono text-foreground/90">Conversational Editor</span>
        <div className="ml-auto flex items-center gap-2.5">
          {isRunning ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-teal/35 bg-teal/10 px-2.5 py-0.5 font-mono text-[10.5px] font-medium text-teal">
              <Loader2 className="size-3 animate-spin" />
              {d.gen.active ? `Running ${(d.gen.elapsedMs / 1000).toFixed(1)}s` : "Verifying…"}
            </span>
          ) : (
            <span className="font-mono text-[11px] text-muted-foreground">
              {commandCount} {commandCount === 1 ? "prompt" : "prompts"}
            </span>
          )}
        </div>
      </div>

      {/* Transcript area */}
      <div
        ref={scrollRef}
        className="min-h-0 flex-1 space-y-2.5 overflow-y-auto px-4 py-3"
      >
        {d.chat.length === 0 && !isRunning ? (
          <div className="flex h-full items-center justify-center">
            <p className="font-mono text-[12px] text-muted-foreground">
              Enter a prompt below to generate a new PCB or edit the current design.
            </p>
          </div>
        ) : (
          d.chat.map((e, i) => (
            <div
              key={i}
              className={cn("flex", e.role === "user" ? "justify-end" : "justify-start")}
            >
              <div
                className={cn(
                  "max-w-[88%] text-[12.5px] leading-relaxed sm:max-w-[78%]",
                  e.role === "user"
                    ? "rounded-xl rounded-br-sm bg-primary px-3.5 py-2 text-primary-foreground shadow-xs"
                    : "rounded-lg border border-border/70 bg-background/65 px-3 py-1.5 text-foreground/90",
                )}
              >
                {e.role === "system" && (
                  <span className="mr-2 font-mono text-[10.5px] font-semibold tracking-wider text-teal uppercase">
                    FlowCAD
                  </span>
                )}
                <span className="whitespace-pre-wrap">{e.text}</span>
                <span
                  className={cn(
                    "ml-2.5 font-mono text-[10px]",
                    e.role === "user" ? "text-primary-foreground/75" : "text-muted-foreground",
                  )}
                >
                  {e.time}
                </span>
              </div>
            </div>
          ))
        )}

        {isRunning && (
          <div className="flex items-center gap-2 rounded-lg border border-teal/30 bg-teal/6 px-3 py-1.5 font-mono text-[11.5px] text-teal w-fit">
            <Loader2 className="size-3.5 animate-spin" />
            <span>
              {d.gen.active
                ? d.gen.stages.find((s) => s.status === "active")?.running ||
                  "Generating schematic, layout & 3D board…"
                : "FlowCAD Copilot thinking, updating & verifying…"}
            </span>
          </div>
        )}
      </div>

      {/* Clean prompt-only composer with Send / Stop toggle */}
      <form
        onSubmit={(ev) => {
          ev.preventDefault();
          send(value);
        }}
        className="shrink-0 border-t border-border bg-panel-raised/45 px-3 py-2.5 sm:px-4"
      >
        <div className="flex items-center gap-2 rounded-xl border border-border bg-background/85 px-3 py-1.5 transition-colors focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/18">
          <span className="font-mono text-[13px] font-semibold text-teal" aria-hidden="true">
            ›
          </span>
          <input
            ref={inputRef}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            disabled={isRunning}
            aria-label="Enter a PCB prompt or edit command"
            placeholder={isRunning ? "Generation in progress — click Stop to cancel…" : "Enter prompt…"}
            className="min-w-0 flex-1 bg-transparent py-1 font-mono text-[12.5px] text-foreground outline-none placeholder:text-muted-foreground disabled:opacity-65"
          />
          {isRunning ? (
            <Button
              type="button"
              size="sm"
              variant="destructive"
              onClick={stopGeneration}
              aria-label="Stop generation"
              className="h-8 shrink-0 gap-1.5 rounded-lg px-3 font-mono text-[11.5px] font-semibold"
            >
              <Square className="size-3 fill-current" />
              Stop
            </Button>
          ) : (
            <Button
              type="submit"
              size="sm"
              aria-label="Send prompt"
              disabled={!value.trim()}
              className="h-8 shrink-0 gap-1.5 rounded-lg px-3 font-mono text-[11.5px] font-semibold"
            >
              <ArrowUp className="size-3.5" />
              Send
            </Button>
          )}
        </div>
      </form>
    </div>
  );
}
