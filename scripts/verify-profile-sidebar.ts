import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sidebar = readFileSync("components/ChatSidebar.tsx", "utf8");
const profile = readFileSync("components/ProfilePanel.tsx", "utf8");
const page = readFileSync("app/page.tsx", "utf8");
const auth = readFileSync("lib/auth.ts", "utf8");
const settings = readFileSync("components/SettingsPanel.tsx", "utf8");
const theme = readFileSync("lib/theme.ts", "utf8");
const avatarRoute = readFileSync("app/api/profile/avatar/route.ts", "utf8");

assert.ok(sidebar.includes('aria-controls="kyvorix-sidebar-more"'), "Sidebar More menu must be collapsible and accessible");
assert.ok(sidebar.includes("onOpenProfile"), "Sidebar must expose the Profile entry");
assert.ok(sidebar.includes("onToggleCoderMode(); onClose();"), "Primary Coder Agent shortcut must activate coder mode and close the mobile sidebar");
assert.ok(sidebar.includes('href="/news"'), "Primary Daily News shortcut must navigate to the existing news page");
assert.ok(sidebar.indexOf('title="Open Kyvorix Coder Agent"') < sidebar.indexOf('aria-controls="kyvorix-sidebar-more"'), "Coder Agent must appear in the primary sidebar before More");
assert.ok(sidebar.indexOf('href="/news"') < sidebar.indexOf('aria-controls="kyvorix-sidebar-more"'), "Daily News must appear in the primary sidebar before More");
assert.ok(!sidebar.includes(">Chats</button>") && !sidebar.includes(">Search</button>"), "Chats and Search must not remain as primary sidebar shortcuts");
assert.ok(!sidebar.includes('>Kyvorix Coder Agent</span>'), "Coder Agent must not be duplicated inside More");
assert.equal(sidebar.split('href="/news"').length - 1, 1, "Daily News must have exactly one sidebar entry");
for (const feature of ["Coder Agent", "Deep Research", "Daily News", "Integrations", "Mission Agent", "Prompt Library", "About Kyvorix"]) {
  assert.ok(sidebar.includes(feature), `Existing navigation feature must remain available: ${feature}`);
}
assert.ok(sidebar.includes("onClose();"), "Secondary navigation actions must close the mobile sidebar after selection");
assert.ok(page.includes("<ProfilePanel"), "Chat page must render the Profile panel");
assert.ok(page.includes("onOpenProfile={() =>"), "Chat page must open Profile from the sidebar");
assert.ok(auth.includes("createdAt: data.user.created_at"), "Authenticated user must expose account creation date");
assert.ok(profile.includes('user?.email'), "Profile email must come from the authenticated user");
assert.ok(profile.includes("user?.createdAt"), "Profile join date must come from authenticated account data");
assert.ok(profile.includes('.order("created_at", { ascending: false })'), "Announcements must be shown in reverse chronological order");
assert.ok(!profile.includes('.eq("is_active", true)'), "Announcement archive must include inactive historical records");
assert.ok(profile.includes('item.is_active ? "Current" : "Archive"'), "Announcement archive must distinguish current and archived updates");
assert.ok(profile.includes("item.message"), "Announcement descriptions must be displayed in full");
assert.ok(profile.includes('event.key === "Escape"'), "Profile dialog must close with Escape");
assert.ok(profile.includes('document.body.style.overflow = "hidden"'), "Profile dialog must prevent background scrolling while open");
assert.ok(profile.includes("autoFocus"), "Profile dialog must move keyboard focus into the dialog");
assert.ok(profile.includes("Change profile photo"), "Profile must expose an accessible photo editing control");
assert.ok(profile.includes("handleAvatarRemove"), "Profile must allow the user to remove their photo");
assert.ok(auth.includes("avatarUrl"), "Authenticated user data must expose the saved avatar URL");
assert.ok(avatarRoute.includes("requireVerifiedUser"), "Avatar uploads must require a verified signed-in user");
assert.ok(avatarRoute.includes("profile-avatars/${auth.user.id}/"), "Avatar storage paths must be scoped to the authenticated user");
assert.ok(avatarRoute.includes("5 * 1024 * 1024"), "Avatar uploads must enforce the 5 MB limit");
assert.ok(settings.includes('aria-label="Settings categories"'), "Settings must expose accessible category navigation");
for (const category of ["General", "AI Preferences", "Appearance", "Connected Accounts", "Privacy & Security", "Data & History"]) {
  assert.ok(settings.includes(category), `Settings category must remain available: ${category}`);
}
assert.ok(settings.includes("handleSaveAppearance"), "Appearance preferences must have a save action");
assert.ok(settings.includes("theme_preference") && settings.includes("accent_color"), "Appearance must sync to the signed-in account");
assert.ok(theme.includes('"system"') && theme.includes("accent-"), "Theme engine must support system mode and accent palettes");
console.log("Profile/sidebar/announcements checks passed.");
