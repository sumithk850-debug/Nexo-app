// KYVORIX AI — GitHub context helper
// CRITICAL: server-only. This reads the user's GitHub connection (access token +
// selected repo) from Supabase and optionally pulls file contents from the
// GitHub API, so that this context can be injected into the chat model's
// system prompt. Never import this into a "use client" file.

import { createClient } from "@supabase/supabase-js";
import { createInstallationAccessToken, githubApiHeaders, resolveGithubConnectionCredential } from "@/lib/githubApp.server";
import {
  MAX_AUTO_FILE_CHARS,
  MAX_AUTO_TOTAL_CHARS,
  chooseAutoFiles,
  isRepositoryQuestion,
  summarizeTree,
} from "@/lib/githubRepoHeuristics";

const GITHUB_API = "https://api.github.com";
// A normal application page can exceed 40KB. Preserve a substantially larger
// verified source window so the model can inspect the complete file in the
// common case instead of analysing a misleading prefix.
const MAX_FILE_BYTES = 200_000;
const MAX_FILES_PER_REQUEST = 4;

const GITHUB_READ_MAX_ATTEMPTS = 4;
const GITHUB_READ_TIMEOUT_MS = 180_000;
const GITHUB_RETRY_DELAYS_MS = [1_500, 4_000, 9_000] as const;

interface GithubConnection {
  access_token: string;
  selected_repo: string | null;
  github_username: string | null;
  installation_id: string | null;
}

interface RepoTreeEntry {
  path: string;
  type: "blob" | "tree";
}

function shouldRetryGithubRead(status: number): boolean {
  return status === 0 || status === 408 || status === 429 || status >= 500;
}

function githubHeaders(accessToken: string): HeadersInit {
  return {
    Authorization: `Bearer ${accessToken}`,
    Accept: "application/vnd.github+json",
  };
}

async function fetchGithubRead(url: string, accessToken: string): Promise<Response | null> {
  let lastResponse: Response | null = null;

  for (let attempt = 0; attempt < GITHUB_READ_MAX_ATTEMPTS; attempt++) {
    try {
      const response = await fetch(url, {
        headers: githubHeaders(accessToken),
        cache: "no-store",
        signal: AbortSignal.timeout(GITHUB_READ_TIMEOUT_MS),
      });
      lastResponse = response;
      if (response.ok || !shouldRetryGithubRead(response.status) || attempt === GITHUB_READ_MAX_ATTEMPTS - 1) {
        return response;
      }
    } catch (error) {
      console.warn(`[github-context] Read attempt ${attempt + 1}/${GITHUB_READ_MAX_ATTEMPTS} failed:`, error);
      if (attempt === GITHUB_READ_MAX_ATTEMPTS - 1) return null;
    }

    const delay = GITHUB_RETRY_DELAYS_MS[attempt] ?? GITHUB_RETRY_DELAYS_MS.at(-1)!;
    await new Promise((resolve) => setTimeout(resolve, delay));
  }

  return lastResponse;
}

export interface GithubContextResult {
  connected: boolean;
  repoFullName: string | null;
  canWrite: boolean | null;
  contextBlock: string; // ready to append to the system prompt, empty if nothing to add
  /** Paths whose current content was actually fetched for this chat turn. */
  fetchedFilePaths: string[];
}

function getSupabaseAdmin() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );
}

async function getConnection(userId: string): Promise<GithubConnection | null> {
  const supabase = getSupabaseAdmin();
  const { data } = await supabase
    .from("github_connections")
    .select("access_token, selected_repo, github_username, installation_id")
    .eq("user_id", userId)
    .maybeSingle();

  return data ?? null;
}

// Pulls the repo's default branch tree (paths only, not content) so the model
// knows what files exist without us shipping every file's contents up front.
async function fetchRepoTree(
  repoFullName: string,
  accessToken: string
): Promise<RepoTreeEntry[]> {
  try {
    const repoRes = await fetchGithubRead(`${GITHUB_API}/repos/${repoFullName}`, accessToken);
    if (!repoRes?.ok) return [];
    const repoJson = await repoRes.json();
    const defaultBranch = repoJson.default_branch ?? "main";

    const treeRes = await fetchGithubRead(
      `${GITHUB_API}/repos/${repoFullName}/git/trees/${defaultBranch}?recursive=1`,
      accessToken,
    );
    if (!treeRes?.ok) return [];
    const treeJson = await treeRes.json();
    if (!Array.isArray(treeJson.tree)) return [];

    return treeJson.tree
      .filter((entry: any) => entry.type === "blob")
      .map((entry: any) => ({ path: entry.path, type: "blob" as const }));
  } catch (err) {
    console.error("[github-context] Failed to fetch repo tree:", err);
    return [];
  }
}

// Fetches raw file content for a specific path in the repo, base64-decoded.
async function fetchFileContent(
  repoFullName: string,
  filePath: string,
  accessToken: string
): Promise<string | null> {
  try {
    const encodedPath = filePath.split("/").map(encodeURIComponent).join("/");
    const res = await fetchGithubRead(`${GITHUB_API}/repos/${repoFullName}/contents/${encodedPath}`, accessToken);
    if (!res?.ok) return null;
    const json = await res.json();
    if (!json.content || json.encoding !== "base64") return null;

    const decoded = Buffer.from(json.content, "base64").toString("utf-8");
    if (decoded.length > MAX_FILE_BYTES) {
      return `${decoded.slice(0, MAX_FILE_BYTES)}\n\n... [verified source exceeds the safe single-read window: ${decoded.length} bytes total]`;
    }
    return decoded;
  } catch (err) {
    console.error(`[github-context] Failed to fetch file ${filePath}:`, err);
    return null;
  }
}

// Very simple heuristic to spot file paths the user is asking about in their
// message, e.g. "explain lib/urlReader.server.ts" or "fix the route.ts in api/chat".
// This is intentionally conservative: exact-match against the tree paths only,
// so it never guesses a path that doesn't actually exist in the repo.
function extractReferencedPaths(userText: string, treePaths: string[]): string[] {
  const found: string[] = [];
  for (const path of treePaths) {
    const fileName = path.split("/").pop();
    if (!fileName) continue;
    // A bare, very common file name (route.ts, page.tsx, index.ts...) exists in
    // many folders, so matching on it alone pulls in the wrong file. Those only
    // count when the user typed enough of the path to disambiguate.
    const isAmbiguous = treePaths.filter((p) => p.endsWith(`/${fileName}`) || p === fileName).length > 1;
    const matches = userText.includes(path) || (!isAmbiguous && userText.includes(fileName));
    if (matches) {
      found.push(path);
      if (found.length >= MAX_FILES_PER_REQUEST) break;
    }
  }
  return found;
}

// Main entry point used by chat/route.ts. Given the userId and the latest
// user message, returns a ready-to-inject system prompt block describing the
// active repo, its file structure, and the content of any files the user
// appears to be referencing directly.
export async function buildGithubContext(
  userId: string | undefined,
  latestUserMessage: string
): Promise<GithubContextResult> {
  if (!userId) {
    return { connected: false, repoFullName: null, canWrite: null, contextBlock: "", fetchedFilePaths: [] };
  }

  const connection = await getConnection(userId);
  if (!connection) {
    const contextBlock = isRepositoryQuestion(latestUserMessage)
      ? "\n\nGITHUB IS NOT CONNECTED for this user. If they ask about their repository or code, tell them plainly to open Integrations → GitHub and connect it (then choose a repository). Do not invent repository contents."
      : "";
    return { connected: false, repoFullName: null, canWrite: null, contextBlock, fetchedFilePaths: [] };
  }
  let repoFullName: string | null = connection.selected_repo;
  let credential = await resolveGithubConnectionCredential({
    installationId: connection.installation_id,
    encryptedOAuthToken: connection.access_token,
  });
  if (!credential) {
    return {
      connected: true,
      repoFullName,
      canWrite: null,
      contextBlock: `\\n\\nGitHub is connected, but its saved credentials could not be used. Ask the user to reconnect GitHub in Integrations.`,
      fetchedFilePaths: [],
    };
  }

  if (connection.installation_id && credential.source !== "github-app") {
    return {
      connected: true, repoFullName, canWrite: null,
      contextBlock: "\\n\\nThe GitHub App installation credential is unavailable. Do not fall back to broader OAuth access; ask the user to reconnect the GitHub App.",
      fetchedFilePaths: [],
    };
  }

  if (!repoFullName) {
    if (credential.source !== "github-app" || !connection.installation_id) {
      return { connected: true, repoFullName: null, canWrite: null, contextBlock: `\\n\\nGitHub is connected. No repository is selected, so repository access is available through the linked GitHub account. The user can mention a repository name to target it, or choose one in Settings.`, fetchedFilePaths: [] };
    }
    try {
      const available: any[] = [];
      for (let page = 1; page <= 100; page += 1) {
        const response = await fetchGithubRead(`${GITHUB_API}/installation/repositories?per_page=100&page=${page}`, credential.token);
        if (!response?.ok) throw new Error("Could not list installed repositories.");
        const payload = await response.json();
        const batch = Array.isArray(payload.repositories) ? payload.repositories : null;
        if (!batch) throw new Error("GitHub returned an invalid installed repository list.");
        available.push(...batch);
        if (batch.length < 100) break;
      }
      const message = latestUserMessage.toLowerCase();
      const exactMatches = available.filter((item: any) => typeof item.full_name === "string" && message.includes(item.full_name.toLowerCase()));
      const shortMatches = available.filter((item: any) => typeof item.name === "string" && new RegExp("(^|[^a-z0-9_.-])" + item.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "([^a-z0-9_.-]|$)", "i").test(latestUserMessage));
      const mentioned = exactMatches.length === 1 ? exactMatches[0] : exactMatches.length > 1 ? null : shortMatches.length === 1 ? shortMatches[0] : null;
      if (mentioned?.full_name) repoFullName = mentioned.full_name;
      else {
        const names = available.map((item: any) => item.full_name).filter((name: unknown): name is string => typeof name === "string");
        const listing = names.length ? names.join(", ") : "No repositories are currently included in the GitHub App installation.";
        return { connected: true, repoFullName: null, canWrite: null, contextBlock: `\\n\\nGITHUB IS CONNECTED. No single repository is selected in Settings, so KYVORIX has access to ALL repositories included in the GitHub App installation. Available repositories: ${listing}. If the user asks for work on a particular repository, identify it from the message or use GitHub tools across the installation; do not ask them to select one in Settings.`, fetchedFilePaths: [] };
      }
    } catch {
      return { connected: true, repoFullName: null, canWrite: null, contextBlock: `\\n\\nGitHub is connected and no repository is selected. All repositories granted to the GitHub App installation are in scope, but the repository inventory could not be loaded for this turn. Do not say no repositories are available; retry the installed repository listing when needed.`, fetchedFilePaths: [] };
    }
  }

  if (!repoFullName) {
    return { connected: true, repoFullName: null, canWrite: null, contextBlock: "\\n\\nGitHub is connected and all installed repositories are in scope.", fetchedFilePaths: [] };
  }

  if (connection.installation_id && credential.source === "github-app") {
    const access = await fetchGithubRead(`${GITHUB_API}/repos/${repoFullName}`, credential.token);
    if (!access?.ok) {
      return { connected: true, repoFullName, canWrite: null, contextBlock: `\\n\\nThe selected repository is not included in the GitHub App installation. Do not use OAuth to bypass the App repository boundary.`, fetchedFilePaths: [] };
    }
    const metadata = await access.json() as { id?: number };
    if (!Number.isSafeInteger(metadata.id)) {
      return { connected: true, repoFullName, canWrite: null, contextBlock: `\\n\\nGitHub did not return a valid repository identifier for the selected repository.`, fetchedFilePaths: [] };
    }
    const scoped = await createInstallationAccessToken(connection.installation_id, [metadata.id as number]);
    credential = { token: scoped.token, source: "github-app", expiresAt: scoped.expiresAt };
  }

  // Verify effective push permission. Prefer the scoped GitHub App token,
  // but use the user's encrypted PAT/OAuth credential if the App is read-only.
  let canWrite: boolean | null = null;
  try {
    const permissionResponse = await fetchGithubRead(`${GITHUB_API}/repos/${repoFullName}`, credential.token);
    if (permissionResponse?.ok) {
      const permissionData = await permissionResponse.json();
      canWrite = permissionData?.permissions?.push === true;
    }
  } catch {
    canWrite = null;
  }

  let tree = await fetchRepoTree(repoFullName, credential.token);
  // An App installation may be valid but not include the selected repository.
  // Retry with the existing encrypted OAuth connection without exposing either
  // credential to the client or the model.

  if (tree.length === 0) {
    // Repo is selected but we couldn't read it (bad token, repo deleted, etc.)
    // Tell the model plainly rather than pretending nothing is connected.
    return {
      connected: true,
      repoFullName,
      canWrite: null,
      contextBlock: `\n\nThe user has repository "${repoFullName}" selected as active, but it could not be read right now (permissions or connectivity issue). Let the user know you couldn't access repo contents this turn, rather than assuming or inventing file contents.`,
      fetchedFilePaths: [],
    };
  }

  const treePaths = tree.map((entry) => entry.path);
  const namedPaths = extractReferencedPaths(latestUserMessage, treePaths);
  // Nothing named? For a question about the repository, read the key files
  // ourselves instead of leaving the assistant blind.
  const autoSelected = namedPaths.length === 0 && isRepositoryQuestion(latestUserMessage);
  const referencedPaths = autoSelected ? chooseAutoFiles(latestUserMessage, treePaths) : namedPaths;

  let fileContentsBlock = "";
  let fetchedFilePaths: string[] = [];
  let unreadableFilePaths: string[] = [];
  if (referencedPaths.length > 0) {
    const fetchedFiles = await Promise.all(
      referencedPaths.map(async (path) => ({
        path,
        content: await fetchFileContent(repoFullName, path, credential.token),
      }))
    );
    let usableFiles = fetchedFiles.filter((f) => f.content !== null);
    unreadableFilePaths = fetchedFiles.filter((f) => f.content === null).map((file) => file.path);
    if (autoSelected) {
      // Keep automatic reads small enough for the prompt, and never report an
      // automatic read failure as if the user had asked for that file.
      unreadableFilePaths = [];
      let budget = MAX_AUTO_TOTAL_CHARS;
      usableFiles = usableFiles.flatMap((file) => {
        if (budget <= 0) return [];
        const content = (file.content as string).slice(0, Math.min(MAX_AUTO_FILE_CHARS, budget));
        budget -= content.length;
        const cut = (file.content as string).length > content.length;
        return [{ path: file.path, content: cut ? `${content}\n\n... [truncated for this summary read]` : content }];
      });
    }
    if (usableFiles.length > 0) {
      fetchedFilePaths = usableFiles.map((file) => file.path);
      fileContentsBlock = usableFiles
        .map((f) => `--- FILE: ${f.path} ---\n${f.content}`)
        .join("\n\n");
    }
  }

  const treeSummary = summarizeTree(treePaths);

  const writeCapability = canWrite === true
    ? `VERIFIED WRITE ACCESS: The connected server-held GitHub credential has effective push permission for this selected repository. The AI may prepare repository-wide file create/edit/delete changes through KYVORIX's existing proposal workflow. The user must approve the exact proposal before any commit/push.`
    : canWrite === false
      ? `READ-ONLY ACCESS: The selected repository is readable, but the connected credential does not have verified push permission. The AI may inspect files and prepare guidance, but must not claim it can commit or push changes. Explain that the user needs repository Contents: Read and write access and actual GitHub write permission.`
      : `WRITE ACCESS UNVERIFIED: Repository content was read, but effective push permission could not be verified. Do not claim write capability; check permissions before preparing a change proposal.`;

  const contextBlock = `

===== ACTIVE GITHUB REPOSITORY =====
${writeCapability}
The user's active repository is: ${repoFullName}
Below is the current file structure of this repository (paths only). Use this as ground truth for what files exist — never invent file names or paths that are not listed here.

${treeSummary}
===== END REPOSITORY STRUCTURE =====${
    fileContentsBlock
      ? `\n\n===== FETCHED FILE CONTENTS =====\n${autoSelected ? "The repository's key files were read automatically for this question" : "The user's message appears to reference the following file(s)"}. Their current real content is provided below — use it as ground truth when discussing, explaining, or proposing changes to these files. ${autoSelected ? "Other files exist (see the structure above) and can be read on request." : ""}\n\n${fileContentsBlock}\n===== END FETCHED FILE CONTENTS =====`
      : unreadableFilePaths.length > 0
        ? `\n\n===== VERIFIED REPOSITORY READ FAILURE =====\nThe requested file read did not complete after ${GITHUB_READ_MAX_ATTEMPTS} server-side attempts: ${unreadableFilePaths.join(", ")}. Do not infer, summarize, explain, or propose unrelated work from this unread file. State only that KYVORIX could not complete the verified read and offer to retry the same path.\n===== END REPOSITORY READ FAILURE =====`
        : `\n\nThe repository IS connected and its structure is listed above. No file contents are attached to this message. Never say you cannot access or read the repository. Answer from the structure, use any tool results you were given, and if you need a particular file's contents, name the path you would read and ask the user to confirm it (or to mention it) so it can be fetched.`
  }`;

  return { connected: true, repoFullName, canWrite, contextBlock, fetchedFilePaths };
}
