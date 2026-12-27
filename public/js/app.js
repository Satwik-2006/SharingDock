import { api } from './api.js?v=4';
import { renderArchiveView } from './archive-view.js?v=4';
import { renderAuthView } from './auth-view.js?v=4';
import { el, icon } from './constants.js?v=4';

// Register Service Worker on web origins (skip inside bundled Android APK WebView).
if (
  'serviceWorker' in navigator &&
  location.hostname !== 'sharingdock.local' &&
  (location.protocol === 'https:' || location.hostname === 'localhost')
) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

// Capture Android Chrome PWA install prompt when available.
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  window.__sdInstallPrompt = e;
  window.dispatchEvent(new CustomEvent('sd-install-ready'));
});

const appRoot = document.getElementById('app');
const modalRoot = document.getElementById('modal-root');
const toastRegion = document.getElementById('toast-region');

let activeArchive = null;
let meta = null;

function showToast(message, kind = 'default') {
  const cls = kind === 'error' ? 'toast error' : kind === 'success' ? 'toast success' : 'toast';
  const ic = kind === 'error' ? 'alert' : kind === 'success' ? 'check' : 'info';
  const toast = el('div', { class: cls }, icon(ic, 'icon-sm'), el('span', null, message));
  toastRegion.appendChild(toast);
  setTimeout(() => toast.remove(), 3800);
}

function parseHashAction() {
  const hash = location.hash || '';
  if (hash.startsWith('#verify=')) {
    return { mode: 'verify', token: decodeURIComponent(hash.slice('#verify='.length)) };
  }
  if (hash.startsWith('#reset=')) {
    return { mode: 'reset', token: decodeURIComponent(hash.slice('#reset='.length)) };
  }
  return { mode: 'login', token: null };
}

function mountAuth(action = { mode: 'login', token: null }) {
  if (activeArchive) {
    activeArchive.destroy();
    activeArchive = null;
  }
  modalRoot.replaceChildren();
  document.title = 'Sign in — SharingDock';
  const view = renderAuthView({
    meta,
    initialMode: action.mode,
    actionToken: action.token,
    onAuthenticated: (user) => {
      if (location.hash) history.replaceState(null, '', location.pathname);
      mountArchive(user);
    },
    showToast,
  });
  appRoot.replaceChildren(view);
}

function mountArchive(user) {
  if (activeArchive) activeArchive.destroy();
  modalRoot.replaceChildren();
  document.title = 'SharingDock — Study Archive';
  activeArchive = renderArchiveView({
    meta,
    initialUser: user,
    modalRoot,
    onLoggedOut: () => mountAuth({ mode: 'login', token: null }),
    showToast,
  });
  appRoot.replaceChildren(activeArchive.node);
}

async function bootstrap() {
  try {
    meta = await api.getMeta();
  } catch {
    appRoot.replaceChildren(
      el(
        'div',
        { class: 'boot-loader' },
        icon('alert', 'icon-lg'),
        el('span', null, 'Could not reach the SharingDock server. Please refresh.')
      )
    );
    return;
  }

  const hashAction = parseHashAction();
  if (hashAction.mode === 'verify' || hashAction.mode === 'reset') {
    mountAuth(hashAction);
    return;
  }

  try {
    const res = await api.me();
    if (res?.user) {
      mountArchive(res.user);
      return;
    }
  } catch {
    // Not signed in; show auth view.
  }
  mountAuth(hashAction);
}

window.addEventListener('hashchange', () => {
  const hashAction = parseHashAction();
  if (hashAction.mode === 'verify' || hashAction.mode === 'reset') {
    mountAuth(hashAction);
  }
});

bootstrap();
