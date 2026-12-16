-- Trendyy Attire: file storage (Supabase Storage).
-- product-images: public CDN images, only owner/manager can upload.
-- review-photos : private; a customer can only upload into their own folder; shown via short-lived signed URLs
--                 after staff approve the review.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('product-images', 'product-images', true,  5242880, array['image/jpeg', 'image/png', 'image/webp', 'image/avif']),
  ('review-photos',  'review-photos',  false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy "product images staff write" on storage.objects for insert to authenticated
  with check (bucket_id = 'product-images' and public.has_staff_role('owner', 'manager'));
create policy "product images staff update" on storage.objects for update to authenticated
  using (bucket_id = 'product-images' and public.has_staff_role('owner', 'manager'));
create policy "product images staff delete" on storage.objects for delete to authenticated
  using (bucket_id = 'product-images' and public.has_staff_role('owner', 'manager'));

create policy "review photos own upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'review-photos'
              and (storage.foldername(name))[1] = auth.uid()::text
              and lower(storage.extension(name)) in ('jpg', 'jpeg', 'png', 'webp'));
create policy "review photos own read" on storage.objects for select to authenticated
  using (bucket_id = 'review-photos'
         and ((storage.foldername(name))[1] = auth.uid()::text or public.has_staff_role('owner', 'manager')));
create policy "review photos staff delete" on storage.objects for delete to authenticated
  using (bucket_id = 'review-photos' and public.has_staff_role('owner', 'manager'));
