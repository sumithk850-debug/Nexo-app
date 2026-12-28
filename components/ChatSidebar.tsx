"use client";

import Link from "next/link";
import { Signal } from "./Signal";
import { useState, useEffect } from "react";
import { Plus, X, MessageSquare, Trash2, LogIn, LogOut, User, Sun, Moon, Edit2, Check, Code2, Atom, PenTool, BarChart2, Sparkles, Bookmark, Star, Plug, FolderOpen, FolderPlus, Folder, ChevronDown, ChevronRight, Info, ListTodo, Newspaper, AppWindow } from "lucide-react";
import { OPEN_PROJECTS_EVENT } from "@/lib/studioProject";
import type { DbChat } from "@/lib/supabase";
import type { AuthUser } from "@/lib/auth";
import { getStoredTheme, applyTheme, toggleTheme, type Theme } from "@/lib/theme";
import { emptyChatFolderState, readChatFolderState, writeChatFolderState, type ChatFolderState } from "@/lib/chatFolders";
import { AboutKyvorix } from "@/components/AboutKyvorix";

const NEXO_THEMES: { id: Theme; color: string; name: string }[] = [
  { id: "dark", color: "#0A0E1A", name: "Deep Void" },
  { id: "nebula", color: "#8B5CF6", name: "Cyan Nebula" },
  { id: "emerald", color: "#10B981", name: "Emerald Matrix" },
  { id: "amethyst", color: "#D946EF", name: "Royal Amethyst" },
  { id: "slate", color: "#38BDF8", name: "Midnight Slate" },
];

export const PERSONAS = [
  { id: "general", name: "General AI", icon: Sparkles },
  { id: "react", name: "React Expert ⚛️", icon: Atom },
  { id: "copywriter", name: "Copywriter ✍️", icon: PenTool },
  { id: "analyst", name: "Data Analyst 📊", icon: BarChart2 },
];

const TEMPLATES = [
  { id: "review", name: "Code Review", prompt: "Please review the following code and suggest improvements:\n\n```\n\n```" },
  { id: "explain", name: "Explain Code", prompt: "Can you explain how this code works in simple terms?\n\n```\n\n```" },
  { id: "refactor", name: "Refactor", prompt: "Please refactor this code for better performance and readability:\n\n```\n\n```" },
];

export function ChatSidebar({
  chats,
  sessionId,
  activeChatId,
  onSelectChat,
  onNewChat,
  onDeleteChat,
  onRenameChat,
  open,
  onClose,
  user,
  onOpenAuth,
  onSignOut,
  isCoderMode,
  onToggleCoderMode,
  onOpenDeepResearch,
  onOpenIntegrations,
  activePersona,
  onSelectPersona,
  onInsertTemplate,
  onOpenProfile,
}: {
  chats: DbChat[];
  sessionId: string;
  activeChatId: string | null;
  onSelectChat: (id: string) => void;
  onNewChat: () => void;
  onDeleteChat: (id: string) => void;
  onRenameChat: (id: string, newTitle: string) => void;
  open: boolean;
  onClose: () => void;
  user: AuthUser | null;
  onOpenAuth: () => void;
  onSignOut: () => void;
  isCoderMode: boolean;
  onToggleCoderMode: () => void;
  onOpenDeepResearch: () => void;
  onOpenIntegrations: () => void;
  activePersona: string;
  onSelectPersona: (id: string) => void;
  onInsertTemplate: (prompt: string) => void;
  onOpenProfile: () => void;
}) {
  const [currentTheme, setCurrentTheme] = useState<Theme>("dark");
  const [editingChatId, setEditingChatId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [themesOpen, setThemesOpen] = useState(false);
  const [personasOpen, setPersonasOpen] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);

  // Project folders are local to the active Kyvorix browser session. This keeps the feature
  // useful immediately without changing the current chat schema or its access model.
  const [folderView, setFolderView] = useState(true);
  const [folderState, setFolderState] = useState<ChatFolderState>(() => emptyChatFolderState());
  const [projectCreatorOpen, setProjectCreatorOpen] = useState(false);
  const [newProjectName, setNewProjectName] = useState("");
  const [pinnedChatIds, setPinnedChatIds] = useState<string[]>([]);
  const [loadedPinsSessionId, setLoadedPinsSessionId] = useState<string | null>(null);

  useEffect(() => {
    setFolderState(readChatFolderState(sessionId));
  }, [sessionId]);

  useEffect(() => {
    setLoadedPinsSessionId(null);
    if (!sessionId) {
      setPinnedChatIds([]);
      setLoadedPinsSessionId(sessionId);
      return;
    }
    try {
      const saved = window.localStorage.getItem(`kyvorix_pinned_chats_${sessionId}`);
      const parsed: unknown = saved ? JSON.parse(saved) : [];
      setPinnedChatIds(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : []);
    } catch {
      setPinnedChatIds([]);
    }
    setLoadedPinsSessionId(sessionId);
  }, [sessionId]);

  useEffect(() => {
    if (!sessionId || loadedPinsSessionId !== sessionId) return;
    try {
      window.localStorage.setItem(`kyvorix_pinned_chats_${sessionId}`, JSON.stringify(pinnedChatIds));
    } catch {
      // Keep the current in-memory pins if browser storage is unavailable.
    }
  }, [sessionId, loadedPinsSessionId, pinnedChatIds]);

  function togglePinnedChat(chatId: string) {
    if (!sessionId || loadedPinsSessionId !== sessionId) return;
    setPinnedChatIds((current) => current.includes(chatId)
      ? current.filter((id) => id !== chatId)
      : [...current, chatId]);
  }

  function updateFolderState(updater: (current: ChatFolderState) => ChatFolderState) {
    setFolderState((current) => {
      const next = updater(current);
      writeChatFolderState(sessionId, next);
      return next;
    });
  }

  function assignChatToProject(chatId: string, projectId: string) {
    updateFolderState((current) => ({
      ...current,
      assignments: projectId
        ? { ...current.assignments, [chatId]: projectId }
        : Object.fromEntries(Object.entries(current.assignments).filter(([id]) => id !== chatId)),
    }));
  }

  function toggleFolderCollapse(folderId: string) {
    updateFolderState((current) => ({
      ...current,
      collapsed: current.collapsed.includes(folderId)
        ? current.collapsed.filter((id) => id !== folderId)
        : [...current.collapsed, folderId],
    }));
  }

  function createProjectFolder() {
    const name = newProjectName.trim().replace(/\s+/g, " ");
    if (!name || folderState.folders.some((folder) => folder.name.toLowerCase() === name.toLowerCase())) return;
    updateFolderState((current) => ({
      ...current,
      folders: [...current.folders, { id: crypto.randomUUID(), name, createdAt: new Date().toISOString() }],
    }));
    setNewProjectName("");
    setProjectCreatorOpen(false);
  }

  // Categorize chats into auto folders
  function getAutoFolder(chat: DbChat): string {
    const now = new Date();
    const chatDate = new Date(chat.updated_at || chat.created_at);
    const diffMs = now.getTime() - chatDate.getTime();
    const diffDays = diffMs / (1000 * 60 * 60 * 24);

    if (diffDays < 1) return "Today";
    if (diffDays < 2) return "Yesterday";
    if (diffDays < 7) return "This Week";
    return "Older";
  }

  // Project groups appear first. Chats outside a project stay in the familiar date-based sections.
  function getGroupedChats(): Array<{ id: string; name: string; chats: DbChat[]; isProject: boolean }> {
    if (!folderView) return [];

    const projects = folderState.folders
      .map((folder) => ({
        id: folder.id,
        name: folder.name,
        chats: chats.filter((chat) => folderState.assignments[chat.id] === folder.id && !pinnedChatIds.includes(chat.id)),
        isProject: true,
      }));

    const autoFolders = ["Today", "Yesterday", "This Week", "Older"];
    const unassigned = chats.filter((chat) => !folderState.assignments[chat.id] && !pinnedChatIds.includes(chat.id));
    const datedGroups = autoFolders
      .map((name) => ({ id: `date:${name}`, name, chats: unassigned.filter((chat) => getAutoFolder(chat) === name), isProject: false }))
      .filter((group) => group.chats.length > 0);

    return [...projects, ...datedGroups];
  }

  const groupedChats = getGroupedChats();
  const pinnedChats = chats.filter((chat) => pinnedChatIds.includes(chat.id)).sort((a, b) => new Date(b.updated_at || b.created_at).getTime() - new Date(a.updated_at || a.created_at).getTime());

  useEffect(() => {
    const stored = getStoredTheme();
    setCurrentTheme(stored);
    applyTheme(stored);
  }, []);

  function handleThemeChange(theme: Theme) {
    setCurrentTheme(theme);
    applyTheme(theme);
  }

  function startEditing(chat: DbChat) {
    setEditingChatId(chat.id);
    setEditTitle(chat.title);
  }

  function saveRename() {
    if (editingChatId && editTitle.trim()) {
      onRenameChat(editingChatId, editTitle.trim());
      setEditingChatId(null);
    }
  }

  const activePersonaObj = PERSONAS.find(p => p.id === activePersona) || PERSONAS[0];

  return (
    <>
      {open && (
        <div
          className="fixed inset-0 z-40 bg-ink/40 backdrop-blur-sm md:hidden"
          onClick={onClose}
        />
      )}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-72 flex-col border-r border-edge bg-panel-raised shadow-[12px_0_36px_rgba(0,0,0,0.10)] transition-transform duration-300 md:static md:w-[17rem] md:translate-x-0 md:shadow-none ${
          open ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex h-16 shrink-0 items-center justify-between border-b border-edge px-4">
          <Link href="/" className="flex items-center gap-2">
            <Signal size="md" />
            <span className="font-display text-lg font-bold tracking-tight text-ink">
              Kyvorix
            </span>
          </Link>
          <div className="flex items-center gap-2">
            <button
              onClick={() => handleThemeChange(currentTheme === "light" ? "dark" : "light")}
              className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-ink-muted transition-colors hover:bg-panel hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan/60"
              aria-label="Toggle theme"
            >
              {currentTheme === "light" ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
            </button>
            <button
              onClick={onClose}
              className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-ink-muted transition-colors hover:bg-panel hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan/60 md:hidden"
              aria-label="Close sidebar"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="space-y-1 p-4 pb-2">
          <button
            onClick={onNewChat}
            className="flex min-h-11 w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-semibold text-ink transition hover:bg-panel focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan/60"
          >
            <Plus className="h-4 w-4 text-cyan" />
            New chat
          </button>

          <button
            type="button"
            onClick={() => { window.dispatchEvent(new Event(OPEN_PROJECTS_EVENT)); onClose(); }}
            className="flex min-h-11 w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-semibold text-ink transition hover:bg-panel focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan/60"
          >
            <AppWindow className="h-4 w-4 text-cyan" />
            My projects
          </button>

          <button
            type="button"
            onClick={() => { onToggleCoderMode(); onClose(); }}
            aria-pressed={isCoderMode}
            className={`group relative flex w-full items-center gap-3 overflow-hidden rounded-xl border px-3 py-3 text-left text-sm font-semibold transition duration-200 hover:-translate-y-0.5 hover:shadow-[0_8px_24px_rgba(34,211,238,0.12)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan/60 ${isCoderMode ? "border-cyan/50 bg-cyan/15 text-cyan shadow-[0_0_22px_rgba(34,211,238,0.12)]" : "border-cyan/20 bg-gradient-to-r from-cyan/[0.10] via-sky-500/[0.06] to-transparent text-ink hover:border-cyan/40 hover:bg-cyan/10"}`}
            title="Open Kyvorix Coder Agent"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-cyan/20 bg-cyan/10 text-cyan shadow-inner">
              <Code2 className="h-[18px] w-[18px]" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block">Coder Agent</span>
              <span className="mt-0.5 block text-[10px] font-medium tracking-wide text-ink-muted">Build · edit · ship</span>
            </span>
            <span className={`h-2 w-2 shrink-0 rounded-full ${isCoderMode ? "animate-pulse bg-cyan shadow-[0_0_10px_rgba(34,211,238,0.9)]" : "bg-cyan/45"}`} />
          </button>

          <Link
            href="/news"
            onClick={onClose}
            className="group relative flex w-full items-center gap-3 overflow-hidden rounded-xl border border-emerald-400/20 bg-gradient-to-r from-emerald-400/[0.10] via-teal-400/[0.05] to-transparent px-3 py-3 text-sm font-semibold text-ink transition duration-200 hover:-translate-y-0.5 hover:border-emerald-300/45 hover:shadow-[0_8px_24px_rgba(52,211,153,0.10)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300/50"
            aria-label="Open Daily News Summarization by Kyvorix AI"
            title="Daily News Summarization by Kyvorix AI"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-emerald-300/20 bg-emerald-300/10 text-emerald-300">
              <Newspaper className="h-[18px] w-[18px]" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block">Daily News</span>
              <span className="mt-0.5 block text-[10px] font-medium tracking-wide text-ink-muted">Today&apos;s world briefing</span>
            </span>
            <span className="rounded-full border border-emerald-300/20 bg-emerald-300/10 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-emerald-300">Live</span>
          </Link>

          <div className="pt-2">
            <button
              type="button"
              onClick={() => setMoreOpen((value) => !value)}
              aria-expanded={moreOpen}
              aria-controls="kyvorix-sidebar-more"
              className="flex min-h-11 w-full items-center justify-between rounded-xl border border-edge/70 px-3 py-2.5 text-sm font-semibold text-ink-muted transition hover:border-cyan/30 hover:bg-panel hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan/60"
            >
              <span className="flex items-center gap-2.5">
                <FolderOpen className="h-4 w-4 text-cyan" />
                More
              </span>
              {moreOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
            </button>
            {moreOpen && (
              <div id="kyvorix-sidebar-more" className="mt-2 space-y-1 rounded-xl border border-edge/70 bg-void/25 p-2">
                <button type="button" onClick={() => { onOpenDeepResearch(); onClose(); }} className="flex w-full items-center gap-2.5 rounded-lg border border-cyan/20 bg-cyan/5 px-3 py-2.5 text-sm font-medium text-ink transition hover:border-cyan/40 hover:bg-cyan/10" aria-label="Deep Research" title="Deep Research">
                  <Sparkles className="h-4 w-4 text-cyan" />
                  <span className="flex-1 text-left">Deep Research</span>
                  <span className="rounded-md bg-cyan/10 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-cyan">New</span>
                </button>

                <button type="button" onClick={() => { onOpenIntegrations(); onClose(); }} className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm font-medium text-ink transition hover:bg-panel" aria-label="Integrations" title="Integrations">
                  <Plug className="h-4 w-4 text-ink-muted" />Integrations
                </button>

                <Link href="/missions" onClick={onClose} className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm font-medium text-ink transition hover:bg-panel">
                  <ListTodo className="h-4 w-4 text-cyan" />Mission Agent
                </Link>

                <div className="mt-2 space-y-1 border-t border-edge pt-2">
                  <button onClick={() => setPersonasOpen((value) => !value)} className="flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-sm font-medium text-ink transition hover:bg-panel">
                    <span className="flex items-center gap-2.5"><activePersonaObj.icon className="h-4 w-4 text-cyan" />Persona: {activePersonaObj.name.split(" ")[0]}</span>
                    {personasOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                  </button>
                  {personasOpen && <div className="flex flex-col gap-1 px-3 pb-2">{PERSONAS.map((persona) => (
                    <button key={persona.id} onClick={() => { onSelectPersona(persona.id); setPersonasOpen(false); onClose(); }} className={`flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs transition ${activePersona === persona.id ? "bg-cyan/10 text-cyan" : "text-ink-muted hover:bg-edge"}`}>
                      <persona.icon className="h-3.5 w-3.5" />{persona.name}
                    </button>
                  ))}</div>}

                  <button onClick={() => setTemplatesOpen((value) => !value)} className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm font-medium text-ink transition hover:bg-panel">
                    <Bookmark className="h-4 w-4 text-ink-muted" />Prompt Library
                    {templatesOpen ? <ChevronDown className="ml-auto h-3.5 w-3.5" /> : <ChevronRight className="ml-auto h-3.5 w-3.5" />}
                  </button>
                  {templatesOpen && <div className="flex flex-col gap-1 px-3 pb-2">{TEMPLATES.map((template) => (
                    <button key={template.id} onClick={() => { onInsertTemplate(template.prompt); setTemplatesOpen(false); onClose(); }} className="rounded-lg px-2 py-1.5 text-left text-xs text-ink-muted transition hover:bg-edge hover:text-ink">{template.name}</button>
                  ))}</div>}
                </div>
              </div>
            )}
          </div>
        </div>

        <div id="kyvorix-chat-history" className="flex-1 overflow-y-auto px-4 pb-4 pt-2">
          {pinnedChats.length > 0 && (
            <section className="mb-4 space-y-1" aria-label="Pinned conversations">
              <p className="flex items-center gap-1.5 px-1 py-1 font-mono text-[10px] uppercase tracking-widest text-cyan">
                <Star className="h-3 w-3 fill-current" /> Pinned chats ({pinnedChats.length})
              </p>
              {pinnedChats.map((chat) => (
                <div key={chat.id} className={`group flex items-center gap-2 rounded-lg border border-cyan/15 bg-cyan/5 px-3 py-2 transition ${activeChatId === chat.id ? "border-cyan/30 bg-cyan/10" : "hover:bg-cyan/10"}`}>
                  <button onClick={() => onSelectChat(chat.id)} className="flex min-w-0 flex-1 items-center gap-2 text-left" title={chat.title}>
                    <MessageSquare className="h-3.5 w-3.5 flex-shrink-0 text-cyan" />
                    <span className="truncate text-sm text-ink">{chat.title}</span>
                  </button>
                  <button type="button" onClick={() => togglePinnedChat(chat.id)} className="rounded p-1 text-cyan hover:bg-cyan/10" aria-label={`Unpin ${chat.title}`} title="Unpin chat">
                    <Star className="h-3.5 w-3.5 fill-current" />
                  </button>
                </div>
              ))}
            </section>
          )}

          {chats.length === 0 ? (
            <p className="px-1 text-xs text-ink-faint">
              No conversations yet.
            </p>
          ) : (
            <div className="space-y-4">
              {/* Folder header with toggle */}
              <div className="flex items-center justify-between gap-2 px-1">
                <p className="font-mono text-[10px] uppercase tracking-widest text-ink-faint">
                  {folderView ? "Projects & Chats" : "Recent Chats"}
                </p>
                <div className="flex items-center gap-1">
                  {folderView && (
                    <button
                      type="button"
                      onClick={() => setProjectCreatorOpen((open) => !open)}
                      className="flex items-center gap-1 rounded-md px-1.5 py-1 text-[10px] font-medium text-cyan transition hover:bg-cyan/10"
                      title="Create project folder"
                    >
                      <FolderPlus className="h-3.5 w-3.5" />
                      Project
                    </button>
                  )}
                  <button
                    onClick={() => setFolderView(!folderView)}
                    className="flex items-center gap-1 rounded px-1.5 py-1 text-[10px] text-ink-faint transition hover:bg-panel hover:text-ink"
                    title={folderView ? "Switch to flat view" : "Switch to project view"}
                  >
                    {folderView ? <ChevronDown className="h-3 w-3" /> : <Folder className="h-3 w-3" />}
                    {folderView ? "Flat" : "Projects"}
                  </button>
                </div>
              </div>

              {folderView && projectCreatorOpen && (
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    createProjectFolder();
                  }}
                  className="flex items-center gap-2 rounded-xl border border-cyan/20 bg-cyan/5 p-2"
                >
                  <FolderPlus className="h-4 w-4 shrink-0 text-cyan" />
                  <input
                    autoFocus
                    value={newProjectName}
                    onChange={(event) => setNewProjectName(event.target.value)}
                    placeholder="Project name"
                    maxLength={48}
                    className="min-w-0 flex-1 bg-transparent text-xs text-ink placeholder:text-ink-faint focus:outline-none"
                  />
                  <button type="submit" className="rounded-md bg-cyan px-2 py-1 text-[10px] font-semibold text-panel transition hover:brightness-110">
                    Add
                  </button>
                </form>
              )}

              {folderView ? (
                /* Folder-grouped view */
                groupedChats.map((group) => {
                  const { id: folderId, name: folderName, chats: folderChats, isProject } = group;
                  const isCollapsed = folderState.collapsed.includes(folderId);

                  return (
                    <div key={folderId} className="space-y-1">
                      {/* Folder header */}
                      <button
                        onClick={() => toggleFolderCollapse(folderId)}
                        className="flex w-full items-center gap-1.5 px-1 py-1 text-left text-[10px] font-medium text-ink-muted transition hover:text-ink"
                      >
                        {isCollapsed ? (
                          <ChevronRight className="h-3 w-3" />
                        ) : (
                          <ChevronDown className="h-3 w-3" />
                        )}
                        {isProject ? (
                          <Folder className="h-3 w-3 text-cyan" />
                        ) : (
                          <FolderOpen className="h-3 w-3 text-ink-faint" />
                        )}
                        <span className={isProject ? "tracking-wide text-ink" : "uppercase tracking-wider"}>{folderName}</span>
                        <span className="text-ink-faint">({folderChats.length})</span>
                      </button>

                      {/* Folder chats */}
                      {!isCollapsed && (
                        <div className="flex flex-col gap-0.5 pl-2">
                          {folderChats.map((chat) => (
                            <div
                              key={chat.id}
                              className={`group flex items-center gap-2 rounded-lg px-3 py-2 transition ${
                                activeChatId === chat.id
                                  ? "bg-panel shadow-sm border border-edge"
                                  : "hover:bg-panel/60"
                              }`}
                            >
                              {editingChatId === chat.id ? (
                                <div className="flex min-w-0 flex-1 items-center gap-2">
                                  <input
                                    autoFocus
                                    type="text"
                                    value={editTitle}
                                    onChange={(e) => setEditTitle(e.target.value)}
                                    onKeyDown={(e) => e.key === "Enter" && saveRename()}
                                    onBlur={saveRename}
                                    className="w-full bg-transparent text-sm text-ink focus:outline-none"
                                  />
                                  <button onClick={saveRename} className="text-cyan">
                                    <Check className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              ) : (
                                <>
                                  <button
                                    onClick={() => onSelectChat(chat.id)}
                                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                                  >
                                    <MessageSquare className={`h-3.5 w-3.5 flex-shrink-0 ${activeChatId === chat.id ? 'text-cyan' : 'text-ink-faint'}`} />
                                    <span
                                      className={`truncate text-sm ${
                                        activeChatId === chat.id ? "text-cyan" : "text-ink"
                                      }`}
                                    >
                                      {chat.title}
                                    </span>
                                  </button>
                                  <div className="flex items-center gap-1 opacity-100 transition md:opacity-0 md:group-hover:opacity-100">
                                    <button
                                      type="button"
                                      onClick={() => togglePinnedChat(chat.id)}
                                      className="text-ink-faint transition hover:text-cyan"
                                      aria-label={`Pin ${chat.title}`}
                                      title="Pin chat"
                                    >
                                      <Star className="h-3.5 w-3.5" />
                                    </button>
                                    <button
                                      onClick={() => startEditing(chat)}
                                      className="text-ink-faint hover:text-ink"
                                      aria-label="Rename chat"
                                    >
                                      <Edit2 className="h-3.5 w-3.5" />
                                    </button>
                                    {/* Move to folder button */}
                                    <div className="relative">
                                      <select
                                        value={folderState.assignments[chat.id] || ""}
                                        onChange={(event) => assignChatToProject(chat.id, event.target.value)}
                                        className="max-w-20 rounded border border-edge bg-panel px-1 py-0.5 text-[10px] text-ink-muted opacity-70 transition hover:opacity-100 focus:opacity-100 focus:outline-none"
                                        title="Move to project"
                                        aria-label={`Move ${chat.title} to project`}
                                      >
                                        <option value="">Inbox</option>
                                        {folderState.folders.map((folder) => (
                                          <option key={folder.id} value={folder.id}>{folder.name}</option>
                                        ))}
                                      </select>
                                    </div>
                                    <button
                                      onClick={() => onDeleteChat(chat.id)}
                                      className="text-ink-faint hover:text-red-500"
                                      aria-label="Delete chat"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                </>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })
              ) : (
                /* Flat view (original) */
                <div className="flex flex-col gap-1">
                  {chats.filter((chat) => !pinnedChatIds.includes(chat.id)).map((chat) => (
                    <div
                      key={chat.id}
                      className={`group flex items-center gap-2 rounded-lg px-3 py-2.5 transition ${
                        activeChatId === chat.id
                          ? "bg-panel shadow-sm border border-edge"
                          : "hover:bg-panel/60"
                      }`}
                    >
                      {editingChatId === chat.id ? (
                        <div className="flex min-w-0 flex-1 items-center gap-2">
                          <input
                            autoFocus
                            type="text"
                            value={editTitle}
                            onChange={(e) => setEditTitle(e.target.value)}
                            onKeyDown={(e) => e.key === "Enter" && saveRename()}
                            onBlur={saveRename}
                            className="w-full bg-transparent text-sm text-ink focus:outline-none"
                          />
                          <button onClick={saveRename} className="text-cyan">
                            <Check className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ) : (
                        <>
                          <button
                            onClick={() => onSelectChat(chat.id)}
                            className="flex min-w-0 flex-1 items-center gap-2 text-left"
                          >
                            <MessageSquare className={`h-3.5 w-3.5 flex-shrink-0 ${activeChatId === chat.id ? 'text-cyan' : 'text-ink-faint'}`} />
                            <span
                              className={`truncate text-sm ${
                                activeChatId === chat.id ? "text-cyan" : "text-ink"
                              }`}
                            >
                              {chat.title}
                            </span>
                          </button>
                          <div className="flex items-center gap-1 opacity-100 transition md:opacity-0 md:group-hover:opacity-100">
                            <button
                              type="button"
                              onClick={() => togglePinnedChat(chat.id)}
                              className="text-ink-faint transition hover:text-cyan"
                              aria-label={`Pin ${chat.title}`}
                              title="Pin chat"
                            >
                              <Star className="h-3.5 w-3.5" />
                            </button>
                            <button
                              onClick={() => startEditing(chat)}
                              className="text-ink-faint hover:text-ink"
                              aria-label="Rename chat"
                            >
                              <Edit2 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              onClick={() => onDeleteChat(chat.id)}
                              className="text-ink-faint hover:text-red-500"
                              aria-label="Delete chat"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="border-t border-edge p-4 space-y-3">
          <button
            type="button"
            onClick={() => setAboutOpen(true)}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg px-2 py-1 text-[11px] text-ink-faint transition hover:bg-panel hover:text-cyan"
          >
            <Info className="h-3.5 w-3.5" />
            About Kyvorix
          </button>
          {user ? (
            <div className="space-y-2">
              <button
                type="button"
                onClick={onOpenProfile}
                className="flex w-full min-w-0 items-center gap-3 rounded-xl border border-cyan/20 bg-cyan/5 px-3 py-3 text-left transition hover:border-cyan/40 hover:bg-cyan/10"
                aria-label="Open profile"
              >
                <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center overflow-hidden rounded-full border border-cyan/25 bg-cyan/15 text-xs font-semibold text-cyan">
                  {user.avatarUrl ? (
                    <img src={user.avatarUrl} alt="" referrerPolicy="no-referrer" className="h-full w-full object-cover" />
                  ) : (
                    <span aria-hidden="true">{(user.fullName || user.email).trim().charAt(0).toUpperCase() || "?"}</span>
                  )}
                </div>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-semibold text-ink">{user.fullName || user.email}</span>
                  <span className="block truncate text-[11px] text-ink-muted">{user.email}</span>
                </span>
                <ChevronRight className="h-4 w-4 flex-shrink-0 text-ink-faint" />
              </button>
              <button onClick={onSignOut} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs text-ink-faint transition hover:bg-panel hover:text-ink" aria-label="Sign out">
                <LogOut className="h-3.5 w-3.5" />Sign out
              </button>
            </div>
          ) : (
            <button onClick={onOpenAuth} className="flex w-full items-center justify-center gap-2 rounded-lg border border-edge bg-panel px-4 py-2.5 text-sm font-medium text-ink transition hover:border-cyan/40">
              <LogIn className="h-4 w-4" />Sign up / Sign in
            </button>
          )}
        </div>
      </aside>
      <AboutKyvorix open={aboutOpen} onClose={() => setAboutOpen(false)} />
    </>
  );
}
