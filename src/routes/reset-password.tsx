import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { ArrowLeft, KeyRound, Loader2 } from "lucide-react";
import { AuthForm } from "@/components/flowcad/AuthModal";
import { Logo } from "@/components/flowcad/Logo";
import { ThemeToggle } from "@/components/flowcad/ThemeToggle";
import { useAuth, type AuthModalMode } from "@/lib/auth-context";

export const Route = createFileRoute("/reset-password")({
  head: () => ({
    meta: [{ title: "Reset password — FlowCAD" }],
  }),
  component: ResetPasswordPage,
});

function ResetPasswordPage() {
  const { user, loading, isRecovery } = useAuth();
  const [fallbackMode, setFallbackMode] = useState<AuthModalMode>("forgot");
  const navigate = useNavigate();

  const canSetNewPassword = Boolean(user || isRecovery);

  return (
    <div className="relative flex min-h-screen flex-col overflow-x-clip bg-background">
      <div className="pointer-events-none fixed -top-32 left-1/3 size-80 rounded-full bg-primary/14 blur-3xl" />
      <div className="pointer-events-none fixed right-1/3 -bottom-32 size-80 rounded-full bg-teal/14 blur-3xl" />

      <header className="glass-header sticky top-0 z-30">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-4 sm:px-6">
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

      <main className="relative z-10 mx-auto flex w-full max-w-md flex-1 items-center px-4 py-12">
        <div className="glass-panel w-full rounded-3xl border border-border/90 bg-panel/95 p-6 shadow-[0_28px_72px_-20px_rgba(8,20,40,0.4)] sm:p-8">
          {loading ? (
            <div className="flex flex-col items-center gap-3 py-10 text-center text-muted-foreground">
              <Loader2 className="size-6 animate-spin text-teal" />
              <p className="font-mono text-[12px]">Verifying recovery session…</p>
            </div>
          ) : canSetNewPassword ? (
            <>
              <div className="mb-4 flex justify-center">
                <span className="flex size-12 items-center justify-center rounded-2xl border border-teal/35 bg-gradient-to-br from-teal/20 to-primary/15 text-teal shadow-sm">
                  <KeyRound className="size-5" />
                </span>
              </div>
              <AuthForm
                mode="update-password"
                onModeChange={() => void navigate({ to: "/" })}
                onSuccess={() => void navigate({ to: "/" })}
              />
            </>
          ) : (
            <AuthForm
              mode={fallbackMode}
              onModeChange={setFallbackMode}
              onSuccess={() => void navigate({ to: "/" })}
            />
          )}
        </div>
      </main>
    </div>
  );
}
