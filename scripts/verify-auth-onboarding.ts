import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const auth = readFileSync("lib/auth.ts", "utf8");
const modal = readFileSync("components/AuthModal.tsx", "utf8");
const page = readFileSync("app/page.tsx", "utf8");
const settings = readFileSync("components/SettingsPanel.tsx", "utf8");
const missions = readFileSync("components/MissionCenter.tsx", "utf8");
const commandPanel = readFileSync("components/CommandExecutionPanel.tsx", "utf8");

// OAuth sign-in and linking must use Supabase Auth, not the separate repository-token flow.
assert.match(auth, /signInWithOAuth\(\{[\s\S]*provider: "github"/);
assert.match(auth, /linkIdentity\(\{[\s\S]*provider: "github"/);
assert.match(auth, /signInWithOAuth\(\{[\s\S]*provider: "google"/);
assert.match(auth, /linkIdentity\(\{[\s\S]*provider: "google"/);
assert.match(auth, /kyvorix\.github\.profile\.pending/);
assert.match(auth, /updateUser\(\{ data \}\)/);
assert.match(auth, /profile_prompted/);

// Name and birthday are optional for both email signup and GitHub onboarding.
assert.match(modal, /Your name \(optional\)/);
assert.match(modal, /Skip for now/);
assert.match(modal, /profilePrompted: true/);
assert.match(modal, /Continue with GitHub/);
assert.match(modal, /Continue with Google/);
assert.match(modal, /setStep\("confirm"\)/);
assert.match(modal, /Enter a valid email address before creating your account\./);
assert.match(modal, /Skip profile details/);
assert.doesNotMatch(modal, /setBirthday\(""\); setStep\("confirm"\)/);
assert.match(modal, /min-h-11 min-w-11 items-center justify-center rounded-full text-ink-faint/);
assert.match(modal, /min-h-11 min-w-11 items-center justify-center rounded-lg px-2 text-cyan/);
assert.doesNotMatch(modal, /Please enter your birthday\./);
assert.doesNotMatch(modal, /Please enter your name\./);

// Mission guests get one actionable login prompt; protected command errors do not duplicate it.
assert.match(missions, /requiresSignIn/);
assert.match(missions, /Sign in or create account/);
assert.match(missions, /initialMode="login"/);
assert.match(missions, /Mission history will appear here after you sign in\./);
assert.match(commandPanel, /response\.status === 401/);
assert.match(commandPanel, /onAuthRequired\?\.\(\)/);

// GitHub OAuth profile onboarding only opens after redirect and preserves normal auth.
assert.match(page, /profileSetupOpen/);
assert.match(page, /!currentUser\.profilePrompted/);
assert.match(page, /if \(!currentUser\) return/);
assert.match(page, /maybePromptGithubProfile\(u\)/);
assert.match(page, /initialBirthday=\{user\?\.birthday/);
assert.match(settings, /linkGithubIdentity/);
assert.match(settings, /GitHub Repository Connection/);

console.log("Auth onboarding contract verification passed.");
