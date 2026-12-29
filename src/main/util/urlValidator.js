'use strict';

/**
 * Validates and normalizes an exam URL or invite link.
 * Only permits http: (for localhost/127.0.0.1) and https: protocols.
 */
function parseAndValidateExamUrl(rawInput, allowedHosts = []) {
  if (typeof rawInput !== 'string') return { ok: false, error: 'Exam URL must be a string.' };
  const trimmed = rawInput.trim();
  if (!trimmed) return { ok: false, error: 'Please enter an exam or invite link.' };

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Invalid URL format.' };
  }

  const host = parsed.hostname.toLowerCase();
  const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '::1';

  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocal)) {
    return { ok: false, error: 'Only HTTPS exam URLs are allowed (HTTP allowed for localhost only).' };
  }

  if (allowedHosts.length > 0) {
    const matched = allowedHosts.some((entry) => host === entry || host.endsWith(`.${entry}`));
    if (!matched) {
      return { ok: false, error: `Host "${host}" is not in ALLOWED_EXAM_HOSTS.` };
    }
  }

  return { ok: true, url: parsed.toString(), isInvite: parsed.pathname.includes('/invite/') };
}

function buildValidateTokenUrl(inviteUrl) {
  const parsed = new URL(inviteUrl);
  parsed.pathname = parsed.pathname.replace('/invite/', '/validateToken/');
  return parsed.toString();
}

module.exports = {
  parseAndValidateExamUrl,
  buildValidateTokenUrl,
};
