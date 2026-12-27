const CSRF_HEADER = { 'X-Requested-With': 'SharingDock' };

export class ApiError extends Error {
  constructor(message, status, payload = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.payload = payload;
  }
}

async function request(url, { method = 'GET', json = undefined, body = undefined } = {}) {
  const headers = {};
  if (method !== 'GET' && method !== 'HEAD') {
    Object.assign(headers, CSRF_HEADER);
  }
  let payloadBody = body;
  if (json !== undefined) {
    headers['Content-Type'] = 'application/json';
    payloadBody = JSON.stringify(json);
  }

  const res = await fetch(url, {
    method,
    headers,
    body: payloadBody,
    credentials: 'same-origin',
  });

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : null;

  if (!res.ok) {
    const message = data?.error || `Request failed (${res.status}).`;
    throw new ApiError(message, res.status, data);
  }
  return data;
}

export const api = {
  getMeta: () => request('/api/meta'),
  me: () => request('/api/auth/me'),

  register: (payload) => request('/api/auth/register', { method: 'POST', json: payload }),
  verifyEmail: (token) => request('/api/auth/verify', { method: 'POST', json: { token } }),
  resendVerification: (email) =>
    request('/api/auth/resend-verification', { method: 'POST', json: { email } }),
  login: (payload) => request('/api/auth/login', { method: 'POST', json: payload }),
  logout: () => request('/api/auth/logout', { method: 'POST', json: {} }),
  forgotPassword: (email) =>
    request('/api/auth/forgot-password', { method: 'POST', json: { email } }),
  resetPassword: (token, password) =>
    request('/api/auth/reset-password', { method: 'POST', json: { token, password } }),

  updateAlias: (alias) => request('/api/account/alias', { method: 'PATCH', json: { alias } }),
  changePassword: (currentPassword, newPassword) =>
    request('/api/account/password', {
      method: 'POST',
      json: { currentPassword, newPassword },
    }),
  deleteAccount: (password) =>
    request('/api/account', { method: 'DELETE', json: { password } }),

  listResources: (params) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params || {})) {
      if (v !== undefined && v !== null && v !== '' && v !== 'all' && v !== false) {
        qs.set(k, String(v));
      }
    }
    return request(`/api/resources?${qs.toString()}`);
  },
  getResource: (id) => request(`/api/resources/${encodeURIComponent(id)}`),
  createResource: (formData) => request('/api/resources', { method: 'POST', body: formData }),
  updateResource: (id, payload) =>
    request(`/api/resources/${encodeURIComponent(id)}`, { method: 'PATCH', json: payload }),
  addResourceFiles: (id, formData) =>
    request(`/api/resources/${encodeURIComponent(id)}/files`, { method: 'POST', body: formData }),
  deleteResourceFile: (id, fileId) =>
    request(`/api/resources/${encodeURIComponent(id)}/files/${encodeURIComponent(fileId)}`, {
      method: 'DELETE',
    }),
  deleteResource: (id) =>
    request(`/api/resources/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  toggleBookmark: (id) =>
    request(`/api/resources/${encodeURIComponent(id)}/bookmark`, { method: 'POST', json: {} }),
  toggleHelpful: (id) =>
    request(`/api/resources/${encodeURIComponent(id)}/helpful`, { method: 'POST', json: {} }),

  fetchFileText: async (fileId) => {
    const res = await fetch(`/api/files/${encodeURIComponent(fileId)}?inline=1`, {
      credentials: 'same-origin',
    });
    if (!res.ok) throw new ApiError('Could not load file preview.', res.status);
    return res.text();
  },
};
