import { useState, type FormEvent, type ReactNode } from "react";
import { useRouterState } from "@tanstack/react-router";
import {
  AlertCircle,
  ArrowRight,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  ShieldCheck,
} from "lucide-react";
import { AuthForm, AuthShowcasePanel } from "@/components/flowcad/AuthModal";
import { Logo } from "@/components/flowcad/Logo";
import { ThemeToggle } from "@/components/flowcad/ThemeToggle";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth, type AuthModalMode } from "@/lib/auth-context";

const PUBLIC_PATHS = new Set(["/login", "/reset-password"]);

export function TeamAccessGate({ children }: { children: ReactNode }) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const { user, loading, teamVerified, teamChecking, verifyTeamCode, signOut } = useAuth();
  const [authMode, setAuthMode] = useState<AuthModalMode>("signin");
  const [code, setCode] = useState("");
  const [showCode, setShowCode] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Allow dedicated auth routes (e.g. password reset links from email) directly
  if (PUBLIC_PATHS.has(pathname)) {
    return <>{children}</>;
  }

  // Wait for auth + team verification state so protected workspace never flashes
  if (loading || (user && teamChecking)) {
    return (
      <div className="relative flex min-h-screen flex-col items-center justify-center bg-background px-4">
        <div className="cad-grid pointer-events-none absolute inset-0 opacity-30" />
        <div className="glass-panel relative z-10 flex flex-col items-center gap-4 rounded-3xl border border-border/80 px-10 py-8 shadow-2xl">
          <Logo size="lg" />
          <div className="flex items-center gap-2 font-mono text-[12px] text-muted-foreground">
            <Loader2 className="size-4 animate-spin text-teal" />
            <span>Checking team access…</span>
          </div>
        </div>
      </div>
    );
  }

  // Step 1: Must sign in or sign up before accessing FlowCAD
  if (!user) {
    return (
      <div className="relative flex min-h-screen flex-col bg-background">
        <div className="cad-grid pointer-events-none absolute inset-0 opacity-30" />
        <div className="pointer-events-none absolute top-10 left-1/4 size-80 rounded-full bg-primary/12 blur-3xl" />
        <div className="pointer-events-none absolute right-1/4 bottom-10 size-80 rounded-full bg-teal/12 blur-3xl" />

        <div className="relative z-10 flex justify-end px-6 pt-5">
          <ThemeToggle />
        </div>

        <main className="relative z-10 flex flex-1 items-center justify-center px-4 pb-10">
          <div className="glass-panel grid w-full max-w-[900px] grid-cols-1 overflow-hidden rounded-3xl border border-border/90 shadow-[0_32px_90px_-24px_rgba(8,20,40,0.45)] md:grid-cols-[1.04fr_1fr]">
            <div className="hidden md:flex md:flex-col">
              <AuthShowcasePanel />
            </div>

            <div className="flex flex-col justify-center bg-panel/95 p-6 sm:p-9">
              <div className="mb-4 flex items-center justify-center md:justify-start">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-teal/35 bg-teal/10 px-3 py-1 font-mono text-[10px] font-semibold tracking-widest text-teal uppercase">
                  <Lock className="size-3" /> Private Team Workspace
                </span>
              </div>
              <div className="mb-4 flex justify-center md:hidden">
                <Logo size="md" />
              </div>
              <AuthForm mode={authMode} onModeChange={setAuthMode} />
            </div>
          </div>
        </main>
      </div>
    );
  }

  // Step 2: Signed-in teammate must verify the server-side secret team code
  if (!teamVerified) {
    const handleVerify = async (e: FormEvent) => {
      e.preventDefault();
      setError(null);
      setVerifying(true);
      const res = await verifyTeamCode(code);
      setVerifying(false);
      if (res.error) {
        setError(res.error);
      } else {
        setCode("");
      }
    };

    return (
      <div className="relative flex min-h-screen flex-col bg-background">
        <div className="cad-grid pointer-events-none absolute inset-0 opacity-30" />
        <div className="pointer-events-none absolute top-14 left-1/3 size-72 rounded-full bg-primary/14 blur-3xl" />
        <div className="pointer-events-none absolute right-1/3 bottom-14 size-72 rounded-full bg-teal/14 blur-3xl" />

        <div className="relative z-10 flex items-center justify-between px-6 pt-5">
          <Logo size="md" />
          <ThemeToggle />
        </div>

        <main className="relative z-10 flex flex-1 items-center justify-center px-4 pb-12">
          <div className="glass-panel w-full max-w-[440px] rounded-3xl border border-border/90 bg-panel/95 p-7 shadow-[0_32px_90px_-24px_rgba(8,20,40,0.45)] sm:p-9">
            <div className="mx-auto mb-5 flex size-14 items-center justify-center rounded-2xl border border-teal/30 bg-teal/12 text-teal shadow-inner">
              <KeyRound className="size-7" />
            </div>

            <div className="text-center">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/25 bg-primary/10 px-2.5 py-0.5 font-mono text-[9.5px] font-semibold tracking-widest text-primary uppercase">
                <ShieldCheck className="size-3" /> Step 2 · Team Verification
              </span>
              <h1 className="mt-3 text-xl font-semibold tracking-tight text-foreground">
                Enter Team Secret Code
              </h1>
              <p className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground">
                Signed in as{" "}
                <span className="font-mono text-[12px] font-medium text-foreground">
                  {user.email}
                </span>
                . Enter your team&apos;s access code to unlock FlowCAD.
              </p>
            </div>

            <form onSubmit={(e) => void handleVerify(e)} className="mt-6 space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="team-access-code" className="text-[12.5px] font-medium">
                  Secret access code
                </Label>
                <div className="relative">
                  <Lock className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    id="team-access-code"
                    type={showCode ? "text" : "password"}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    autoFocus
                    required
                    maxLength={32}
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    placeholder="••••••"
                    className="h-12 rounded-xl pr-11 pl-10 text-center font-mono text-[18px] tracking-[0.35em]"
                  />
                  <button
                    type="button"
                    aria-label={showCode ? "Hide code" : "Show code"}
                    onClick={() => setShowCode((s) => !s)}
                    className="absolute top-1/2 right-3 -translate-y-1/2 cursor-pointer text-muted-foreground transition-colors hover:text-foreground"
                  >
                    {showCode ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                  </button>
                </div>
              </div>

              {error && (
                <div className="flex items-start gap-2 rounded-xl border border-destructive/35 bg-destructive/10 px-3.5 py-2.5 text-[12.5px] text-destructive">
                  <AlertCircle className="mt-0.5 size-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <Button
                type="submit"
                disabled={verifying || !code.trim()}
                className="h-11 w-full gap-2 rounded-xl bg-gradient-to-r from-primary via-primary to-teal text-[13.5px] font-semibold text-white shadow-[0_10px_24px_-8px_rgba(37,99,235,0.5)] transition-all hover:-translate-y-0.5 hover:shadow-[0_14px_28px_-8px_rgba(13,148,136,0.55)] disabled:hover:translate-y-0"
              >
                {verifying ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <>
                    <span>Unlock FlowCAD</span>
                    <ArrowRight className="size-4" />
                  </>
                )}
              </Button>
            </form>

            <div className="mt-5 flex items-center justify-center border-t border-border/60 pt-4">
              <button
                type="button"
                onClick={() => void signOut()}
                className="inline-flex cursor-pointer items-center gap-1.5 font-mono text-[11.5px] text-muted-foreground transition-colors hover:text-foreground"
              >
                <LogOut className="size-3.5" />
                Sign out or switch account
              </button>
            </div>
          </div>
        </main>
      </div>
    );
  }

  return <>{children}</>;
}
