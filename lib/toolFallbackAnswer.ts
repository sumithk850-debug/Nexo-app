/**
 * Last-resort answer for a request whose tools already ran but whose model produced no text at all.
 * It is built only from the server-verified tool results, so it never claims more than was verified.
 */

type ParsedResult = { tool: string; verified: boolean; result: Record<string, unknown> };

const SINHALA = /[඀-෿]/;

export function prefersSinhala(text: string): boolean {
  return SINHALA.test(text);
}

function parseResults(contextBlock: string): ParsedResult[] {
  const start = contextBlock.indexOf("[{\"step\"");
  const end = contextBlock.lastIndexOf("\nEND VERIFIED TOOL RESULTS");
  if (start < 0 || end <= start) return [];
  try {
    const parsed = JSON.parse(contextBlock.slice(start, end).trim());
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((item): ParsedResult[] => {
      if (!item || typeof item !== "object" || typeof item.tool !== "string") return [];
      const raw = item.result;
      const result = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
      return [{ tool: item.tool, verified: item.verified !== false, result }];
    });
  } catch {
    return [];
  }
}

function text(value: unknown, max = 300): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

function describeCommandResult(entry: ParsedResult, si: boolean): string[] {
  const { result } = entry;
  const lines: string[] = [];
  const job = (result.job && typeof result.job === "object" ? result.job : {}) as Record<string, unknown>;
  const status = text(job.status, 40);
  const url = text(job.workflowUrl, 300);
  const title = text(job.title, 120);
  if (entry.tool === "kyvorix_run_development_tasks") {
    if (result.code === "approval_required") {
      lines.push(si ? "මේ command එක run කිරීමට ඔබගේ අවසරය අවශ්‍යයි. තවම කිසිවක් run වී නැත." : "Your permission is needed to run this command. Nothing has run yet.");
      if (text(result.summary, 600)) lines.push(text(result.summary, 600));
      return lines;
    }
    if (result.code === "token_required") {
      lines.push(si ? "මෙම repository එකට ආරක්ෂිත token panel එකෙන් 30-දින read-only token එකක් අවශ්‍යයි (chat එකේ paste කරන්න එපා)." : "This repository needs a 30-day read-only token entered in the secure token panel (never in chat).");
      return lines;
    }
    if (result.ok === false) {
      lines.push((si ? "Task එක පටන් ගැනීමට නොහැකි වුණා: " : "The task could not be started: ") + (text(result.error) || "unknown error"));
      return lines;
    }
    lines.push(si
      ? `Task එක GitHub Actions runner එකේ queue කළා${title ? ` (${title})` : ""}. තවම ප්‍රතිඵලයක් නැහැ; Mission Control එකේ සජීවීව බලන්න.`
      : `The task${title ? ` "${title}"` : ""} was queued in the isolated GitHub Actions runner. It has no result yet; follow it live in Mission Control.`);
    if (url) lines.push(url);
    return lines;
  }
  // kyvorix_get_development_task_status
  if (result.ok === false) {
    lines.push((si ? "Task status කියවීමට නොහැකි වුණා: " : "Could not read the task status: ") + (text(result.error) || "unknown error"));
    return lines;
  }
  const finished = result.finished === true;
  lines.push(si
    ? `Task status: ${status || "unknown"}${finished ? " (අවසන්)" : " (තවම දිවෙනවා)"}`
    : `Task status: ${status || "unknown"}${finished ? " (finished)" : " (still running)"}`);
  const failed = result.failedStep && typeof result.failedStep === "object" ? text((result.failedStep as Record<string, unknown>).name, 120) : "";
  if (failed) lines.push((si ? "අසාර්ථක වූ පියවර: " : "Failed step: ") + failed);
  const lastError = text(job.lastError, 400);
  if (lastError) lines.push(lastError);
  const output = text(result.latestOutput, 700);
  if (output) lines.push((si ? "අවසන් output: " : "Latest output: ") + output);
  if (url) lines.push(url);
  return lines;
}

/** Returns a plain-text answer, or "" when there is nothing verified to report. */
export function buildFallbackToolAnswer(contextBlock: string, userMessage: string): string {
  const si = prefersSinhala(userMessage);
  const entries = parseResults(contextBlock);
  if (entries.length === 0) return "";
  const lines: string[] = [];
  for (const entry of entries) {
    if (entry.tool === "kyvorix_run_development_tasks" || entry.tool === "kyvorix_get_development_task_status") {
      lines.push(...describeCommandResult(entry, si));
      continue;
    }
    const error = text(entry.result.error);
    if (!entry.verified || entry.result.ok === false) {
      lines.push((si ? `${entry.tool} සම්පූර්ණ කළ නොහැකි වුණා: ` : `${entry.tool} could not be completed: `) + (error || (si ? "ප්‍රතිඵලය තහවුරු කළ නොහැක." : "the result could not be verified.")));
    } else {
      lines.push(si ? `${entry.tool} සාර්ථකව run වුණා.` : `${entry.tool} ran successfully.`);
    }
  }
  if (lines.length === 0) return "";
  const note = si
    ? "(Model එක පිළිතුරක් ලිව්වේ නැති නිසා, තහවුරු කළ tool ප්‍රතිඵල පමණක් මෙතැන පෙන්වා ඇත. නැවත අහන්න.)"
    : "(The model returned no text, so only the verified tool results are shown. Ask again for more detail.)";
  return lines.join("\n\n") + "\n\n" + note;
}
