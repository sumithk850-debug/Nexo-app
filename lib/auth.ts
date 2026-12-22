import { supabase } from "./supabase";
import { applyTheme, getStoredAccent, getStoredTheme, type AccentColor, type Theme } from "./theme";


function applySavedAppearance(metadata: Record<string, unknown> | null | undefined) {
  const themeValues: Theme[] = ["system", "light", "dark", "nebula", "emerald", "matrix", "amethyst", "slate"];
  const accentValues: AccentColor[] = ["cyan", "blue", "purple", "green", "gold", "pink"];
  const theme = themeValues.includes(metadata?.theme_preference as Theme) ? metadata?.theme_preference as Theme : getStoredTheme();
  const accent = accentValues.includes(metadata?.accent_color as AccentColor) ? metadata?.accent_color as AccentColor : getStoredAccent();
  applyTheme(theme, accent);
}

export interface AuthUser {
  id: string;
  email: string;
  fullName?: string;
  avatarUrl?: string;
  birthday?: string;
  profilePrompted?: boolean;
  createdAt?: string;
  plan?: string;
}

export interface SignUpDetails {
  email: string;
  password: string;
  fullName?: string;
  birthday?: string; // YYYY-MM-DD, optional
}

export async function signUp(details: SignUpDetails) {
  const { data, error } = await supabase.auth.signUp({
    email: details.email,
    password: details.password,
    options: {
      data: {
        ...(details.fullName ? { full_name: details.fullName } : {}),
        ...(details.birthday ? { birthday: details.birthday } : {}),
      },
    },
  });
  return { data, error };
}

export async function signIn(email: string, password: string) {
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  return { data, error };
}

export async function signInWithGithub() {
  if (typeof window !== "undefined") {
    window.sessionStorage.setItem("kyvorix.github.profile.pending", "true");
  }
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "github",
    options: { redirectTo: typeof window !== "undefined" ? window.location.origin : undefined },
  });
  if (error && typeof window !== "undefined") {
    window.sessionStorage.removeItem("kyvorix.github.profile.pending");
  }
  return { data, error };
}

export async function linkGithubIdentity() {
  const { data, error } = await supabase.auth.linkIdentity({
    provider: "github",
    options: { redirectTo: typeof window !== "undefined" ? window.location.origin : undefined },
  });
  return { data, error };
}

export async function signInWithGoogle() {
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: typeof window !== "undefined" ? window.location.origin : undefined },
  });
  return { data, error };
}

export async function linkGoogleIdentity() {
  const { data, error } = await supabase.auth.linkIdentity({
    provider: "google",
    options: { redirectTo: typeof window !== "undefined" ? window.location.origin : undefined },
  });
  return { data, error };
}

export async function updateProfile(details: { fullName?: string; birthday?: string; profilePrompted?: boolean }) {
  const data: Record<string, unknown> = {};
  if (details.fullName?.trim()) data.full_name = details.fullName.trim();
  if (details.birthday) data.birthday = details.birthday;
  if (details.profilePrompted !== undefined) data.profile_prompted = details.profilePrompted;
  if (Object.keys(data).length === 0) return { data: null, error: null };
  const { data: userData, error } = await supabase.auth.updateUser({ data });
  return { data: userData, error };
}

export async function signOut() {
  await supabase.auth.signOut();
}

export async function getCurrentUser(): Promise<AuthUser | null> {
  const { data } = await supabase.auth.getUser();
  if (!data.user) return null;
  applySavedAppearance(data.user.user_metadata);
  return { 
    id: data.user.id, 
    email: data.user.email ?? "",
    fullName: data.user.user_metadata?.full_name ?? data.user.user_metadata?.name,
    avatarUrl: typeof data.user.user_metadata?.avatar_url === "string" ? data.user.user_metadata.avatar_url : undefined,
    birthday: data.user.user_metadata?.birthday,
    profilePrompted: data.user.user_metadata?.profile_prompted === true,
    createdAt: data.user.created_at,
    plan: typeof data.user.app_metadata?.plan === "string" ? data.user.app_metadata.plan : typeof data.user.app_metadata?.subscription_tier === "string" ? data.user.app_metadata.subscription_tier : undefined
  };
}

export function onAuthStateChange(callback: (user: AuthUser | null) => void) {
  const { data } = supabase.auth.onAuthStateChange((_event, session) => {
    if (session?.user) {
      applySavedAppearance(session.user.user_metadata);
      callback({ 
        id: session.user.id, 
        email: session.user.email ?? "",
        fullName: session.user.user_metadata?.full_name ?? session.user.user_metadata?.name,
        avatarUrl: typeof session.user.user_metadata?.avatar_url === "string" ? session.user.user_metadata.avatar_url : undefined,
        birthday: session.user.user_metadata?.birthday,
        profilePrompted: session.user.user_metadata?.profile_prompted === true,
        createdAt: session.user.created_at,
        plan: typeof session.user.app_metadata?.plan === "string" ? session.user.app_metadata.plan : typeof session.user.app_metadata?.subscription_tier === "string" ? session.user.app_metadata.subscription_tier : undefined
      });
    } else {
      callback(null);
    }
  });
  return data.subscription;
}
