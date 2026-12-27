"use client";

import { supabase } from "@/lib/supabase";

const EXPIRY_SKEW_SECONDS = 60;

/** Adds a fresh Supabase session token to same-origin requests that use a privileged route. */
export async function authenticatedFetch(input: RequestInfo | URL, init: RequestInit = {}) {
  const { data } = await supabase.auth.getSession();
  let session = data.session;

  const nowSeconds = Math.floor(Date.now() / 1000);
  if (session?.refresh_token && (!session.access_token || (session.expires_at ?? 0) <= nowSeconds + EXPIRY_SKEW_SECONDS)) {
    const refreshed = await supabase.auth.refreshSession().catch(() => null);
    if (refreshed?.data?.session) {
      session = refreshed.data.session;
    }
  }

  const headers = new Headers(init.headers);
  if (session?.access_token) {
    headers.set("Authorization", `Bearer ${session.access_token}`);
  }
  return fetch(input, { ...init, headers });
}
