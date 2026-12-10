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

export const api = {
  get: (path) => request('GET', path),
  post: (path, body, type) => request('POST', path, body, type),
  put: (path, body) => request('PUT', path, body),
  del: (path) => request('DELETE', path),
};
