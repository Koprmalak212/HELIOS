import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { HttpError } from '../validate.js';

export const MAX_BYTES = 5 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const TIMEOUT = 15_000;

// Everything that is not the public internet: this computer, the local network, cloud
// metadata services and reserved ranges.
const privateV4 = new net.BlockList();
for (const range of ['0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12',
  '192.0.0.0/24', '192.0.2.0/24', '192.88.99.0/24', '192.168.0.0/16', '198.18.0.0/15', '198.51.100.0/24',
  '203.0.113.0/24', '224.0.0.0/4', '240.0.0.0/4']) {
  const [address, prefix] = range.split('/');
  privateV4.addSubnet(address, Number(prefix), 'ipv4');
}
const publicV6 = new net.BlockList();
publicV6.addSubnet('2000::', 3, 'ipv6');
// Inside that range, but these wrap an IPv4 address or are reserved.
const exceptV6 = new net.BlockList();
exceptV6.addSubnet('2001::', 23, 'ipv6');
exceptV6.addSubnet('2001:db8::', 32, 'ipv6');
exceptV6.addSubnet('2002::', 16, 'ipv6');

export function isPublicAddress(address) {
  if (net.isIPv4(address)) return !privateV4.check(address, 'ipv4');
  return net.isIPv6(address) && publicV6.check(address, 'ipv6') && !exceptV6.check(address, 'ipv6');
}

const notPublic = () => new HttpError(400, 'HELIOS only imports calendars from public internet addresses.', {
  url: 'This address is on a private network.',
});

/** Checks the address that is really connected to, so a name cannot change its answer in between. */
function publicLookup(hostname, options, done) {
  dns.lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return done(error);
    if (!addresses.every(({ address }) => isPublicAddress(address))) return done(notPublic());
    if (options.all) return done(null, addresses);
    done(null, addresses[0].address, addresses[0].family);
  });
}

function request(url, { signal, allowPrivate }) {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  // A literal address never goes through the lookup.
  if (!allowPrivate && net.isIP(host) && !isPublicAddress(host)) throw notPublic();
  return new Promise((resolve, reject) => {
    (url.protocol === 'https:' ? https : http).get(url, {
      signal,
      agent: false,
      lookup: allowPrivate ? undefined : publicLookup,
      headers: { Accept: 'text/calendar, */*;q=0.5', 'Accept-Encoding': 'identity', 'User-Agent': 'calendar-import' },
    }, resolve).on('error', reject);
  });
}

async function readBody(response) {
  const chunks = [];
  let size = 0;
  for await (const chunk of response) {
    size += chunk.length;
    if (size > MAX_BYTES) throw new HttpError(413, 'This calendar is larger than 5 MB. Export a shorter period and upload the file.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export function feedUrl(text) {
  const address = String(text).trim().replace(/^webcals?:/i, 'https:');
  const url = URL.canParse(address) ? new URL(address) : null;
  if (!url || !['http:', 'https:'].includes(url.protocol)) {
    throw new HttpError(400, 'Enter a calendar address that starts with https:// or webcal://.', { url: 'This is not a web address.' });
  }
  return url;
}

/** Downloads a feed once. The address often contains a secret key, so it is never stored or logged. */
export async function fetchFeed(address, { allowPrivate = false } = {}) {
  let url = feedUrl(address);
  const signal = AbortSignal.timeout(TIMEOUT);
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const response = await request(url, { signal, allowPrivate });
      const { statusCode, headers } = response;
      if (statusCode >= 300 && statusCode < 400 && headers.location) {
        response.destroy();
        url = feedUrl(URL.canParse(headers.location, url) ? new URL(headers.location, url).href : '');
        continue;
      }
      if (statusCode !== 200) {
        response.destroy();
        throw new HttpError(422, `The calendar’s server answered with error ${statusCode}. Check that the link is complete and still shared.`);
      }
      return await readBody(response);
    }
    throw new HttpError(422, 'This address keeps redirecting. Open it in your browser and copy the final link.');
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(422, signal.aborted
      ? 'The calendar’s server took too long to answer. Try again later, or upload the file instead.'
      : 'That address could not be reached. Check it for typos.');
  }
}
