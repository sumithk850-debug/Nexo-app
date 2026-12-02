-- Public bucket for images produced by /api/image (Cloudflare FLUX.1 schnell).
-- Objects live at <user_id>/<yyyy-mm-dd>/<uuid>.jpg, so URLs are unguessable.
-- Uploads use the service role key, so no storage policies are required.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('generated-images', 'generated-images', true, 5242880, array['image/jpeg', 'image/png'])
on conflict (id) do nothing;
