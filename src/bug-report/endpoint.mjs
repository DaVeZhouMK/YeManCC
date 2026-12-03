export function parseRelayEndpoint(raw, allowDevLoopback = false) {
  try {
    const url = new URL(raw);
    if (url.username || url.password || url.search || url.hash || url.pathname !== '/v1/bug-reports') return;
    const host = url.hostname.replace(/\.$/, '');
    if (host === 'gh-proxy.org' || host.endsWith('.gh-proxy.org')) return;
    if (url.protocol === 'https:' || (allowDevLoopback && url.protocol === 'http:' && host === '127.0.0.1')) return url;
  } catch { /* invalid configuration has no fallback */ }
}
