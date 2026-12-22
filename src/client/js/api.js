import { tr } from '../../shared/i18n.js';
export class ApiError extends Error {
  constructor(status, message, fields = {}) {
    super(message);
    this.status = status;
    this.fields = fields;
  }
}

const unreachable = () => new ApiError(0, tr`HELIOS cannot be reached. Check your connection and try again.`);
/** What a proxy in front of HELIOS says when HELIOS itself is not there. */
const FROM_A_PROXY = [502, 503, 504];

/** Asks the server, and nobody else. */
export async function request(method, path, body, type = 'application/json') {
  let response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers: body === undefined ? {} : { 'Content-Type': type },
      body: body === undefined || type !== 'application/json' ? body : JSON.stringify(body),
    });
  } catch {
    throw unreachable();
  }
  if (response.status === 204) return null;
  const data = await response.json().catch(() => null);
  if (data === null && FROM_A_PROXY.includes(response.status)) throw unreachable();
  if (!response.ok || data === null) {
    throw new ApiError(response.status, data?.error ?? tr`Something went wrong. Try again in a moment.`, data?.fields);
  }
  return data;
}

/**
 * Sends a file and tells how far it is: `onSent(sent, total)` while it goes, and `onSent(total, total)` once all of it
 * has arrived and HELIOS is working on it. Resolves with the answer, as `request` does.
 */
function upload(path, body, type, onSent) {
  return new Promise((done, failed) => {
    const sending = new XMLHttpRequest();
    sending.open('POST', `/api${path}`);
    sending.setRequestHeader('Content-Type', type);
    sending.responseType = 'json';
    sending.upload.onprogress = (event) => onSent(event.loaded, event.lengthComputable ? event.total : body.size);
    sending.upload.onload = () => onSent(body.size, body.size);
    sending.onerror = () => failed(unreachable());
    sending.onload = () => {
      const data = sending.response;
      if (sending.status === 204) return done(null);
      if (sending.status < 200 || sending.status > 299 || data === null) {
        return failed(new ApiError(sending.status, data?.error ?? tr`Something went wrong. Try again in a moment.`, data?.fields));
      }
      done(data);
    };
    sending.send(body);
  });
}

let through = null;
/**
 * Lets a device that keeps a galaxy answer when the server cannot: handler({ method, path, body }, send) gives the
 * answer, and send(path, body) asks the server. See device/device.js.
 */
export const answerThrough = (handler) => { through = handler; };
const ask = (method, path, body, type) => (through
  ? through({ method, path, body }, (at = path, what = body) => request(method, at, what, type))
  : request(method, path, body, type));

export const api = {
  get: (path) => ask('GET', path),
  post: (path, body, type) => ask('POST', path, body, type),
  upload,
  put: (path, body, type) => ask('PUT', path, body, type),
  del: (path) => ask('DELETE', path),
};
