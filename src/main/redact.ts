export const redact = (text:string) =>
  text
    .replace(/\b(?:sk-[A-Za-z0-9_-]{12,}|wbjt_[A-Za-z0-9._-]+|Bearer\s+[A-Za-z0-9._-]+)/gi,'[REDACTED]')
    .replace(/("(?:api[_-]?key|access_token|refresh_token|client_secret|authorization)"\s*:\s*")[^"]+/gi,'$1[REDACTED]');
