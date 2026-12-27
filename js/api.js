import { localEngine } from './local-engine.js?v=4';

const CSRF_HEADER = { 'X-Requested-With': 'SharingDock' };
const API_BASE = String(window.SHARINGDOCK_API_BASE || '').replace(/\/$/, '');

let useLocalMode = false;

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

  const res = await fetch(`${API_BASE}${url}`, {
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
  isLocalMode: () => useLocalMode,

  getMeta: async () => {
    // Detect static hosting (GitHub Pages) or bundled Android WebView origin automatically.
    if (!API_BASE && /(^|\.)(github\.io|sharingdock\.local)$/i.test(location.hostname)) {
      useLocalMode = true;
      return localEngine.getMeta();
    }
    try {
      const meta = await request('/api/meta');
      useLocalMode = false;
      return meta;
    } catch {
      useLocalMode = true;
      return localEngine.getMeta();
    }
  },

  me: () => (useLocalMode ? localEngine.me() : request('/api/auth/me')),
  register: (payload) =>
    useLocalMode
      ? localEngine.register(payload)
      : request('/api/auth/register', { method: 'POST', json: payload }),
  verifyEmail: (token) =>
    useLocalMode
      ? localEngine.verifyEmail(token)
      : request('/api/auth/verify', { method: 'POST', json: { token } }),
  resendVerification: (email) =>
    useLocalMode
      ? localEngine.resendVerification(email)
      : request('/api/auth/resend-verification', { method: 'POST', json: { email } }),
  login: (payload) =>
    useLocalMode
      ? localEngine.login(payload)
      : request('/api/auth/login', { method: 'POST', json: payload }),
  logout: () =>
    useLocalMode
      ? localEngine.logout()
      : request('/api/auth/logout', { method: 'POST', json: {} }),
  forgotPassword: (email) =>
    useLocalMode
      ? localEngine.forgotPassword(email)
      : request('/api/auth/forgot-password', { method: 'POST', json: { email } }),
  resetPassword: (token, password) =>
    useLocalMode
      ? localEngine.resetPassword(token, password)
      : request('/api/auth/reset-password', { method: 'POST', json: { token, password } }),

  updateAlias: (alias) =>
    useLocalMode
      ? localEngine.updateAlias(alias)
      : request('/api/account/alias', { method: 'PATCH', json: { alias } }),
  changePassword: (currentPassword, newPassword) =>
    useLocalMode
      ? localEngine.changePassword(currentPassword, newPassword)
      : request('/api/account/password', {
          method: 'POST',
          json: { currentPassword, newPassword },
        }),
  deleteAccount: (password) =>
    useLocalMode
      ? localEngine.deleteAccount(password)
      : request('/api/account', { method: 'DELETE', json: { password } }),

  listResources: (params) => {
    if (useLocalMode) return localEngine.listResources(params);
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params || {})) {
      if (v !== undefined && v !== null && v !== '' && v !== 'all' && v !== false) {
        qs.set(k, String(v));
      }
    }
    return request(`/api/resources?${qs.toString()}`);
  },
  getResource: (id) =>
    useLocalMode ? localEngine.getResource(id) : request(`/api/resources/${encodeURIComponent(id)}`),
  createResource: (formData) =>
    useLocalMode
      ? localEngine.createResource(formData)
      : request('/api/resources', { method: 'POST', body: formData }),
  updateResource: (id, payload) =>
    useLocalMode
      ? localEngine.updateResource(id, payload)
      : request(`/api/resources/${encodeURIComponent(id)}`, { method: 'PATCH', json: payload }),
  addResourceFiles: (id, formData) =>
    useLocalMode
      ? localEngine.addResourceFiles(id, formData)
      : request(`/api/resources/${encodeURIComponent(id)}/files`, { method: 'POST', body: formData }),
  deleteResourceFile: (id, fileId) =>
    useLocalMode
      ? localEngine.deleteResourceFile(id, fileId)
      : request(`/api/resources/${encodeURIComponent(id)}/files/${encodeURIComponent(fileId)}`, {
          method: 'DELETE',
        }),
  deleteResource: (id) =>
    useLocalMode
      ? localEngine.deleteResource(id)
      : request(`/api/resources/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  toggleBookmark: (id) =>
    useLocalMode
      ? localEngine.toggleBookmark(id)
      : request(`/api/resources/${encodeURIComponent(id)}/bookmark`, { method: 'POST', json: {} }),
  toggleHelpful: (id) =>
    useLocalMode
      ? localEngine.toggleHelpful(id)
      : request(`/api/resources/${encodeURIComponent(id)}/helpful`, { method: 'POST', json: {} }),

  getFileUrl: async (fileId, { inline = false } = {}) => {
    if (useLocalMode) return localEngine.getFileUrl(fileId);
    return `${API_BASE}/api/files/${encodeURIComponent(fileId)}${inline ? '?inline=1' : ''}`;
  },

  fetchFileText: async (fileId) => {
    if (useLocalMode) return localEngine.fetchFileText(fileId);
    const res = await fetch(`${API_BASE}/api/files/${encodeURIComponent(fileId)}?inline=1`, {
      credentials: 'same-origin',
    });
    if (!res.ok) throw new ApiError('Could not load file preview.', res.status);
    return res.text();
  },
};
