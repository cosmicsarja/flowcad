import { useEffect, useState, type FormEvent } from "react";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Cpu,
  Eye,
  EyeOff,
  KeyRound,
  Layers,
  Loader2,
  Lock,
  Mail,
  RefreshCw,
  ShieldCheck,
  User,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth, type AuthModalMode } from "@/lib/auth-context";
import { cn } from "@/lib/utils";
import { Logo } from "@/components/flowcad/Logo";

function passwordStrength(pw: string): { score: number; label: string; color: string } {
  if (!pw) return { score: 0, label: "", color: "bg-muted" };
  let score = 0;
  if (pw.length >= 8) score++;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score++;
  if (/\d/.test(pw)) score++;
  if (/[^A-Za-z0-9]/.test(pw) || pw.length >= 12) score++;
  if (score <= 1) return { score: 1, label: "Weak", color: "bg-destructive" };
  if (score === 2) return { score: 2, label: "Fair", color: "bg-amber-500" };
  if (score === 3) return { score: 3, label: "Good", color: "bg-teal" };
  return { score: 4, label: "Strong", color: "bg-emerald-500" };
}

/** Decorative isometric PCB studio artwork for the auth showcase panel. */
export function AuthShowcasePanel({ compact = false }: { compact?: boolean }) {
  return (
    <div
      className={cn(
        "relative flex flex-col justify-between overflow-hidden text-white",
        "bg-[linear-gradient(155deg,#07111e_0%,#0c1f2e_48%,#0a2e2a_100%)]",
        compact ? "p-6" : "p-8 xl:p-10",
      )}
    >
      {/* Ambient studio glows */}
      <div className="pointer-events-none absolute -top-16 -left-12 size-56 rounded-full bg-blue-500/25 blur-3xl" />
      <div className="pointer-events-none absolute -right-14 -bottom-14 size-64 rounded-full bg-emerald-400/22 blur-3xl" />

      {/* Subtle blueprint grid */}
      <svg
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 size-full opacity-[0.12]"
      >
        <defs>
          <pattern id="auth-pcb-grid" width="24" height="24" patternUnits="userSpaceOnUse">
            <path
              d="M 24 0 L 0 0 0 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="0.6"
              className="text-emerald-200"
            />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#auth-pcb-grid)" />
      </svg>

      {/* Top brand */}
      <div className="relative z-10 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="flex size-8 items-center justify-center rounded-lg border border-white/15 bg-white/10 backdrop-blur-md">
            <Cpu className="size-4 text-emerald-300" />
          </div>
          <span className="font-mono text-[14px] font-semibold tracking-wider text-white">
            Flow<span className="text-emerald-300">CAD</span>
          </span>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-400/10 px-2.5 py-0.5 font-mono text-[9.5px] font-medium tracking-widest text-emerald-200 uppercase">
          <span className="size-1.5 animate-pulse rounded-full bg-emerald-300" />
          Cloud Sync
        </span>
      </div>

      {/* Isometric stylized PCB illustration */}
      <div className={cn("relative z-10 my-5", compact ? "my-4" : "my-7")}>
        <svg
          viewBox="0 0 320 190"
          className="mx-auto w-full max-w-[300px] drop-shadow-[0_18px_32px_rgba(0,0,0,0.48)]"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id="pcb-top" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#1f8046" />
              <stop offset="100%" stopColor="#0f542c" />
            </linearGradient>
            <linearGradient id="pcb-edge" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#8d7648" />
              <stop offset="100%" stopColor="#5e4c2a" />
            </linearGradient>
            <linearGradient id="chip-top" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#2c3544" />
              <stop offset="100%" stopColor="#141a24" />
            </linearGradient>
            <linearGradient id="shield-top" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#e2e8f0" />
              <stop offset="100%" stopColor="#94a3b8" />
            </linearGradient>
          </defs>

          {/* Soft board shadow */}
          <ellipse cx="160" cy="166" rx="118" ry="16" fill="#000" opacity="0.35" />

          {/* Board thickness edge */}
          <polygon points="36,102 160,164 160,174 36,112" fill="#4f4024" />
          <polygon points="160,164 284,102 284,112 160,174" fill="url(#pcb-edge)" />

          {/* Top solder mask surface */}
          <polygon
            points="160,40 284,102 160,164 36,102"
            fill="url(#pcb-top)"
            stroke="#59d48c"
            strokeWidth="0.9"
            strokeOpacity="0.65"
          />

          {/* Glowing copper traces */}
          <g fill="none" stroke="#6ee7b7" strokeWidth="1.4" strokeOpacity="0.72">
            <polyline points="88,104 126,85 152,98" />
            <polyline points="118,124 148,109 182,126 218,108" />
            <polyline points="168,86 196,72 222,85" />
            <polyline points="140,136 164,124 190,137" />
          </g>
          <g fill="none" stroke="#60a5fa" strokeWidth="1.1" strokeOpacity="0.6">
            <polyline points="98,94 128,79 156,93" />
            <polyline points="190,118 226,100 246,110" />
          </g>

          {/* Corner mounting holes */}
          {[
            [160, 50],
            [264, 102],
            [160, 154],
            [56, 102],
          ].map(([cx, cy], idx) => (
            <g key={idx}>
              <ellipse cx={cx} cy={cy} rx="6.5" ry="3.8" fill="#d9a648" />
              <ellipse cx={cx} cy={cy} rx="3.8" ry="2.2" fill="#081421" />
            </g>
          ))}

          {/* RF module shield */}
          <g>
            <polygon points="184,78 228,56 260,72 216,94" fill="url(#shield-top)" />
            <polygon points="184,78 216,94 216,104 184,88" fill="#64748b" />
            <polygon points="216,94 260,72 260,82 216,104" fill="#94a3b8" />
            <rect
              x="222"
              y="62"
              width="20"
              height="6"
              rx="1"
              fill="#1e293b"
              opacity="0.3"
              transform="rotate(-26.5 222 62)"
            />
          </g>

          {/* Main QFP MCU */}
          <g>
            <polygon points="122,98 160,79 194,96 156,115" fill="url(#chip-top)" />
            <polygon points="122,98 156,115 156,123 122,106" fill="#0f172a" />
            <polygon points="156,115 194,96 194,104 156,123" fill="#1e293b" />
            <circle cx="158" cy="96" r="2.2" fill="#34d399" opacity="0.9" />
          </g>

          {/* USB-C connector */}
          <g>
            <polygon points="74,98 96,87 110,94 88,105" fill="#cbd5e1" />
            <polygon points="74,98 88,105 88,113 74,106" fill="#64748b" />
            <polygon points="88,105 110,94 110,102 88,113" fill="#94a3b8" />
          </g>

          {/* Small SMD passives & LED */}
          <polygon points="126,126 136,121 144,125 134,130" fill="#c49a6c" />
          <polygon points="142,134 152,129 160,133 150,138" fill="#1e293b" />
          <ellipse cx="114" cy="112" rx="4" ry="2.4" fill="#34d399" />
          <ellipse cx="114" cy="112" rx="7.5" ry="4.5" fill="#34d399" opacity="0.28" />

          {/* Animated signal pulse dots */}
          <circle cx="126" cy="85" r="2.4" fill="#6ee7b7">
            <animate
              attributeName="opacity"
              values="0.3;1;0.3"
              dur="2.2s"
              repeatCount="indefinite"
            />
          </circle>
          <circle cx="196" cy="72" r="2.4" fill="#93c5fd">
            <animate
              attributeName="opacity"
              values="1;0.25;1"
              dur="2.6s"
              repeatCount="indefinite"
            />
          </circle>
        </svg>
      </div>

      {/* Bottom copy & feature chips */}
      <div className="relative z-10 space-y-3.5">
        <div>
          <h3
            className={cn(
              "font-semibold tracking-tight text-white",
              compact ? "text-lg" : "text-2xl",
            )}
          >
            Design real PCBs.
            <br />
            <span className="bg-gradient-to-r from-emerald-300 via-teal-200 to-sky-300 bg-clip-text text-transparent">
              Save every revision.
            </span>
          </h3>
          <p className="mt-1.5 text-[12.5px] leading-relaxed text-slate-300/90">
            Sync schematics, routed layouts, BOMs, and 3D STEP previews securely with Supabase.
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {[
            { icon: ShieldCheck, label: "ERC & DRC" },
            { icon: Layers, label: "KiCad 3D STEP" },
            { icon: Cpu, label: "Gemini · Groq · Meta" },
          ].map(({ icon: Icon, label }) => (
            <span
              key={label}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/8 px-2.5 py-1 font-mono text-[10px] text-slate-200 backdrop-blur-xs"
            >
              <Icon className="size-3 text-emerald-300" />
              {label}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

interface AuthFormProps {
  mode: AuthModalMode;
  onModeChange: (mode: AuthModalMode) => void;
  onSuccess?: () => void;
}

export function AuthForm({ mode, onModeChange, onSuccess }: AuthFormProps) {
  const { signIn, signUp, requestPasswordReset, updatePassword, resendConfirmation } = useAuth();

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [resending, setResending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [sentKind, setSentKind] = useState<"confirm" | "reset" | "password-updated" | null>(null);

  useEffect(() => {
    setError(null);
    setNotice(null);
    setSentKind(null);
  }, [mode]);

  const strength = passwordStrength(password);
  const unconfirmedHint = Boolean(error && error.toLowerCase().includes("verify your email"));

  const handleResend = async () => {
    if (!email.trim()) {
      setError("Enter your email address first to resend the confirmation link.");
      return;
    }
    setResending(true);
    setError(null);
    const res = await resendConfirmation(email);
    setResending(false);
    if (res.error) setError(res.error);
    else
      setNotice(`Confirmation email re-sent to ${email.trim()}. Check your inbox and spam folder.`);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    if (mode === "update-password") {
      if (password.length < 8) {
        setError("New password must be at least 8 characters long.");
        return;
      }
      if (password !== confirmPassword) {
        setError("Passwords do not match.");
        return;
      }
      setBusy(true);
      const res = await updatePassword(password);
      setBusy(false);
      if (res.error) {
        setError(res.error);
        return;
      }
      setPassword("");
      setConfirmPassword("");
      setSentKind("password-updated");
      return;
    }

    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError("Please enter a valid email address.");
      return;
    }

    if (mode === "forgot") {
      setBusy(true);
      const res = await requestPasswordReset(email);
      setBusy(false);
      if (res.error) {
        setError(res.error);
        return;
      }
      setSentKind("reset");
      return;
    }

    if (mode === "signup") {
      if (fullName.trim().length < 2) {
        setError("Please enter your full name.");
        return;
      }
      if (password.length < 8) {
        setError("Password must be at least 8 characters long.");
        return;
      }
      if (password !== confirmPassword) {
        setError("Passwords do not match.");
        return;
      }
      setBusy(true);
      const res = await signUp(email, password, fullName);
      setBusy(false);
      if (res.error) {
        setError(res.error);
        return;
      }
      if (res.needsEmailConfirmation) {
        setSentKind("confirm");
        return;
      }
      onSuccess?.();
      return;
    }

    if (!password) {
      setError("Please enter your password.");
      return;
    }
    setBusy(true);
    const res = await signIn(email, password);
    setBusy(false);
    if (res.error) {
      setError(res.error);
      return;
    }
    onSuccess?.();
  };

  if (sentKind === "confirm") {
    return (
      <div className="space-y-4 py-4 text-center">
        <div className="mx-auto flex size-14 items-center justify-center rounded-2xl border border-teal/35 bg-gradient-to-br from-teal/20 to-primary/15 text-teal shadow-sm">
          <Mail className="size-6" />
        </div>
        <div>
          <h3 className="text-xl font-semibold tracking-tight text-foreground">
            Confirm your email
          </h3>
          <p className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground">
            We sent a verification link to{" "}
            <span className="font-mono font-medium text-foreground">{email.trim()}</span>. Open it
            to activate your FlowCAD account.
          </p>
        </div>
        {notice && (
          <p className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-[12px] text-emerald-700 dark:text-emerald-300">
            {notice}
          </p>
        )}
        {error && (
          <p className="rounded-xl border border-destructive/35 bg-destructive/10 px-3 py-2 text-[12px] text-destructive">
            {error}
          </p>
        )}
        <div className="flex flex-col gap-2 pt-2">
          <Button
            type="button"
            variant="outline"
            disabled={resending}
            onClick={() => void handleResend()}
            className="h-10 gap-2 rounded-xl"
          >
            {resending ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <RefreshCw className="size-4" />
            )}
            Resend confirmation email
          </Button>
          <Button
            type="button"
            onClick={() => onModeChange("signin")}
            className="h-10 rounded-xl bg-gradient-to-r from-primary to-teal text-white shadow-sm hover:opacity-95"
          >
            Back to Sign in
          </Button>
        </div>
      </div>
    );
  }

  if (sentKind === "reset") {
    return (
      <div className="space-y-4 py-4 text-center">
        <div className="mx-auto flex size-14 items-center justify-center rounded-2xl border border-primary/35 bg-gradient-to-br from-primary/20 to-teal/15 text-primary shadow-sm">
          <KeyRound className="size-6" />
        </div>
        <div>
          <h3 className="text-xl font-semibold tracking-tight text-foreground">Check your inbox</h3>
          <p className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground">
            If an account exists for{" "}
            <span className="font-mono font-medium text-foreground">{email.trim()}</span>, we sent a
            secure reset link. Follow it to choose a new password.
          </p>
        </div>
        <Button
          type="button"
          className="h-10 w-full rounded-xl bg-gradient-to-r from-primary to-teal text-white shadow-sm hover:opacity-95"
          onClick={() => onModeChange("signin")}
        >
          Back to Sign in
        </Button>
      </div>
    );
  }

  if (sentKind === "password-updated") {
    return (
      <div className="space-y-4 py-4 text-center">
        <div className="mx-auto flex size-14 items-center justify-center rounded-2xl border border-emerald-500/35 bg-emerald-500/15 text-emerald-600 shadow-sm dark:text-emerald-400">
          <CheckCircle2 className="size-6" />
        </div>
        <div>
          <h3 className="text-xl font-semibold tracking-tight text-foreground">Password updated</h3>
          <p className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground">
            Your FlowCAD password has been changed successfully.
          </p>
        </div>
        <Button
          type="button"
          className="h-10 w-full rounded-xl bg-gradient-to-r from-primary to-teal text-white shadow-sm hover:opacity-95"
          onClick={() => {
            if (onSuccess) onSuccess();
            else onModeChange("signin");
          }}
        >
          Continue to FlowCAD
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Title block */}
      <div className="space-y-1">
        {mode === "forgot" && (
          <button
            type="button"
            onClick={() => onModeChange("signin")}
            className="mb-1.5 inline-flex cursor-pointer items-center gap-1.5 font-mono text-[11px] font-medium text-muted-foreground transition-colors hover:text-primary"
          >
            <ArrowLeft className="size-3.5" /> Back to sign in
          </button>
        )}
        <h3 className="text-[22px] font-semibold tracking-tight text-foreground">
          {mode === "signin" && "Welcome back"}
          {mode === "signup" && "Create your account"}
          {mode === "forgot" && "Reset password"}
          {mode === "update-password" && "Set new password"}
        </h3>
        <p className="text-[13px] text-muted-foreground">
          {mode === "signin" && "Sign in to access your saved PCB projects and history."}
          {mode === "signup" && "Start designing and syncing hardware projects in seconds."}
          {mode === "forgot" && "Enter your account email and we'll send a recovery link."}
          {mode === "update-password" && "Choose a strong password with at least 8 characters."}
        </p>
      </div>

      {/* Sliding segmented switcher */}
      {(mode === "signin" || mode === "signup") && (
        <div className="relative grid grid-cols-2 rounded-xl border border-border/80 bg-muted/50 p-1">
          <span
            aria-hidden="true"
            className={cn(
              "pointer-events-none absolute top-1 bottom-1 w-[calc(50%-4px)] rounded-lg border border-border/70 bg-background shadow-sm transition-transform duration-200 ease-out",
              mode === "signup" ? "translate-x-[calc(100%+4px)]" : "translate-x-1",
            )}
          />
          <button
            type="button"
            onClick={() => onModeChange("signin")}
            className={cn(
              "relative z-10 cursor-pointer rounded-lg py-1.5 font-mono text-[11.5px] font-semibold tracking-wider uppercase transition-colors",
              mode === "signin" ? "text-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            Sign in
          </button>
          <button
            type="button"
            onClick={() => onModeChange("signup")}
            className={cn(
              "relative z-10 cursor-pointer rounded-lg py-1.5 font-mono text-[11.5px] font-semibold tracking-wider uppercase transition-colors",
              mode === "signup" ? "text-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            Sign up
          </button>
        </div>
      )}

      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5" noValidate>
        {mode === "signup" && (
          <div className="space-y-1.5">
            <Label
              htmlFor="auth-name"
              className="font-mono text-[10.5px] font-medium tracking-wider text-foreground/80 uppercase"
            >
              Full name
            </Label>
            <div className="group relative">
              <User className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground transition-colors group-focus-within:text-primary" />
              <Input
                id="auth-name"
                type="text"
                autoComplete="name"
                placeholder="Alex Engineer"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                disabled={busy}
                className="h-11 rounded-xl border-border/90 bg-background/75 pl-10 text-[13.5px] transition-all focus-visible:border-primary focus-visible:bg-background focus-visible:ring-3 focus-visible:ring-primary/15"
              />
            </div>
          </div>
        )}

        {mode !== "update-password" && (
          <div className="space-y-1.5">
            <Label
              htmlFor="auth-email"
              className="font-mono text-[10.5px] font-medium tracking-wider text-foreground/80 uppercase"
            >
              Email address
            </Label>
            <div className="group relative">
              <Mail className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground transition-colors group-focus-within:text-primary" />
              <Input
                id="auth-email"
                type="email"
                autoComplete="email"
                placeholder="you@company.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={busy}
                className="h-11 rounded-xl border-border/90 bg-background/75 pl-10 text-[13.5px] transition-all focus-visible:border-primary focus-visible:bg-background focus-visible:ring-3 focus-visible:ring-primary/15"
              />
            </div>
          </div>
        )}

        {mode !== "forgot" && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label
                htmlFor="auth-password"
                className="font-mono text-[10.5px] font-medium tracking-wider text-foreground/80 uppercase"
              >
                {mode === "update-password" ? "New password" : "Password"}
              </Label>
              {mode === "signin" && (
                <button
                  type="button"
                  onClick={() => onModeChange("forgot")}
                  className="cursor-pointer font-mono text-[11px] font-medium text-primary transition-colors hover:text-teal hover:underline"
                >
                  Forgot password?
                </button>
              )}
            </div>
            <div className="group relative">
              <Lock className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground transition-colors group-focus-within:text-primary" />
              <Input
                id="auth-password"
                type={showPassword ? "text" : "password"}
                autoComplete={mode === "signin" ? "current-password" : "new-password"}
                placeholder={mode === "signin" ? "Enter your password" : "At least 8 characters"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={busy}
                className="h-11 rounded-xl border-border/90 bg-background/75 pr-10 pl-10 text-[13.5px] transition-all focus-visible:border-primary focus-visible:bg-background focus-visible:ring-3 focus-visible:ring-primary/15"
              />
              <button
                type="button"
                aria-label={showPassword ? "Hide password" : "Show password"}
                onClick={() => setShowPassword((v) => !v)}
                className="absolute top-1/2 right-2.5 -translate-y-1/2 cursor-pointer rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
              >
                {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </button>
            </div>

            {(mode === "signup" || mode === "update-password") && password.length > 0 && (
              <div className="flex items-center gap-2 pt-0.5">
                <div className="grid flex-1 grid-cols-4 gap-1">
                  {[1, 2, 3, 4].map((step) => (
                    <span
                      key={step}
                      className={cn(
                        "h-1.5 rounded-full transition-all duration-200",
                        step <= strength.score ? strength.color : "bg-border",
                      )}
                    />
                  ))}
                </div>
                <span className="font-mono text-[10.5px] font-medium text-muted-foreground">
                  {strength.label}
                </span>
              </div>
            )}
          </div>
        )}

        {(mode === "signup" || mode === "update-password") && (
          <div className="space-y-1.5">
            <Label
              htmlFor="auth-confirm-password"
              className="font-mono text-[10.5px] font-medium tracking-wider text-foreground/80 uppercase"
            >
              Confirm password
            </Label>
            <div className="group relative">
              <Lock className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground transition-colors group-focus-within:text-primary" />
              <Input
                id="auth-confirm-password"
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                placeholder="Re-enter password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                disabled={busy}
                className="h-11 rounded-xl border-border/90 bg-background/75 pl-10 text-[13.5px] transition-all focus-visible:border-primary focus-visible:bg-background focus-visible:ring-3 focus-visible:ring-primary/15"
              />
            </div>
          </div>
        )}

        {error && (
          <div className="space-y-2 rounded-xl border border-destructive/35 bg-destructive/10 px-3.5 py-2.5 text-[12.5px] text-destructive">
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 size-4 shrink-0" />
              <span>{error}</span>
            </div>
            {unconfirmedHint && (
              <button
                type="button"
                disabled={resending}
                onClick={() => void handleResend()}
                className="ml-6 inline-flex cursor-pointer items-center gap-1.5 font-mono text-[11px] font-semibold underline"
              >
                {resending && <Loader2 className="size-3 animate-spin" />}
                Resend verification link
              </button>
            )}
          </div>
        )}

        {notice && (
          <div className="flex items-start gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2.5 text-[12.5px] text-emerald-700 dark:text-emerald-300">
            <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
            <span>{notice}</span>
          </div>
        )}

        <Button
          type="submit"
          disabled={busy}
          className="h-11 w-full gap-2 rounded-xl bg-gradient-to-r from-primary via-primary to-teal text-[13.5px] font-semibold text-white shadow-[0_10px_24px_-8px_rgba(37,99,235,0.5)] transition-all hover:-translate-y-0.5 hover:shadow-[0_14px_28px_-8px_rgba(13,148,136,0.55)] active:translate-y-0 disabled:hover:translate-y-0"
        >
          {busy ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <>
              <span>
                {mode === "signin" && "Sign in to FlowCAD"}
                {mode === "signup" && "Create free account"}
                {mode === "forgot" && "Send reset link"}
                {mode === "update-password" && "Update password"}
              </span>
              <ArrowRight className="size-4" />
            </>
          )}
        </Button>
      </form>

      <div className="flex items-center justify-center gap-1.5 pt-1 text-[11px] text-muted-foreground">
        <ShieldCheck className="size-3.5 text-teal" />
        <span className="font-mono">Secured by Supabase Auth</span>
      </div>
    </div>
  );
}

export function AuthModal() {
  const { modalOpen, modalMode, setModalMode, closeAuthModal } = useAuth();

  return (
    <Dialog open={modalOpen} onOpenChange={(open) => !open && closeAuthModal()}>
      <DialogContent className="glass-panel max-w-[820px] gap-0 overflow-hidden rounded-3xl border border-border/90 p-0 shadow-[0_32px_90px_-20px_rgba(8,20,40,0.55)]">
        <DialogHeader className="sr-only">
          <DialogTitle>
            {modalMode === "signup"
              ? "Create FlowCAD Account"
              : modalMode === "forgot"
                ? "Reset Password"
                : modalMode === "update-password"
                  ? "Update Password"
                  : "Sign in to FlowCAD"}
          </DialogTitle>
          <DialogDescription>
            Sign in or create an account to save and sync your PCB projects in Supabase.
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-1 md:grid-cols-[1.02fr_1fr]">
          {/* Left studio showcase (desktop) */}
          <div className="hidden md:flex md:flex-col">
            <AuthShowcasePanel compact />
          </div>

          {/* Right auth form panel */}
          <div className="flex flex-col justify-center bg-panel/95 p-6 sm:p-8">
            <div className="mb-5 flex justify-center md:hidden">
              <Logo size="md" />
            </div>
            <AuthForm mode={modalMode} onModeChange={setModalMode} onSuccess={closeAuthModal} />
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
