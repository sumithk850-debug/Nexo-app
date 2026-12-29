"use client";

import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Loader2, MessageSquare, Play, Trash2, X } from "lucide-react";
import { authenticatedFetch } from "@/lib/authFetch";
import { buildProjectPage, type ProjectFile } from "@/lib/appProject";
import { FIX_PREVIEW_EVENT } from "@/lib/appPreview";
import { EXPORT_PROJECT_EVENT, OPEN_PROJECTS_EVENT } from "@/lib/studioProject";
import { AppPreview } from "./AppPreview";

type Project = { id: string; name: string; version: number; created_at: string };

const failure = async (res: Response) => (await res.json().catch(() => null))?.error ?? "Something went wrong.";

/** "My projects": run a saved app, continue working on it in the chat, or delete it. */
export function ProjectsPanel() {
  const [open, setOpen] = useState(false);
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [error, setError] = useState("");
  const [running, setRunning] = useState<{ name: string; files: ProjectFile[] } | null>(null);
  const [confirming, setConfirming] = useState("");
  const closePreview = useCallback(() => setRunning(null), []);

  const load = useCallback(async () => {
    setError("");
    const res = await authenticatedFetch("/api/studio/projects", { cache: "no-store" }).catch(() => null);
    if (res?.ok) setProjects((await res.json()).projects);
    else {
      setProjects([]);
      setError(res ? await failure(res) : "Could not reach the server.");
    }
  }, []);

  useEffect(() => {
    const onOpen = () => { setOpen(true); setProjects(null); void load(); };
    // Exporting continues in the chat, so this screen gets out of the way.
    const onExport = () => { setOpen(false); setRunning(null); };
    window.addEventListener(OPEN_PROJECTS_EVENT, onOpen);
    window.addEventListener(EXPORT_PROJECT_EVENT, onExport);
    return () => {
      window.removeEventListener(OPEN_PROJECTS_EVENT, onOpen);
      window.removeEventListener(EXPORT_PROJECT_EVENT, onExport);
    };
  }, [load]);

  const files = async (project: Project): Promise<ProjectFile[] | null> => {
    const res = await authenticatedFetch(`/api/studio/projects?id=${project.id}`, { cache: "no-store" }).catch(() => null);
    if (res?.ok) return (await res.json()).project.files;
    setError(res ? await failure(res) : "Could not reach the server.");
    return null;
  };

  const continueInChat = async (project: Project) => {
    const list = await files(project);
    if (!list) return;
    const blocks = list.map((f) => `\`\`\`\`${f.path.split(".").pop()} ${f.path}\n${f.content}\n\`\`\`\``).join("\n\n");
    const message = `This is my saved project "${project.name}". Keep these files in mind and ask me what to change.\n\n${blocks}`;
    // The chat cannot store a longer message, and would drop one sent while a reply is still being written.
    if (message.length > 100_000) return setError("This project is too large to open in the chat.");
    window.dispatchEvent(new CustomEvent(FIX_PREVIEW_EVENT, { detail: message }));
    setOpen(false);
  };

  const remove = async (project: Project) => {
    if (confirming !== project.name) return setConfirming(project.name);
    setConfirming("");
    const res = await authenticatedFetch(`/api/studio/projects?name=${encodeURIComponent(project.name)}`, { method: "DELETE" }).catch(() => null);
    if (!res?.ok) return setError(res ? await failure(res) : "Could not reach the server.");
    await load();
  };

  if (!open) return null;
  const button = "inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-edge px-3 text-xs font-semibold text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan";
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="My projects" className="fixed inset-0 z-[150] flex flex-col bg-void">
      <header className="flex items-center justify-between border-b border-edge bg-panel-raised px-3 py-2">
        <h2 className="text-sm font-bold text-ink">My projects</h2>
        <button type="button" onClick={() => setOpen(false)} aria-label="Close projects" className="flex h-10 w-10 items-center justify-center text-ink-muted"><X className="h-5 w-5" /></button>
      </header>
      <div className="mx-auto min-h-0 w-full max-w-2xl flex-1 overflow-auto p-3">
        {error && <p role="alert" className="mb-2 rounded-xl border border-rose-400/30 p-3 text-xs text-rose-200">{error}</p>}
        {projects === null && <Loader2 className="mx-auto mt-8 h-5 w-5 animate-spin text-cyan" />}
        {projects?.length === 0 && !error && <p className="mt-8 text-center text-sm text-ink-muted">No saved projects yet. Run an app and press Save.</p>}
        <ul className="space-y-2">
          {projects?.map((project) => (
            <li key={project.id} className="rounded-2xl border border-edge bg-panel/60 p-3">
              <p className="truncate text-sm font-semibold text-ink">{project.name}</p>
              <p className="text-[11px] text-ink-faint">Version {project.version} · {new Date(project.created_at).toLocaleDateString()}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" className={button} onClick={async () => { const list = await files(project); if (list) setRunning({ name: project.name, files: list }); }}><Play className="h-3.5 w-3.5" /> Run</button>
                <button type="button" className={button} onClick={() => void continueInChat(project)}><MessageSquare className="h-3.5 w-3.5" /> Edit in chat</button>
                <button type="button" className={`${button} ${confirming === project.name ? "text-rose-300" : ""}`} onClick={() => void remove(project)}><Trash2 className="h-3.5 w-3.5" /> {confirming === project.name ? "Tap again to delete" : "Delete"}</button>
              </div>
            </li>
          ))}
        </ul>
      </div>
      {running && <AppPreview code={buildProjectPage(running.files) || running.files[0].content} fileName={running.name} files={running.files} onClose={closePreview} />}
    </div>,
    document.body,
  );
}
