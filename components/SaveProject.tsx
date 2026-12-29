"use client";

import { useEffect, useState } from "react";
import { Save } from "lucide-react";
import { authenticatedFetch } from "@/lib/authFetch";
import type { ProjectFile } from "@/lib/appProject";
import { defaultProjectName, EXPORT_PROJECT_EVENT } from "@/lib/studioProject";

/** Saves the files being previewed. Saving under an existing name adds a new version. */
export function SaveProject({ files, onExport }: { files: ProjectFile[]; onExport: () => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(() => defaultProjectName(files));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const [saved, setSaved] = useState<string[]>([]);
  const exists = saved.includes(name.replace(/\s+/g, " ").trim());

  // Two apps can share a default title, so say when saving will add to a project that is already there.
  useEffect(() => {
    if (!open) return;
    void authenticatedFetch("/api/studio/projects", { cache: "no-store" })
      .then(async (res) => { if (res.ok) setSaved((await res.json()).projects.map((project: { name: string }) => project.name)); })
      .catch(() => {});
  }, [open]);

  const save = async () => {
    setBusy(true);
    setMessage("");
    const res = await authenticatedFetch("/api/studio/projects", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, files }) }).catch(() => null);
    const data = await res?.json().catch(() => null);
    setBusy(false);
    if (res?.ok) setSaved((names) => [...names, data.name]);
    setMessage(res?.ok ? `Saved “${data.name}” (version ${data.version}).` : data?.error ?? "Could not reach the server.");
  };

  return (
    <>
      <button type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open} className="inline-flex h-10 items-center gap-1.5 rounded-lg px-2 text-xs font-semibold text-ink-muted hover:bg-panel hover:text-ink">
        <Save className="h-4 w-4" /> Save
      </button>
      {open && (
        <form onSubmit={(event) => { event.preventDefault(); void save(); }} className="absolute inset-x-2 top-14 z-10 rounded-2xl border border-edge bg-panel-raised p-3 shadow-xl">
          <label className="block text-[11px] font-semibold text-ink-muted">
            Project name
            <input value={name} maxLength={80} onChange={(event) => setName(event.target.value)} className="mt-1 h-10 w-full rounded-lg border border-edge bg-void px-3 text-sm text-ink" />
          </label>
          <button type="submit" disabled={busy || !name.trim()} className="mt-2 h-10 w-full rounded-xl bg-cyan text-sm font-bold text-void disabled:opacity-50">{busy ? "Saving…" : exists ? "Save as new version" : "Save project"}</button>
          {exists && <p className="mt-1 text-[11px] leading-4 text-ink-muted">A project with this name already exists. Change the name to keep them apart.</p>}
          <button
            type="button"
            disabled={!name.trim()}
            onClick={() => { window.dispatchEvent(new CustomEvent(EXPORT_PROJECT_EVENT, { detail: { name, files } })); onExport(); }}
            className="mt-2 h-10 w-full rounded-xl border border-edge text-sm font-semibold text-ink disabled:opacity-50"
          >
            Prepare GitHub pull request
          </button>
          <p className="mt-1 text-[11px] leading-4 text-ink-faint">Nothing is pushed until you approve it in the chat.</p>
          {message && <p role="status" className="mt-2 text-xs text-ink">{message}</p>}
        </form>
      )}
    </>
  );
}
