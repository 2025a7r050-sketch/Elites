import sanitizeHtml from 'sanitize-html';

const CONTROL_CHARS_REGEX = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/**
 * Strips all HTML tags/attributes and escapes unsafe characters to prevent stored XSS,
 * while preserving readable multiline text.
 */
export function sanitizeMessageText(raw: string): string {
  const withoutControls = raw.replace(CONTROL_CHARS_REGEX, '');
  const sanitized = sanitizeHtml(withoutControls, {
    allowedTags: [],
    allowedAttributes: {},
    disallowedTagsMode: 'discard',
  });
  return sanitized.trim();
}

/**
 * Sanitizes single-line metadata fields (display names, group names, descriptions).
 */
export function sanitizePlainText(raw: string): string {
  return sanitizeMessageText(raw).replace(/\s+/g, ' ').trim();
}
