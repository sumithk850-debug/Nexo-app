"use client";

import { useEffect, useState } from "react";
import { X, Mail, Lock, Loader2, User, Cake, ArrowLeft, ShieldAlert, Github } from "lucide-react";
import { signIn, signInWithGithub, signInWithGoogle, signUp, updateProfile } from "@/lib/auth";
import { Signal } from "./Signal";

type Mode = "login" | "signup";
type SignupStep = "credentials" | "profile" | "confirm";

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.29A7.19 7.19 0 0 1 4.9 12c0-.79.14-1.57.37-2.29V6.62H1.29A11.99 11.99 0 0 0 0 12c0 1.94.46 3.77 1.29 5.38l3.98-3.09z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
      />
    </svg>
  );
}

export function AuthModal({
  open,
  onClose,
  onSuccess,
  mandatory = false,
  profileOnly = false,
  initialMode = "signup",
  initialFullName = "",
  initialBirthday = "",
}: {
  open: boolean;
  onClose: () => void;
  onSuccess: (isNewUser: boolean) => void;
  mandatory?: boolean;
  profileOnly?: boolean;
  initialMode?: Mode;
  initialFullName?: string;
  initialBirthday?: string;
}) {
  const [mode, setMode] = useState<Mode>(initialMode);
  const [step, setStep] = useState<SignupStep>("credentials");

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState(initialFullName);
  const [birthday, setBirthday] = useState(initialBirthday);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!profileOnly || !open) return;
    setFullName(initialFullName);
    setBirthday(initialBirthday);
    setError("");
  }, [profileOnly, open, initialFullName, initialBirthday]);

  if (!open) return null;

  function resetAll() {
    setMode("signup");
    setStep("credentials");
    setEmail("");
    setPassword("");
    setFullName("");
    setBirthday("");
    setError("");
  }

  function handleClose() {
    if (mandatory) return;
    resetAll();
    onClose();
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    const { data, error: signInError } = await signIn(email, password);
    setLoading(false);
    if (signInError) {
      setError(signInError.message);
      return;
    }
    if (data.user) {
      onSuccess(false);
      handleClose();
    }
  }

  function handleCredentialsNext(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError("Enter a valid email address.");
      return;
    }
    if (password.length < 6) {
      setError("Password must be at least 6 characters.");
      return;
    }
    setEmail(email.trim());
    setStep("profile");
  }

  function handleProfileNext(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setStep("confirm");
  }

  async function handleGoogleSignIn() {
    setError("");
    setLoading(true);
    try {
      const { error: oauthError } = await signInWithGoogle();
      if (oauthError) {
        setLoading(false);
        setError(oauthError.message || "Google sign-in could not be started.");
      }
    } catch {
      setLoading(false);
      setError("Google sign-in could not be started. Please try again.");
    }
  }

    async function handleGitHubSignIn() {
    setError("");
    setLoading(true);
    try {
      const { error: oauthError } = await signInWithGithub();
      if (oauthError) {
        setLoading(false);
        setError(oauthError.message || "GitHub sign-in could not be started.");
      }
    } catch {
      setLoading(false);
      setError("GitHub sign-in could not be started. Please try again.");
    }
  }

  async function handleProfileSave() {
    setError("");
    setLoading(true);
    const { error: profileError } = await updateProfile({ fullName, birthday, profilePrompted: true });
    setLoading(false);
    if (profileError) {
      setError(profileError.message || "Could not save your profile.");
      return;
    }
    onSuccess(false);
    onClose();
  }

  async function handleProfileSkip() {
    setError("");
    setLoading(true);
    const { error: profileError } = await updateProfile({ profilePrompted: true });
    setLoading(false);
    if (profileError) {
      setError(profileError.message || "Could not save your preference. Please try again.");
      return;
    }
    onSuccess(false);
    onClose();
  }

  async function handleConfirm() {
    setError("");
    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setStep("credentials");
      setError("Enter a valid email address before creating your account.");
      return;
    }
    if (password.length < 6) {
      setStep("credentials");
      setError("Your password must be at least 6 characters.");
      return;
    }
    setLoading(true);
    const { data, error: signUpError } = await signUp({
      email: email.trim(),
      password,
      fullName: fullName.trim() || undefined,
      birthday: birthday || undefined,
    });
    setLoading(false);
    if (signUpError) {
      setError(signUpError.message);
      return;
    }
    if (data.session) {
      onSuccess(true);
      handleClose();
      return;
    }
    if (data.user) {
      setError(
        "Account created! Please check your email to confirm your address, then sign in.",
      );
    }
  }

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-void px-4 overflow-hidden">
      {/* Animated Background Bubbles */}
      <div className="absolute inset-0 z-0 overflow-hidden pointer-events-none">
        <div className="absolute top-[-10%] left-[-10%] h-[50%] w-[50%] rounded-full bg-cyan/10 blur-[120px] animate-drift"></div>
        <div className="absolute bottom-[-10%] right-[-10%] h-[50%] w-[50%] rounded-full bg-indigo-500/10 blur-[120px] animate-drift [animation-delay:4s]"></div>
        <div className="absolute top-[20%] right-[10%] h-[30%] w-[30%] rounded-full bg-cyan/5 blur-[100px] animate-pulse"></div>
        <div className="absolute bottom-[20%] left-[10%] h-[30%] w-[30%] rounded-full bg-indigo-500/5 blur-[100px] animate-pulse [animation-delay:2s]"></div>
      </div>

      <div className="relative z-10 w-full max-w-sm rounded-3xl border border-edge bg-panel/80 p-8 shadow-2xl backdrop-blur-xl animate-fade-up">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            {mode === "signup" && step !== "credentials" && (
              <button
                type="button"
                onClick={() => setStep(step === "confirm" ? "profile" : "credentials")}
                className="-ml-2 inline-flex min-h-11 min-w-11 items-center justify-center rounded-full text-ink-faint transition-colors hover:text-ink"
                aria-label="Back"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
            )}
            <Signal size="sm" />
            <span className="font-display text-lg font-black tracking-tight text-ink">
              KYVORIX<span className="text-cyan">AI</span>
            </span>
          </div>
          {!mandatory && (
            <button type="button" onClick={handleClose} className="inline-flex h-11 w-11 items-center justify-center rounded-full text-ink-faint transition-colors hover:text-ink" aria-label="Close">
              <X className="h-5 w-5" />
            </button>
          )}
        </div>

        {profileOnly ? (
          <>
            <h2 className="mt-6 font-display text-2xl font-black text-ink tracking-tight">Personalize your account</h2>
            <p className="mt-1.5 text-sm font-medium text-ink-muted leading-relaxed">Add your name and birthday if you like. Both fields are optional.</p>
            <form onSubmit={(e) => { e.preventDefault(); void handleProfileSave(); }} className="mt-5 space-y-4">
              <div className="group flex items-center gap-3 rounded-2xl border border-edge bg-void/50 px-4 py-3.5">
                <User className="h-4 w-4 text-ink-faint" />
                <input type="text" placeholder="Your name (optional)" value={fullName} onChange={(e) => setFullName(e.target.value)} className="w-full bg-transparent text-sm font-medium text-ink placeholder:text-ink-faint focus:outline-none" />
              </div>
              <div className="group flex items-center gap-3 rounded-2xl border border-edge bg-void/50 px-4 py-3.5">
                <Cake className="h-4 w-4 text-ink-faint" />
                <input type="date" aria-label="Birthday (optional)" value={birthday} onChange={(e) => setBirthday(e.target.value)} className="w-full bg-transparent text-sm font-medium text-ink focus:outline-none" />
              </div>
              {error && <p className="text-xs font-bold text-red-500">{error}</p>}
              <button type="submit" disabled={loading} className="flex w-full items-center justify-center gap-2 rounded-full bg-cyan py-3.5 text-sm font-black uppercase tracking-widest text-void disabled:opacity-60">{loading && <Loader2 className="h-4 w-4 animate-spin" />}Save profile</button>
              <button type="button" onClick={handleProfileSkip} disabled={loading} className="w-full rounded-full border border-edge py-3 text-sm font-bold text-ink-muted hover:text-ink disabled:opacity-60">Skip for now</button>
            </form>
          </>
        ) : mode === "login" ? (
          <>
            <h2 className="mt-6 font-display text-2xl font-black text-ink tracking-tight">Welcome back</h2>
            <p className="mt-1.5 text-sm font-medium text-ink-muted leading-relaxed">Sign in to continue your journey with KYVORIX.</p>

            <div className="mt-7 space-y-2.5">
              <button type="button" onClick={handleGoogleSignIn} disabled={loading} className="flex min-h-11 w-full items-center justify-center gap-2.5 rounded-full border border-edge bg-void py-3.5 text-sm font-black tracking-wide text-ink transition hover:border-cyan/50 disabled:opacity-60">
                <GoogleIcon /> Continue with Google
              </button>
              <button type="button" onClick={handleGitHubSignIn} disabled={loading} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-full border border-edge bg-void py-3.5 text-sm font-black tracking-wide text-ink transition hover:border-cyan/50 disabled:opacity-60">
                <Github className="h-4 w-4" /> Continue with GitHub
              </button>
            </div>
            <p className="mt-3 text-center text-[11px] leading-relaxed text-ink-faint">Already have an email/password account? Sign in with email first, then link GitHub in Settings to keep your existing account and history.</p>
            <div className="mt-4 flex items-center gap-3 text-[10px] font-bold uppercase tracking-widest text-ink-faint"><span className="h-px flex-1 bg-edge" />or use email<span className="h-px flex-1 bg-edge" /></div>
            <form onSubmit={handleLogin} className="mt-4 space-y-4">
              <div className="group flex items-center gap-3 rounded-2xl border border-edge bg-void/50 px-4 py-3.5 transition-all focus-within:border-cyan/50 focus-within:ring-1 focus-within:ring-cyan/50">
                <Mail className="h-4 w-4 text-ink-faint group-focus-within:text-cyan transition-colors" />
                <input
                  type="email"
                  required
                  placeholder="Email address"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full bg-transparent text-sm font-medium text-ink placeholder:text-ink-faint focus:outline-none"
                />
              </div>
              <div className="group flex items-center gap-3 rounded-2xl border border-edge bg-void/50 px-4 py-3.5 transition-all focus-within:border-cyan/50 focus-within:ring-1 focus-within:ring-cyan/50">
                <Lock className="h-4 w-4 text-ink-faint group-focus-within:text-cyan transition-colors" />
                <input
                  type="password"
                  required
                  placeholder="Password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full bg-transparent text-sm font-medium text-ink placeholder:text-ink-faint focus:outline-none"
                />
              </div>

              {error && <p className="text-xs font-bold text-red-500 animate-pulse">{error}</p>}

              <button
                type="submit"
                disabled={loading}
                className="flex w-full items-center justify-center gap-2 rounded-full bg-cyan py-3.5 text-sm font-black uppercase tracking-widest text-void transition-all hover:bg-cyan-dim hover:shadow-lg hover:shadow-cyan/20 active:scale-95 disabled:opacity-60"
              >
                {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                Sign in
              </button>
            </form>
          </>
        ) : (
          <>
            {step === "credentials" && (
              <>
                <h2 className="mt-6 font-display text-2xl font-black text-ink tracking-tight">Create account</h2>
                <p className="mt-1.5 text-sm font-medium text-ink-muted leading-relaxed">Phase 1 — Setup your secure credentials</p>

                <div className="mt-4 flex items-start gap-3 rounded-2xl border border-cyan/20 bg-cyan/5 p-4">
                  <ShieldAlert className="mt-0.5 h-4 w-4 flex-shrink-0 text-cyan" />
                  <p className="text-[11px] font-medium leading-relaxed text-ink-muted">
                    Security protocol: Use a <span className="font-bold text-ink underline decoration-cyan/30">unique password</span> for KYVORIX AI. Do not reuse your email password.
                  </p>
                </div>

                <div className="mt-5 space-y-2.5">
                  <button type="button" onClick={handleGoogleSignIn} disabled={loading} className="flex min-h-11 w-full items-center justify-center gap-2.5 rounded-full border border-edge bg-void py-3.5 text-sm font-black tracking-wide text-ink transition hover:border-cyan/50 disabled:opacity-60">
                    <GoogleIcon /> Continue with Google
                  </button>
                  <button type="button" onClick={handleGitHubSignIn} disabled={loading} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-full border border-edge bg-void py-3.5 text-sm font-black tracking-wide text-ink transition hover:border-cyan/50 disabled:opacity-60">
                    <Github className="h-4 w-4" /> Continue with GitHub
                  </button>
                </div>
                <p className="mt-3 text-center text-[11px] leading-relaxed text-ink-faint">Already have an account? Use Sign in instead, then link GitHub in Settings to keep your existing account and history.</p>
                <div className="mt-4 flex items-center gap-3 text-[10px] font-bold uppercase tracking-widest text-ink-faint"><span className="h-px flex-1 bg-edge" />or sign up with email<span className="h-px flex-1 bg-edge" /></div>
                <form onSubmit={handleCredentialsNext} className="mt-4 space-y-4">
                  <div className="group flex items-center gap-3 rounded-2xl border border-edge bg-void/50 px-4 py-3.5 transition-all focus-within:border-cyan/50">
                    <Mail className="h-4 w-4 text-ink-faint group-focus-within:text-cyan transition-colors" />
                    <input
                      type="email"
                      required
                      placeholder="Email address"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="w-full bg-transparent text-sm font-medium text-ink placeholder:text-ink-faint focus:outline-none"
                    />
                  </div>
                  <div className="group flex items-center gap-3 rounded-2xl border border-edge bg-void/50 px-4 py-3.5 transition-all focus-within:border-cyan/50">
                    <Lock className="h-4 w-4 text-ink-faint group-focus-within:text-cyan transition-colors" />
                    <input
                      type="password"
                      required
                      minLength={6}
                      placeholder="Create a password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full bg-transparent text-sm font-medium text-ink placeholder:text-ink-faint focus:outline-none"
                    />
                  </div>

                  {error && <p className="text-xs font-bold text-red-500">{error}</p>}

                  <button type="submit" className="w-full rounded-full bg-cyan py-3.5 text-sm font-black uppercase tracking-widest text-void transition-all hover:bg-cyan-dim hover:shadow-lg active:scale-95">Continue</button>
                </form>
              </>
            )}

            {step === "profile" && (
              <>
                <h2 className="mt-6 font-display text-2xl font-black text-ink tracking-tight">Tell us more</h2>
                <p className="mt-1.5 text-sm font-medium text-ink-muted leading-relaxed">Phase 2 — Personalize your experience</p>

                <form onSubmit={handleProfileNext} className="mt-5 space-y-4">
                  <div className="group flex items-center gap-3 rounded-2xl border border-edge bg-void/50 px-4 py-3.5 transition-all focus-within:border-cyan/50">
                    <User className="h-4 w-4 text-ink-faint group-focus-within:text-cyan transition-colors" />
                    <input
                      type="text"
                      placeholder="Your full name (optional)"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      className="w-full bg-transparent text-sm font-medium text-ink placeholder:text-ink-faint focus:outline-none"
                    />
                  </div>
                  <div className="group flex items-center gap-3 rounded-2xl border border-edge bg-void/50 px-4 py-3.5 transition-all focus-within:border-cyan/50">
                    <Cake className="h-4 w-4 text-ink-faint group-focus-within:text-cyan transition-colors" />
                    <input
                      type="date"
                      value={birthday}
                      onChange={(e) => setBirthday(e.target.value)}
                      className="w-full bg-transparent text-sm font-medium text-ink focus:outline-none"
                    />
                  </div>

                  {error && <p className="text-xs font-bold text-red-500">{error}</p>}

                  <button
                    type="submit"
                    className="w-full rounded-full bg-cyan py-3.5 text-sm font-black uppercase tracking-widest text-void transition-all hover:bg-cyan-dim hover:shadow-lg active:scale-95"
                  >
                    Continue
                  </button>
                  <button
                    type="button"
                    onClick={() => { setFullName(""); setBirthday(""); setError(""); setStep("confirm"); }}
                    className="min-h-11 w-full rounded-full border border-edge py-3 text-sm font-bold text-ink-muted transition-colors hover:text-ink"
                  >
                    Skip profile details
                  </button>
                </form>
              </>
            )}

            {step === "confirm" && (
              <>
                <h2 className="mt-6 font-display text-2xl font-black text-ink tracking-tight">Review details</h2>
                <p className="mt-1.5 text-sm font-medium text-ink-muted leading-relaxed">Phase 3 — Confirm before initialization</p>

                <div className="mt-5 space-y-3 rounded-2xl border border-edge bg-void/50 p-5 text-sm">
                  <div className="flex justify-between items-center">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">Email</span>
                    <span className="font-bold text-ink">{email}</span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">Identity</span>
                    <span className="font-bold text-ink">{fullName || "Not provided"}</span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">Origin</span>
                    <span className="font-bold text-ink">{birthday || "Not provided"}</span>
                  </div>
                </div>

                {error && <p className="mt-4 text-xs font-bold text-red-500 animate-pulse">{error}</p>}

                <button
                  onClick={handleConfirm}
                  disabled={loading}
                  className="mt-6 flex w-full items-center justify-center gap-2 rounded-full bg-cyan py-3.5 text-sm font-black uppercase tracking-widest text-void transition-all hover:bg-cyan-dim hover:shadow-lg active:scale-95 disabled:opacity-60"
                >
                  {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                  Create account
                </button>
              </>
            )}
          </>
        )}

        {!profileOnly && <p className="mt-6 text-center text-xs font-bold text-ink-muted">
          {mode === "signup" ? "Already a member?" : "New to the nexus?"}{" "}
          <button
            type="button"
            onClick={() => {
              resetAll();
              setMode(mode === "signup" ? "login" : "signup");
            }}
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg px-2 text-cyan hover:underline decoration-cyan/30 underline-offset-4"
          >
            {mode === "signup" ? "Sign in" : "Sign up"}
          </button>
        </p>}
      </div>
    </div>
  );
}
