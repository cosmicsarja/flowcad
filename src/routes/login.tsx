import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { AuthForm, AuthShowcasePanel } from "@/components/flowcad/AuthModal";
import { Logo } from "@/components/flowcad/Logo";
import { ThemeToggle } from "@/components/flowcad/ThemeToggle";
import { useAuth, type AuthModalMode } from "@/lib/auth-context";

export const Route = createFileRoute("/login")({
  validateSearch: (search: Record<string, unknown>) => ({
    mode:
      search["mode"] === "signup" || search["mode"] === "forgot"
        ? (search["mode"] as "signup" | "forgot")
        : ("signin" as const),
  }),
  head: () => ({
    meta: [{ title: "Sign in — FlowCAD" }],
  }),
  component: LoginPage,
});

function LoginPage() {
  const { mode: initialMode } = Route.useSearch();
  const [mode, setMode] = useState<AuthModalMode>(initialMode);
  const { user, loading } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    if (!loading && user) {
      void navigate({ to: "/" });
    }
  }, [loading, user, navigate]);

  return (
    <div className="relative flex min-h-screen flex-col overflow-x-clip bg-background">
      {/* Ambient multicolor glows */}
      <div className="pointer-events-none fixed -top-32 left-1/4 size-96 rounded-full bg-primary/14 blur-3xl" />
      <div className="pointer-events-none fixed right-1/4 -bottom-32 size-96 rounded-full bg-teal/14 blur-3xl" />

      <header className="glass-header sticky top-0 z-30">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4 sm:px-6">
          <Logo />
          <div className="flex items-center gap-2">
            <ThemeToggle />
            <Link
              to="/"
              className="inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-panel/70 px-3 py-1.5 font-mono text-[11px] font-medium text-foreground/80 transition-colors hover:border-primary/45 hover:text-primary"
            >
              <ArrowLeft className="size-3.5" /> Home
            </Link>
          </div>
        </div>
      </header>

      <main className="relative z-10 mx-auto flex w-full max-w-[920px] flex-1 items-center px-4 py-8 sm:px-6 sm:py-12">
        <div className="glass-panel grid w-full grid-cols-1 overflow-hidden rounded-3xl border border-border/90 shadow-[0_32px_80px_-24px_rgba(8,20,40,0.42)] md:grid-cols-[1.06fr_1fr]">
          <div className="hidden md:flex md:flex-col">
            <AuthShowcasePanel />
          </div>
          <div className="flex flex-col justify-center bg-panel/95 p-6 sm:p-9 lg:p-10">
            <div className="mb-5 flex justify-center md:hidden">
              <Logo size="md" />
            </div>
            <AuthForm
              mode={mode}
              onModeChange={setMode}
              onSuccess={() => void navigate({ to: "/" })}
            />
          </div>
        </div>
      </main>
    </div>
  );
}
