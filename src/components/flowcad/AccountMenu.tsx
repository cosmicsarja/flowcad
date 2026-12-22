import { useNavigate } from "@tanstack/react-router";
import { ChevronDown, FolderOpen, KeyRound, LogIn, LogOut, Sparkles, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAuth } from "@/lib/auth-context";

function initials(name?: string | null, email?: string | null): string {
  const src = (name || email || "U").trim();
  const parts = src.split(/[\s@._-]+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0]![0]}${parts[1]![0]}`.toUpperCase();
  return src.slice(0, 2).toUpperCase();
}

export function AccountMenu({ compact = false }: { compact?: boolean }) {
  const { user, profile, loading, openAuthModal, signOut } = useAuth();
  const navigate = useNavigate();

  if (loading) {
    return (
      <div
        className="h-8 w-24 animate-pulse rounded-full border border-border/60 bg-muted/40"
        aria-hidden="true"
      />
    );
  }

  if (!user) {
    return (
      <div className="flex items-center gap-1.5">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => openAuthModal("signin")}
          className="h-8 gap-1.5 rounded-full border border-border/80 bg-panel/70 px-3 text-[12px] font-medium backdrop-blur-xs transition-all hover:border-primary/45 hover:bg-panel hover:text-primary"
        >
          <LogIn className="size-3.5" />
          <span>Sign in</span>
        </Button>
        {!compact && (
          <Button
            size="sm"
            onClick={() => openAuthModal("signup")}
            className="hidden h-8 gap-1.5 rounded-full bg-gradient-to-r from-primary to-teal px-3 text-[12px] font-semibold text-white shadow-sm transition-all hover:opacity-95 hover:shadow-md sm:inline-flex"
          >
            <UserPlus className="size-3.5" />
            <span>Sign up</span>
          </Button>
        )}
      </div>
    );
  }

  const displayName =
    profile?.full_name ||
    (typeof user.user_metadata?.["full_name"] === "string"
      ? user.user_metadata["full_name"]
      : null) ||
    user.email?.split("@")[0] ||
    "Account";

  const avatarLetters = initials(displayName, user.email);
  const used = profile?.generations_this_month ?? 0;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="flex h-8 cursor-pointer items-center gap-2 rounded-full border border-border/90 bg-panel/85 pr-2 pl-1 text-left shadow-xs backdrop-blur-xs transition-all hover:border-primary/50 hover:bg-panel"
          aria-label="Open account menu"
        >
          <span className="relative flex size-6 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-primary to-teal font-mono text-[10px] font-semibold text-white">
            {avatarLetters}
            <span className="absolute -right-0.5 -bottom-0.5 size-2 rounded-full border border-background bg-emerald-400" />
          </span>
          {!compact && (
            <span className="hidden max-w-[116px] truncate text-[12px] font-medium text-foreground sm:inline">
              {displayName}
            </span>
          )}
          <ChevronDown className="size-3 text-muted-foreground" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="glass-panel w-64 rounded-2xl border border-border/90 p-2 shadow-2xl"
      >
        <DropdownMenuLabel className="px-2.5 py-2 font-normal">
          <div className="flex items-center gap-2.5">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-primary to-teal font-mono text-[12px] font-semibold text-white shadow-sm">
              {avatarLetters}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-semibold text-foreground">{displayName}</p>
              <p className="truncate font-mono text-[10.5px] text-muted-foreground">{user.email}</p>
            </div>
          </div>
          <div className="mt-3 space-y-1.5 rounded-xl border border-teal/25 bg-teal/8 px-2.5 py-2">
            <div className="flex items-center justify-between font-mono text-[10px] text-teal">
              <span className="inline-flex items-center gap-1">
                <Sparkles className="size-3" /> Monthly builds
              </span>
              <span className="font-semibold">{used} used</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-teal/15">
              <div
                className="h-full rounded-full bg-gradient-to-r from-primary to-teal transition-all"
                style={{ width: `${Math.min(100, Math.max(8, used * 10))}%` }}
              />
            </div>
          </div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator className="my-1.5" />
        <DropdownMenuItem
          className="cursor-pointer gap-2.5 rounded-xl px-2.5 py-2"
          onClick={() => void navigate({ to: "/", hash: "projects" })}
        >
          <FolderOpen className="size-4 text-muted-foreground" />
          <span className="text-[13px]">Saved projects</span>
        </DropdownMenuItem>
        <DropdownMenuItem
          className="cursor-pointer gap-2.5 rounded-xl px-2.5 py-2"
          onClick={() => openAuthModal("update-password")}
        >
          <KeyRound className="size-4 text-muted-foreground" />
          <span className="text-[13px]">Change password</span>
        </DropdownMenuItem>
        <DropdownMenuSeparator className="my-1.5" />
        <DropdownMenuItem
          className="cursor-pointer gap-2.5 rounded-xl px-2.5 py-2 text-destructive focus:bg-destructive/10 focus:text-destructive"
          onClick={() => void signOut()}
        >
          <LogOut className="size-4" />
          <span className="text-[13px]">Sign out</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
