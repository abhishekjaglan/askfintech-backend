/**
 * Local-dev-only DNS pinning.
 *
 * When the corporate DNS resolver (over VPN/Zscaler) doesn't return a private endpoint's
 * IP for a given hostname, this lets .env pin that one hostname to a fixed IP so local
 * `npm run dev` can still reach it. The real hostname is still what gets used for TLS
 * SNI / Host headers by the HTTP/TLS stack — only the DNS resolution step is overridden —
 * so certificate validation behaves exactly as it would over real DNS.
 *
 * No-op unless an override is actually configured. Never set in ACA (its own DNS resolves
 * private endpoints correctly), so this has zero effect in deployed environments.
 */

import dns from 'dns';

const overrides = new Map<string, string>();

const originalLookup = dns.lookup;
const originalLookupPromise = dns.promises.lookup;

/**
 * Pin `hostname` to `ip` for all DNS lookups in this process. Call once at startup,
 * before any client that resolves `hostname` is constructed.
 */
export function pinHostnameToIp(hostname: string, ip: string): void {
    overrides.set(hostname, ip);
}

// @ts-expect-error - intentionally widening the overload signature to proxy through
dns.lookup = (hostname: string, ...args: any[]) => {
    const overrideIp = overrides.get(hostname);
    if (!overrideIp) {
        // @ts-expect-error - forwarding all original arguments unchanged
        return originalLookup(hostname, ...args);
    }
    const callback = args[args.length - 1];
    const wantsAll = typeof args[0] === 'object' && args[0]?.all;
    if (wantsAll) {
        return callback(null, [{ address: overrideIp, family: 4 }]);
    }
    return callback(null, overrideIp, 4);
};

// @ts-expect-error - intentionally widening the overload signature to proxy through
dns.promises.lookup = (hostname: string, options?: any) => {
    const overrideIp = overrides.get(hostname);
    if (!overrideIp) {
        return originalLookupPromise(hostname, options);
    }
    if (options?.all) {
        return Promise.resolve([{ address: overrideIp, family: 4 }]);
    }
    return Promise.resolve({ address: overrideIp, family: 4 });
};
