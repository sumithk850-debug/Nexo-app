"use client";

import { useCallback, useState } from "react";
import { Download, FileText, Play } from "lucide-react";
import { buildProjectPage, zipFiles, type ProjectFile } from "@/lib/appProject";
import { AppPreview } from "./AppPreview";

/** The files of one reply as a project: see them, run them together, or take them as a ZIP. */
export function ProjectCard({ files }: { files: ProjectFile[] }) {
  const [previewing, setPreviewing] = useState(false);
  const close = useCallback(() => setPreviewing(false), []);
  const download = () => {
    const url = URL.createObjectURL(new Blob([zipFiles(files) as unknown as BlobPart], { type: "application/zip" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "kyvorix-project.zip";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const button = "inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-xl text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan";

  return (
    <section aria-label="Project" className="my-3 rounded-2xl border border-edge bg-panel/60 p-3">
      <h3 className="text-sm font-bold text-ink">Project · {files.length} files</h3>
      <ul className="my-2 space-y-1">
        {files.map((file) => (
          <li key={file.path} className="flex items-center gap-2 text-xs">
            <FileText className="h-3.5 w-3.5 shrink-0 text-cyan" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate font-mono text-ink">{file.path}</span>
            <span className="shrink-0 tabular-nums text-ink-faint">{file.content.split("\n").length} {file.content.includes("\n") ? "lines" : "line"}</span>
          </li>
        ))}
      </ul>
      <div className="flex gap-2">
        <button type="button" onClick={() => setPreviewing(true)} className={`${button} bg-cyan text-void`}><Play className="h-4 w-4" /> Run project</button>
        <button type="button" onClick={download} className={`${button} border border-edge text-ink`}><Download className="h-4 w-4" /> ZIP</button>
      </div>
      {previewing && <AppPreview code={buildProjectPage(files)} fileName="project" files={files} onClose={close} />}
    </section>
  );
}
