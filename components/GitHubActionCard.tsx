"use client";

import type { GitHubActionActivity } from "@/lib/githubActionParser";
import { ToolCallCard } from "./ToolCallCard";

export function GitHubActionCard({ activity }: { activity: GitHubActionActivity }) {
  return (
    <ToolCallCard
      provider="github"
      operation={activity.operation === "read_file" ? "github_read_file" : "github_list_files"}
      phase={activity.state === "success" ? "succeeded" : activity.state === "needs_connection" ? "needs_connection" : "failed"}
      target={activity.target}
      summary={activity.summary}
      repository={activity.repository}
      url={activity.url}
      verification={activity.state === "success" ? "result_checked" : "none"}
    />
  );
}
