import crypto from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import http from 'node:http';
import { Router } from 'express';
import { HttpError } from './validate.js';
import { safeLookup } from './webhooks.js';

// Plugins run in a frame of their own, in a worker in it. The frame is a page without a site: no cookies, no storage, and
// a policy that refuses every address, also that of HELIOS. Its script is allowed by its hash and not by where it comes
// from, because a worker takes over this policy, and 'self' would let a plugin load from HELIOS.

const read = (name) => fs.readFileSync(new URL(`./plugin/${name}`, import.meta.url), 'utf8');

export function pluginFrame() {
  const router = Router();
  const script = read('frame.js');
  const hash = crypto.createHash('sha256').update(script).digest('base64');
  const policy = `default-src 'none'; script-src 'sha256-${hash}' blob:; worker-src blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; sandbox allow-scripts`;
  const page = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Plugin</title></head><body><script type="text/plain" id="runtime">${read('runtime.js').replaceAll('</script', '<\\/script')}</script><script>${script}</script></body></html>`;
  router.get('/', (req, res) => res.set({ 'Content-Security-Policy': policy, 'Cache-Control': 'no-cache' }).type('html').send(page));
  return router;
}

/** Of everything in a package, so that a change to any part of it is noticed. */
export const packageHash = ({ manifest, code }) => crypto.createHash('sha256').update(JSON.stringify([manifest, code])).digest('hex');

/* The network. A plugin cannot reach anything itself: it asks the page, and the page asks HELIOS, which only goes to the
   sites that the owner allowed, over https, and never to this computer or a local network. */

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
const MOST = 1_000_000;
const KEPT_BACK = /^(?:host|cookie|connection|content-length|transfer-encoding|upgrade|te|trailer|expect|proxy-.*|x-forwarded-.*|forwarded)$/i;
const refused = (message, status = 400) => new HttpError(status, message);

/** Sends one request of a plugin and gives { status, type, text }. Redirects are not followed. */
export function requestFor({ url, method = 'GET', headers = {}, body }, hosts, { allowLocal = false, lookup = safeLookup({ allowLocal }), timeout = 15_000 } = {}) {
  if (typeof url !== 'string' || !URL.canParse(url)) throw refused('That is not a web address.');
  const target = new URL(url);
  if (!hosts.includes(target.hostname)) throw refused(`This plugin may not reach ${target.hostname || 'that address'}.`, 403);
  if (!allowLocal && (target.protocol !== 'https:' || target.port)) throw refused('A plugin only reaches sites over https://, at their usual port.');
  if (target.username || target.password) throw refused('Leave the user name and password out of the address.');
  const how = String(method).toUpperCase();
  if (!METHODS.includes(how)) throw refused(`A plugin can use ${METHODS.join(', ')}.`);
  if (headers === null || typeof headers !== 'object' || (body !== undefined && body !== null && typeof body !== 'string')) throw refused('This request could not be read.');
  const own = Object.entries(headers).filter(([name, value]) => /^[\w-]{1,60}$/.test(name) && !KEPT_BACK.test(name) && typeof value === 'string' && /^[\t\x20-\x7e\x80-\xff]*$/.test(value)).slice(0, 20);
  const text = how === 'GET' ? '' : body ?? '';
  return new Promise((resolve, reject) => {
    const failed = (message) => reject(refused(message, 502));
    const request = (target.protocol === 'https:' ? https : http).request(target, {
      method: how, headers: { 'user-agent': 'HELIOS-Plugin/1', ...Object.fromEntries(own), ...(text && { 'content-length': Buffer.byteLength(text) }) }, lookup, agent: false,
    }, (response) => {
      const parts = [];
      let size = 0;
      response.on('data', (part) => {
        size += part.length;
        if (size > MOST) {
          request.destroy();
          return failed('The answer is too large: at most 1 MB.');
        }
        parts.push(part);
      });
      response.on('end', () => {
        clearTimeout(timer);
        resolve({ status: response.statusCode, type: String(response.headers['content-type'] ?? ''), text: Buffer.concat(parts).toString('utf8') });
      });
      response.on('error', () => failed('The connection was lost.'));
    });
    const timer = setTimeout(() => {
      request.destroy();
      failed(`It did not answer within ${timeout / 1000} seconds.`);
    }, timeout).unref();
    request.on('error', (error) => {
      clearTimeout(timer);
      failed(error.code === 'HELIOS_LOCAL' ? error.message : `${target.hostname} could not be reached.`);
    });
    request.end(text);
  });
}
