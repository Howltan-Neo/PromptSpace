const animatedTypes = new Set(['image/gif', 'image/apng']);

export const animatedCoverBadge = '<span class="animated-cover-badge">动图</span>';

export function assetCoverSource(value) {
  const source = typeof value === 'string' ? value.trim() : '';
  return /^(https?:\/\/|\/api\/files\/|\/media\/|data:image\/(?:png|jpeg|webp|gif);base64,)/i.test(source) ? source : '';
}

export function indexCoverFiles(sources = []) {
  const files = new Map();
  for (const source of sources) {
    if (!Array.isArray(source?.files)) continue;
    for (const file of source.files) {
      if (file?.id && typeof file.type === 'string') files.set(file.id, file.type.toLowerCase());
    }
  }
  return files;
}

export function isAnimatedCover(cover, files) {
  if (typeof cover !== 'string') return false;
  const path = cover.split(/[?#]/, 1)[0];
  const fileId = /^\/api\/files\/([a-z0-9-]+)$/i.exec(path)?.[1];
  if (fileId && files?.has(fileId)) return animatedTypes.has(files.get(fileId));
  return /^data:image\/(gif|apng)[;,]/i.test(cover) || /\.(gif|apng)$/i.test(path);
}
