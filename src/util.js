import crypto from 'node:crypto';

export function sha1(data) {
  return crypto.createHash('sha1').update(data).digest('hex');
}

// Stable, readable node ids: lowercase ASCII kebab-case, at most 60 chars.
export function slugify(text) {
  const slug = String(text ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
  return slug || `node-${sha1(String(text ?? '')).slice(0, 8)}`;
}

export function truncate(text, max) {
  const s = String(text ?? '');
  return s.length <= max ? s : `${s.slice(0, max - 1)}…`;
}
