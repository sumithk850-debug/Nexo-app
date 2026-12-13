"use client";

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { Bell, CalendarDays, ChevronRight, Clock3, Mail, Settings, ShieldCheck, User, X, Loader2, LogOut, Camera, Trash2 } from "lucide-react";
import { supabase } from "@/lib/supabase";
import type { AuthUser } from "@/lib/auth";

type Announcement = {
  id: string;
  title: string;
  message: string;
  is_active: boolean;
  created_at: string;
  version: string | null;
  image_url: string | null;
  video_url: string | null;
};

export function ProfilePanel({
  open,
  user,
  onClose,
  onOpenSettings,
  onSignOut,
}: {
  open: boolean;
  user: AuthUser | null;
  onClose: () => void;
  onOpenSettings: () => void;
  onSignOut: () => void;
}) {
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [avatarUrl, setAvatarUrl] = useState(user?.avatarUrl ?? "");
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarError, setAvatarError] = useState("");
  const avatarInput = useRef<HTMLInputElement>(null);

  useEffect(() => { setAvatarUrl(user?.avatarUrl ?? ""); }, [user?.id, user?.avatarUrl]);

  async function handleAvatarChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { setAvatarError("Choose an image smaller than 5 MB."); return; }
    if (file.type !== "image/jpeg" && file.type !== "image/png") { setAvatarError("Only JPG and PNG images are supported."); return; }
    setAvatarBusy(true); setAvatarError("");
    try {
      const body = new FormData(); body.append("file", file);
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData.session?.access_token) throw new Error("Please sign in again to change your profile photo.");
      const response = await fetch("/api/profile/avatar", { method: "POST", body, headers: { Authorization: `Bearer ${sessionData.session.access_token}` } });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || typeof result.avatarUrl !== "string") throw new Error(result.error ?? "Could not update your profile image.");
      setAvatarUrl(result.avatarUrl);
    } catch (uploadError) { setAvatarError(uploadError instanceof Error ? uploadError.message : "Could not update your profile image."); }
    finally { setAvatarBusy(false); }
  }

  async function handleAvatarRemove() {
    setAvatarBusy(true); setAvatarError("");
    try {
      const { data } = await supabase.auth.getSession();
      if (!data.session?.access_token) throw new Error("Please sign in again to remove your profile photo.");
      const response = await fetch("/api/profile/avatar", { method: "DELETE", headers: { Authorization: `Bearer ${data.session.access_token}` } });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error ?? "Could not remove your profile image.");
      setAvatarUrl("");
    } catch (removeError) { setAvatarError(removeError instanceof Error ? removeError.message : "Could not remove your profile image."); }
    finally { setAvatarBusy(false); }
  }

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    async function loadAnnouncements() {
      setLoading(true);
      setError("");
      const { data, error: queryError } = await supabase
        .from("announcements")
        .select("id, title, message, is_active, created_at, version, image_url, video_url")
        .order("created_at", { ascending: false });
      if (cancelled) return;
      if (queryError) {
        setError("Announcements could not be loaded. Please try again later.");
        setAnnouncements([]);
      } else {
        setAnnouncements((data ?? []) as Announcement[]);
      }
      setLoading(false);
    }
    void loadAnnouncements();
    return () => { cancelled = true; };
  }, [open]);

  if (!open) return null;

  const joinedDate = user?.createdAt
    ? new Date(user.createdAt).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" })
    : "Not available";
  const displayName = user?.fullName?.trim() || "Name not added";

  return (
    <div className="fixed inset-0 z-[120] flex justify-end bg-black/55 backdrop-blur-sm" onClick={onClose}>
      <section
        id="kyvorix-profile-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="kyvorix-profile-title"
        className="flex h-full w-full max-w-xl flex-col border-l border-edge bg-panel shadow-2xl animate-fade-left"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="flex items-center justify-between border-b border-edge px-5 py-4 sm:px-7">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center overflow-hidden rounded-xl border border-cyan/25 bg-cyan/10 text-cyan">{avatarUrl ? <img src={avatarUrl} alt="" className="h-full w-full object-cover" /> : <User className="h-5 w-5" />}</div>
            <div>
              <h2 id="kyvorix-profile-title" className="font-display text-lg font-bold text-ink">Your Profile</h2>
              <p className="text-xs text-ink-muted">Account details and KYVORIX updates</p>
            </div>
          </div>
          <button type="button" autoFocus onClick={onClose} className="rounded-lg p-2 text-ink-faint transition hover:bg-void hover:text-ink" aria-label="Close profile"><X className="h-5 w-5" /></button>
        </header>

        <div className="flex-1 space-y-7 overflow-y-auto px-5 py-6 sm:px-7">
          <section>
            <div className="mb-3 flex items-center justify-between">
              <h3 className="font-display text-sm font-bold text-ink">Account information</h3>
              <span className="rounded-full border border-emerald-400/20 bg-emerald-400/10 px-2 py-1 text-[10px] font-semibold text-emerald-300">Signed in</span>
            </div>
            <div className="overflow-hidden rounded-2xl border border-edge bg-void/35">
              <div className="flex flex-wrap items-center gap-4 border-b border-edge p-4">
                <div className="relative shrink-0">
                  <div className="flex h-16 w-16 items-center justify-center overflow-hidden rounded-full border-2 border-cyan/35 bg-cyan/10 text-cyan shadow-[0_0_24px_rgba(0,229,255,0.12)]">
                    {avatarUrl ? <img src={avatarUrl} alt="Your profile avatar" className="h-full w-full object-cover" /> : <User className="h-7 w-7" />}
                  </div>
                  <button type="button" onClick={() => avatarInput.current?.click()} disabled={avatarBusy} aria-label="Change profile photo" className="absolute -bottom-1 -right-1 flex h-8 w-8 items-center justify-center rounded-full border-2 border-panel bg-cyan text-white shadow-lg transition hover:scale-105 disabled:opacity-50"><Camera className="h-4 w-4" /></button>
                  <input ref={avatarInput} type="file" accept="image/jpeg,image/png" className="hidden" onChange={handleAvatarChange} />
                </div>
                <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold text-ink">{displayName}</p><p className="text-xs text-ink-muted">KYVORIX AI account</p><p className="mt-1 text-[10px] text-ink-faint">JPG or PNG · Up to 5 MB</p></div>
                {avatarUrl && <button type="button" onClick={handleAvatarRemove} disabled={avatarBusy} className="flex items-center gap-1.5 rounded-lg border border-edge px-2.5 py-2 text-xs text-ink-muted transition hover:border-rose-400/40 hover:text-rose-300 disabled:opacity-50"><Trash2 className="h-3.5 w-3.5" />Remove</button>}
                {avatarBusy && <span role="status" className="text-xs text-cyan">Saving photo…</span>}
                {avatarError && <p role="alert" className="w-full text-xs text-rose-300">{avatarError}</p>}
              </div>
              <div className="grid gap-0 sm:grid-cols-2">
                <div className="flex min-w-0 items-start gap-2.5 border-b border-edge p-4 sm:border-r"><Mail className="mt-0.5 h-4 w-4 flex-shrink-0 text-cyan" /><div className="min-w-0"><p className="text-[10px] uppercase tracking-wider text-ink-faint">Email address</p><p className="mt-1 break-all text-xs font-medium text-ink">{user?.email || "Not available"}</p></div></div>
                <div className="flex items-start gap-2.5 border-b border-edge p-4"><CalendarDays className="mt-0.5 h-4 w-4 flex-shrink-0 text-cyan" /><div><p className="text-[10px] uppercase tracking-wider text-ink-faint">Member since</p><p className="mt-1 text-xs font-medium text-ink">{joinedDate}</p></div></div>
                <div className="flex items-start gap-2.5 border-b border-edge p-4 sm:border-b-0 sm:border-r"><Clock3 className="mt-0.5 h-4 w-4 flex-shrink-0 text-cyan" /><div><p className="text-[10px] uppercase tracking-wider text-ink-faint">Birthday</p><p className="mt-1 text-xs font-medium text-ink">{user?.birthday || "Not added"}</p></div></div>
                <div className="flex items-start gap-2.5 p-4"><ShieldCheck className="mt-0.5 h-4 w-4 flex-shrink-0 text-cyan" /><div><p className="text-[10px] uppercase tracking-wider text-ink-faint">Account</p><p className="mt-1 text-xs font-medium text-ink">Authenticated with Supabase</p></div></div>
              </div>
            </div>
            <button type="button" onClick={onOpenSettings} className="mt-3 flex w-full items-center justify-between rounded-xl border border-edge px-4 py-3 text-sm font-medium text-ink transition hover:border-cyan/35 hover:bg-void/35">
              <span className="flex items-center gap-2"><Settings className="h-4 w-4 text-cyan" />Account settings</span><ChevronRight className="h-4 w-4 text-ink-faint" />
            </button>
          </section>

          <section>
            <div className="mb-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2"><Bell className="h-4 w-4 text-cyan" /><h3 className="font-display text-sm font-bold text-ink">Announcements</h3></div>
              <span className="rounded-full border border-edge px-2 py-1 text-[10px] text-ink-muted">{announcements.length} updates</span>
            </div>
            <p className="mb-4 text-xs leading-relaxed text-ink-muted">KYVORIX product updates saved in the announcements archive, including previous releases.</p>
            {loading ? (
              <div className="flex items-center gap-2 rounded-xl border border-edge p-4 text-sm text-ink-muted"><Loader2 className="h-4 w-4 animate-spin text-cyan" />Loading announcements…</div>
            ) : error ? (
              <p role="alert" className="rounded-xl border border-rose-400/20 bg-rose-400/5 p-4 text-xs text-rose-300">{error}</p>
            ) : announcements.length === 0 ? (
              <p className="rounded-xl border border-edge p-4 text-xs text-ink-muted">No announcements have been saved yet.</p>
            ) : (
              <div className="space-y-3">
                {announcements.map((item) => (
                  <article key={item.id} className="overflow-hidden rounded-2xl border border-edge bg-void/30">
                    <div className="flex items-start justify-between gap-3 border-b border-edge px-4 py-3">
                      <div className="min-w-0"><h4 className="text-sm font-semibold leading-snug text-ink">{item.title}</h4><p className="mt-1 text-[10px] text-ink-faint">{new Date(item.created_at).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" })}{item.version ? ` · v${item.version}` : ""}</p></div>
                      <span className={`shrink-0 rounded-full px-2 py-1 text-[9px] font-semibold ${item.is_active ? "bg-emerald-400/10 text-emerald-300" : "bg-edge text-ink-faint"}`}>{item.is_active ? "Current" : "Archive"}</span>
                    </div>
                    <div className="whitespace-pre-line px-4 py-4 text-xs leading-relaxed text-ink-muted">{item.message}</div>
                    {item.image_url && <div className="px-4 pb-4"><img src={item.image_url} alt={item.title} loading="lazy" className="max-h-64 w-full rounded-xl border border-edge object-contain" /></div>}
                    {item.video_url && <div className="px-4 pb-4"><video src={item.video_url} controls muted playsInline preload="metadata" className="w-full rounded-xl border border-edge bg-black" /></div>}
                  </article>
                ))}
              </div>
            )}
          </section>
        </div>

        <footer className="border-t border-edge bg-panel px-5 py-4 sm:px-7">
          <button type="button" onClick={onSignOut} className="flex w-full items-center justify-center gap-2 rounded-xl border border-edge px-4 py-3 text-sm font-semibold text-ink-muted transition hover:border-rose-400/30 hover:bg-rose-400/5 hover:text-rose-300"><LogOut className="h-4 w-4" />Sign out</button>
        </footer>
      </section>
    </div>
  );
}
