-- Atomic refresh leases for rotating Vercel and Supabase OAuth credentials.
-- Existing connections remain readable; legacy rows are re-authorized only when
-- their provider rejects an access token and no refresh token was ever stored.
ALTER TABLE public.vercel_connections
  ADD COLUMN IF NOT EXISTS refresh_token text,
  ADD COLUMN IF NOT EXISTS access_token_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS token_type text,
  ADD COLUMN IF NOT EXISTS token_scopes text,
  ADD COLUMN IF NOT EXISTS refresh_lease_id uuid,
  ADD COLUMN IF NOT EXISTS refresh_lease_until timestamptz;

ALTER TABLE public.supabase_connections
  ADD COLUMN IF NOT EXISTS access_token_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS token_type text,
  ADD COLUMN IF NOT EXISTS token_scopes text,
  ADD COLUMN IF NOT EXISTS refresh_lease_id uuid,
  ADD COLUMN IF NOT EXISTS refresh_lease_until timestamptz;

CREATE OR REPLACE FUNCTION public.acquire_vercel_refresh_lease(
  p_user_id uuid, p_lease_id uuid, p_lease_seconds integer DEFAULT 30
) RETURNS TABLE(access_token text, refresh_token text, vercel_username text)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE public.vercel_connections c
  SET refresh_lease_id = p_lease_id,
      refresh_lease_until = now() + make_interval(secs => greatest(5, least(p_lease_seconds, 60)))
  WHERE c.user_id = p_user_id
    AND c.refresh_token IS NOT NULL
    AND (c.refresh_lease_id IS NULL OR c.refresh_lease_until IS NULL OR c.refresh_lease_until < now())
  RETURNING c.access_token, c.refresh_token, c.vercel_username;
$$;

CREATE OR REPLACE FUNCTION public.acquire_supabase_refresh_lease(
  p_user_id uuid, p_lease_id uuid, p_lease_seconds integer DEFAULT 30
) RETURNS TABLE(access_token text, refresh_token text, supabase_username text)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE public.supabase_connections c
  SET refresh_lease_id = p_lease_id,
      refresh_lease_until = now() + make_interval(secs => greatest(5, least(p_lease_seconds, 60)))
  WHERE c.user_id = p_user_id
    AND c.refresh_token IS NOT NULL
    AND (c.refresh_lease_id IS NULL OR c.refresh_lease_until IS NULL OR c.refresh_lease_until < now())
  RETURNING c.access_token, c.refresh_token, c.supabase_username;
$$;

REVOKE ALL ON FUNCTION public.acquire_vercel_refresh_lease(uuid, uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.acquire_supabase_refresh_lease(uuid, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.acquire_vercel_refresh_lease(uuid, uuid, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.acquire_supabase_refresh_lease(uuid, uuid, integer) TO service_role;

CREATE INDEX IF NOT EXISTS idx_vercel_connections_refresh_lease
  ON public.vercel_connections (refresh_lease_until);
CREATE INDEX IF NOT EXISTS idx_supabase_connections_refresh_lease
  ON public.supabase_connections (refresh_lease_until);
