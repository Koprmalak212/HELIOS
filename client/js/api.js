export class ApiError extends Error {
  constructor(status, message, fields = {}) {
    super(message);
    this.status = status;
    this.fields = fields;
  }
}

async function request(method, path, body, type = 'application/json') {
  let response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers: body === undefined ? {} : { 'Content-Type': type },
      body: body === undefined || type !== 'application/json' ? body : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'HELIOS cannot be reached. Check your connection and try again.');
  }
  if (response.status === 204) return null;
  const data = await response.json().catch(() => null);
  if (!response.ok || data === null) {
    throw new ApiError(response.status, data?.error ?? 'Something went wrong. Try again in a moment.', data?.fields);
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
    sending.onerror = () => failed(new ApiError(0, 'HELIOS cannot be reached. Check your connection and try again.'));
    sending.onload = () => {
      const data = sending.response;
      if (sending.status === 204) return done(null);
      if (sending.status < 200 || sending.status > 299 || data === null) {
        return failed(new ApiError(sending.status, data?.error ?? 'Something went wrong. Try again in a moment.', data?.fields));
      }
      done(data);
    };
    sending.send(body);
  });
}

export const api = {
  get: (path) => request('GET', path),
  post: (path, body, type) => request('POST', path, body, type),
  upload,
  put: (path, body) => request('PUT', path, body),
  del: (path) => request('DELETE', path),
};
