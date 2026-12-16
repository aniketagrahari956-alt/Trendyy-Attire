// Browser-only: resizes a photo and re-encodes it before upload.
// WebP is ~30% smaller than JPEG at the same look, which stretches Supabase's free 1 GB storage
// and 5 GB egress. Browsers that cannot encode WebP fall back to JPEG automatically.
// Re-encoding also strips EXIF data such as GPS location.

export type ShrunkImage = { blob: Blob; ext: 'webp' | 'jpg'; type: 'image/webp' | 'image/jpeg' };

function encode(c: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((res) => c.toBlob(res, type, quality));
}

export async function shrinkImage(file: File, maxSide: number, quality = 0.8): Promise<ShrunkImage> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error('Use JPG, PNG or WebP photos.');
  if (file.size > 15 * 1024 * 1024) throw new Error('Each photo must be under 15 MB.');
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();

  const webp = await encode(c, 'image/webp', quality);
  if (webp && webp.type === 'image/webp') return { blob: webp, ext: 'webp', type: 'image/webp' };
  const jpg = await encode(c, 'image/jpeg', Math.min(0.86, quality + 0.05));
  if (!jpg) throw new Error('Could not read the photo.');
  return { blob: jpg, ext: 'jpg', type: 'image/jpeg' };
}
