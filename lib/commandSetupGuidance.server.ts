import "server-only";

export interface CommandSetupGuidance {
  setupRequired: true;
  title: string;
  location: string;
  navigation: string;
  steps: string[];
  instruction: string;
}

const SETUP_GUIDES: Record<string, Omit<CommandSetupGuidance, "setupRequired">> = {
  environment_access_disabled: {
    title: "Environment Access is turned off",
    location: "Settings -> Environment Access",
    navigation: "Open the sidebar (top-left menu on mobile) -> click Settings -> open the AI & Tools tab -> Environment Access.",
    steps: [
      "Open Settings from the sidebar.",
      "Find the Environment Access toggle.",
      "Turn Environment Access ON and save.",
      "Return to the chat and ask to run the task again.",
    ],
    instruction:
      "Environment Access is disabled for this account. In the user's language, clearly tell them (1) where it is (Settings -> Environment Access), (2) how to get there (sidebar -> Settings), and (3) the exact steps to turn it ON before retrying. Never claim anything ran.",
  },
  github_not_connected: {
    title: "GitHub is not connected",
    location: "Integrations panel -> GitHub",
    navigation: "Open the sidebar (top-left menu on mobile) -> click Integrations -> open the GitHub card.",
    steps: [
      "Open Integrations from the sidebar.",
      "Click Connect with GitHub.",
      "Complete the GitHub Install & Authorize screen and select the repositories you want KYVORIX to access.",
      "Enable the GitHub toggle in the Integrations panel, select a repository, and try again.",
    ],
    instruction:
      "GitHub is not connected. In the user's language, clearly tell them (1) where it is (Integrations panel -> GitHub), (2) how to navigate there (sidebar -> Integrations), and (3) how to connect via Install & Authorize, select repositories, and retry. Never ask for tokens in chat.",
  },
  github_reconnect: {
    title: "GitHub connection needs re-authorization",
    location: "Integrations panel -> GitHub",
    navigation: "Open the sidebar -> click Integrations -> open the GitHub card.",
    steps: [
      "Open Integrations from the sidebar.",
      "Click Disconnect GitHub (or Install GitHub App if shown).",
      "Click Connect with GitHub and complete Install & Authorize for the repository.",
      "Return to chat and run the request again.",
    ],
    instruction:
      "The GitHub authorization is missing or expired. In the user's language, clearly explain where to go (Integrations panel -> GitHub), how to reconnect using Install & Authorize, and to never paste tokens into chat.",
  },
  repository_required: {
    title: "No GitHub repository is selected",
    location: "Integrations panel -> GitHub / Repository selector",
    navigation: "Open the sidebar -> click Integrations -> GitHub (or use the repository selector in Coder mode).",
    steps: [
      "Ensure GitHub is connected and enabled in Integrations.",
      "Select a target repository (or name it explicitly as owner/repository in chat).",
      "Try running the task again.",
    ],
    instruction:
      "No repository is selected. In the user's language, tell the user where to select a repository (Integrations -> GitHub or the repository selector), or let them name the repository as owner/repo in chat.",
  },
  runner_repo_required: {
    title: "A writable runner repository is required",
    location: "Integrations panel -> GitHub -> Repository selector",
    navigation: "Open the sidebar -> click Integrations -> GitHub -> pick a repository you own or can write to.",
    steps: [
      "Open Integrations -> GitHub.",
      "Select a repository you own or have write access to so KYVORIX can host the isolated GitHub Actions runner workflow.",
      "If using the GitHub App, make sure that repository is included in the App installation with Actions, Workflows, and Contents write access.",
      "Retry the task once selected.",
    ],
    instruction:
      "The selected repository is read-only for the connected GitHub account, so KYVORIX cannot host its isolated Actions runner there. In the user's language, tell them where to select a writable repository they own (Integrations -> GitHub) and how to grant access.",
  },
  runner_permission: {
    title: "GitHub App permissions are missing for the runner workflow",
    location: "GitHub App installation settings (from Integrations -> GitHub)",
    navigation: "Open Integrations -> GitHub -> Install GitHub App / Update GitHub App permissions (or GitHub.com -> Settings -> Applications -> Installed GitHub Apps -> Configure).",
    steps: [
      "Open the KYVORIX GitHub App installation settings.",
      "Select the repository hosting the runner.",
      "Grant Read & write permission for: Actions, Workflows, Contents, and Secrets (and Pull requests if needed).",
      "Save the updated permissions on GitHub, then return to chat and retry.",
    ],
    instruction:
      "GitHub denied a required runner permission. In the user's language, clearly explain where to update permissions (Integrations -> GitHub or GitHub.com -> Settings -> Applications -> Installed GitHub Apps), list the required Read & write permissions (Actions, Workflows, Contents, Secrets), and instruct them to retry after saving. Never ask for tokens in chat.",
  },
  task_already_active: {
    title: "Another development task is already running",
    location: "Mission Control",
    navigation: "Open Mission Control from the sidebar or top header to watch live progress.",
    steps: [
      "Open Mission Control to inspect the active task.",
      "Wait for the running GitHub Actions workflow to finish.",
      "Start the new task once the active run completes.",
    ],
    instruction:
      "The concurrent runner task limit is reached. In the user's language, tell the user where to monitor the active task (Mission Control) and to retry after it finishes.",
  },
};

export function getCommandSetupGuidance(code: string | undefined): CommandSetupGuidance | null {
  if (!code) return null;
  const entry = Object.prototype.hasOwnProperty.call(SETUP_GUIDES, code) ? SETUP_GUIDES[code] : null;
  if (!entry) return null;
  return { setupRequired: true, ...entry };
}

export const COMMAND_SETUP_GUIDANCE_RULE =
  "SETUP GUIDANCE RULE (no guessing): Whenever any tool result has setupRequired: true, nothing ran. Clearly explain in the user's language: (1) WHERE the setting is (using result.location), (2) HOW to get there (using result.navigation), and (3) the exact step-by-step instructions (using result.steps). Never ask the user to paste personal access tokens into chat.";
