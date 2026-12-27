import { api } from './api.js?v=4';
import { brandLockup, el, icon } from './constants.js?v=4';

const APK_DOWNLOAD_URL =
  'https://github.com/Satwik-2006/SharingDock/releases/latest/download/SharingDock.apk';

function isValidEmailInput(value, allowedDomain) {
  const v = value.trim().toLowerCase();
  const parts = v.split('@');
  if (parts.length !== 2) return false;
  const [local, domain] = parts;
  if (!local || !domain || !domain.includes('.') || domain.includes('..')) return false;
  if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(domain)) {
    return false;
  }
  if (allowedDomain && domain !== allowedDomain) return false;
  return true;
}

function passwordField(id, labelText, placeholder, autocomplete, required = true) {
  const input = el('input', {
    id,
    type: 'password',
    class: 'input',
    placeholder,
    autocomplete,
    required,
  });

  const toggleBtn = el(
    'button',
    {
      type: 'button',
      class: 'password-toggle',
      'aria-label': `Show ${labelText.toLowerCase()}`,
      onClick: () => {
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        toggleBtn.setAttribute('aria-label', `${show ? 'Hide' : 'Show'} ${labelText.toLowerCase()}`);
        toggleBtn.replaceChildren(icon(show ? 'eyeOff' : 'eye', 'icon'));
      },
    },
    icon('eye', 'icon')
  );

  return {
    input,
    node: el(
      'div',
      { class: 'field' },
      el('label', { class: 'label', for: id }, labelText),
      el('div', { class: 'password-wrap' }, input, toggleBtn)
    ),
  };
}

export function renderAuthView({
  meta,
  initialMode = 'login',
  actionToken = null,
  onAuthenticated,
  showToast,
}) {
  const allowedDomain = meta.allowedDomain || '';
  const hasDomainLock = Boolean(allowedDomain);
  let mode = initialMode;
  let feedback = null;

  const page = el('div', { class: 'auth-page' });

  const hero = el(
    'aside',
    { class: 'auth-hero', 'aria-label': 'About SharingDock' },
    el('img', {
      src: './assets/study-hall.jpg',
      alt: 'Sunlit university library reading table with open notebooks and textbooks',
      class: 'auth-hero-img',
    }),
    el('div', { class: 'auth-hero-scrim', 'aria-hidden': 'true' }),
    el(
      'div',
      { class: 'auth-hero-content' },
      el('span', { class: 'auth-hero-kicker' }, 'SharingDock · Academic Commons'),
      el('h1', { class: 'auth-hero-title' }, 'A quiet, shared study dock for students.'),
      el(
        'p',
        { class: 'auth-hero-lead' },
        'Share lecture notes, previous exam papers, lab manuals, and study updates across every semester — open to everyone, with uploader-locked edits and zero personal data stored.'
      ),
      el(
        'div',
        { class: 'auth-principles' },
        el(
          'span',
          { class: 'auth-principle' },
          icon('shield', 'icon-sm'),
          hasDomainLock ? `@${allowedDomain} only` : 'Open to all users'
        ),
        el('span', { class: 'auth-principle' }, icon('lock', 'icon-sm'), 'Uploader-only edits'),
        el('span', { class: 'auth-principle' }, icon('check', 'icon-sm'), 'No personal info stored')
      )
    )
  );

  const isNativeAndroid = location.hostname === 'sharingdock.local';
  const installBtn = el(
    'button',
    {
      type: 'button',
      class: `text-link-btn${window.__sdInstallPrompt && !isNativeAndroid ? '' : ' hidden'}`,
      onClick: async () => {
        const promptEvt = window.__sdInstallPrompt;
        if (!promptEvt) return;
        promptEvt.prompt();
        await promptEvt.userChoice.catch(() => {});
        window.__sdInstallPrompt = null;
        installBtn.classList.add('hidden');
      },
    },
    'Install app'
  );
  window.addEventListener('sd-install-ready', () => {
    if (!isNativeAndroid) installBtn.classList.remove('hidden');
  });

  const footerActions = isNativeAndroid
    ? null
    : el(
        'div',
        { class: 'auth-footer-links' },
        el(
          'a',
          {
            href: APK_DOWNLOAD_URL,
            class: 'apk-link',
            target: '_blank',
            rel: 'noopener noreferrer',
          },
          icon('download', 'icon-sm'),
          'Download Android app (.apk)'
        ),
        installBtn
      );

  const cardMount = el('div', { class: 'auth-card-wrap' });
  const panel = el(
    'main',
    { class: 'auth-panel' },
    el(
      'div',
      { class: 'auth-panel-top' },
      brandLockup(),
      el('span', { class: 'domain-chip' }, hasDomainLock ? `@${allowedDomain}` : 'Open access')
    ),
    cardMount,
    el(
      'footer',
      { class: 'auth-footer', id: 'login-footer' },
      footerActions,
      el('span', { class: 'auth-footer-credit' }, 'built by sage')
    )
  );

  page.append(hero, panel);

  function setMode(nextMode, nextFeedback = null) {
    mode = nextMode;
    feedback = nextFeedback;
    if (nextMode !== 'verify' && nextMode !== 'reset' && location.hash) {
      history.replaceState(null, '', location.pathname);
    }
    renderCard();
  }

  function renderFeedback() {
    if (!feedback) return null;
    const calloutClass =
      feedback.kind === 'error'
        ? 'callout callout-error'
        : feedback.kind === 'success'
          ? 'callout callout-success'
          : 'callout callout-info';
    const iconName =
      feedback.kind === 'error' ? 'alert' : feedback.kind === 'success' ? 'check' : 'info';

    const nodes = [
      el(
        'div',
        { class: calloutClass, role: feedback.kind === 'error' ? 'alert' : 'status' },
        icon(iconName, 'icon'),
        el('div', { class: 'callout-content' }, el('span', null, feedback.text))
      ),
    ];

    if (feedback.devPreviewUrl) {
      const hashIdx = feedback.devPreviewUrl.indexOf('#');
      const targetHash = hashIdx >= 0 ? feedback.devPreviewUrl.slice(hashIdx) : '';
      nodes.push(
        el(
          'div',
          { class: 'dev-preview-box' },
          el('strong', null, 'One-time link preview'),
          el(
            'span',
            null,
            'Open this one-time link to complete the flow. When SMTP is configured on a server, this link is sent by email.'
          ),
          el(
            'button',
            {
              type: 'button',
              class: 'btn btn-secondary btn-sm',
              onClick: () => {
                if (targetHash.startsWith('#verify=')) {
                  triggerVerify(decodeURIComponent(targetHash.slice('#verify='.length)));
                } else if (targetHash.startsWith('#reset=')) {
                  actionToken = decodeURIComponent(targetHash.slice('#reset='.length));
                  setMode('reset', null);
                } else {
                  location.href = feedback.devPreviewUrl;
                }
              },
            },
            icon('external', 'icon-sm'),
            targetHash.startsWith('#reset=') ? 'Open password reset link' : 'Verify email now'
          )
        )
      );
    }

    return nodes;
  }

  async function triggerVerify(token) {
    mode = 'verify';
    feedback = { kind: 'info', text: 'Confirming your verification token…' };
    renderCard();
    try {
      const res = await api.verifyEmail(token);
      setMode('login', { kind: 'success', text: res.message });
      showToast('Email verified. You can sign in now.', 'success');
    } catch (err) {
      setMode('login', { kind: 'error', text: err.message });
    }
  }

  function renderTabs() {
    if (mode !== 'login' && mode !== 'register') return null;
    return el(
      'div',
      { class: 'auth-tabs', role: 'tablist', 'aria-label': 'Account access' },
      el(
        'button',
        {
          id: 'tab-login',
          type: 'button',
          role: 'tab',
          'aria-selected': mode === 'login' ? 'true' : 'false',
          class: `auth-tab${mode === 'login' ? ' active' : ''}`,
          onClick: () => setMode('login', null),
        },
        'Sign in'
      ),
      el(
        'button',
        {
          id: 'tab-register',
          type: 'button',
          role: 'tab',
          'aria-selected': mode === 'register' ? 'true' : 'false',
          class: `auth-tab${mode === 'register' ? ' active' : ''}`,
          onClick: () => setMode('register', null),
        },
        'Create account'
      )
    );
  }

  function renderLoginForm() {
    const emailPlaceholder = hasDomainLock ? `student@${allowedDomain}` : 'you@example.com';
    const defaultHint = hasDomainLock
      ? `Use your @${allowedDomain} email.`
      : 'Use the email linked to your account.';
    const emailHint = el('span', { class: 'field-hint' }, defaultHint);

    const emailInput = el('input', {
      id: 'login-email',
      type: 'email',
      class: 'input',
      placeholder: emailPlaceholder,
      autocomplete: 'username',
      required: true,
      onInput: () => {
        const v = emailInput.value.trim();
        if (!v) {
          emailHint.className = 'field-hint';
          emailHint.textContent = defaultHint;
        } else if (isValidEmailInput(v, allowedDomain)) {
          emailHint.className = 'field-hint ok';
          emailHint.textContent = 'Looks good.';
        } else if (v.includes('@')) {
          emailHint.className = 'field-hint err';
          emailHint.textContent = hasDomainLock
            ? `Only @${allowedDomain} emails are allowed.`
            : 'Please enter a valid email address.';
        }
      },
    });

    const pw = passwordField('login-password', 'Password', 'Enter your password', 'current-password');
    const submitBtn = el(
      'button',
      { id: 'login-submit', type: 'submit', class: 'btn btn-primary btn-block' },
      'Sign in to SharingDock'
    );

    const form = el(
      'form',
      {
        class: 'auth-form',
        onSubmit: async (e) => {
          e.preventDefault();
          const email = emailInput.value.trim();
          if (!isValidEmailInput(email, allowedDomain)) {
            feedback = {
              kind: 'error',
              text: hasDomainLock
                ? `Access restricted: only @${allowedDomain} emails can sign in.`
                : 'Please enter a valid email address.',
            };
            renderCard();
            return;
          }
          submitBtn.disabled = true;
          submitBtn.textContent = 'Signing in…';
          try {
            const res = await api.login({ email, password: pw.input.value });
            onAuthenticated(res.user);
          } catch (err) {
            let devPreviewUrl = null;
            if (err.payload?.needsVerification) {
              try {
                const resend = await api.resendVerification(email);
                devPreviewUrl = resend.devPreviewUrl || null;
              } catch {
                // Keep original error message.
              }
            }
            feedback = { kind: 'error', text: err.message, devPreviewUrl };
            renderCard();
          }
        },
      },
      el(
        'div',
        { class: 'field' },
        el('label', { class: 'label', for: 'login-email' }, hasDomainLock ? `@${allowedDomain} Email` : 'Email address'),
        emailInput,
        emailHint
      ),
      pw.node,
      el(
        'div',
        { class: 'auth-inline-links' },
        el(
          'button',
          {
            id: 'btn-forgot-password',
            type: 'button',
            class: 'text-link-btn',
            onClick: () => setMode('forgot', null),
          },
          'Forgot password?'
        ),
        el(
          'button',
          {
            id: 'btn-switch-register',
            type: 'button',
            class: 'text-link-btn',
            onClick: () => setMode('register', null),
          },
          'New user?'
        )
      ),
      submitBtn
    );

    return [
      el(
        'div',
        { class: 'auth-heading' },
        el('h2', { class: 'auth-title' }, 'Welcome back'),
        el('p', { class: 'auth-subtitle' }, 'Sign in to browse and share study materials.')
      ),
      renderFeedback(),
      form,
    ];
  }

  function renderRegisterForm() {
    const emailPlaceholder = hasDomainLock ? `student@${allowedDomain}` : 'you@example.com';
    const defaultHint = hasDomainLock
      ? `Must end in @${allowedDomain}. Your email is hashed and never stored.`
      : 'Any valid email works. It is hashed and never stored raw.';
    const emailHint = el('span', { class: 'field-hint' }, defaultHint);

    const emailInput = el('input', {
      id: 'reg-email',
      type: 'email',
      class: 'input',
      placeholder: emailPlaceholder,
      autocomplete: 'email',
      required: true,
      onInput: () => {
        const v = emailInput.value.trim();
        if (!v) {
          emailHint.className = 'field-hint';
          emailHint.textContent = defaultHint;
        } else if (isValidEmailInput(v, allowedDomain)) {
          emailHint.className = 'field-hint ok';
          emailHint.textContent = 'Valid email address.';
        } else if (v.includes('@')) {
          emailHint.className = 'field-hint err';
          emailHint.textContent = hasDomainLock
            ? `Only @${allowedDomain} emails can register.`
            : 'Please enter a valid email address.';
        }
      },
    });

    const aliasInput = el('input', {
      id: 'reg-alias',
      type: 'text',
      class: 'input',
      placeholder: 'Leave blank for auto-alias (e.g. Scholar-4821)',
      maxlength: 28,
      autocomplete: 'off',
    });

    const pw = passwordField(
      'reg-password',
      'Password',
      'Min 8 characters with letters and numbers',
      'new-password'
    );

    const submitBtn = el(
      'button',
      { id: 'reg-submit', type: 'submit', class: 'btn btn-primary btn-block' },
      'Create account'
    );

    const form = el(
      'form',
      {
        class: 'auth-form',
        onSubmit: async (e) => {
          e.preventDefault();
          const email = emailInput.value.trim();
          if (!isValidEmailInput(email, allowedDomain)) {
            feedback = {
              kind: 'error',
              text: hasDomainLock
                ? `Only @${allowedDomain} emails can register.`
                : 'Please enter a valid email address.',
            };
            renderCard();
            return;
          }
          submitBtn.disabled = true;
          submitBtn.textContent = 'Creating account…';
          try {
            const res = await api.register({
              email,
              password: pw.input.value,
              alias: aliasInput.value.trim(),
            });
            if (!res.requiresVerification && res.user) {
              onAuthenticated(res.user);
              return;
            }
            setMode('login', {
              kind: 'success',
              text: res.message,
              devPreviewUrl: res.devPreviewUrl || null,
            });
          } catch (err) {
            feedback = { kind: 'error', text: err.message };
            renderCard();
          }
        },
      },
      el(
        'div',
        { class: 'field' },
        el('label', { class: 'label', for: 'reg-email' }, hasDomainLock ? `@${allowedDomain} Email` : 'Email address'),
        emailInput,
        emailHint
      ),
      el(
        'div',
        { class: 'field' },
        el(
          'label',
          { class: 'label', for: 'reg-alias' },
          'Anonymous study handle',
          el('span', { class: 'label-opt' }, '(optional)')
        ),
        aliasInput,
        el(
          'span',
          { class: 'field-hint' },
          'Do not enter your real name, roll number, or phone number.'
        )
      ),
      pw.node,
      submitBtn
    );

    return [
      el(
        'div',
        { class: 'auth-heading' },
        el('h2', { class: 'auth-title' }, 'Create account'),
        el(
          'p',
          { class: 'auth-subtitle' },
          hasDomainLock
            ? `Exclusively for users with an @${allowedDomain} email.`
            : 'Anyone can join — upload notes, exam papers, and study info.'
        )
      ),
      renderFeedback(),
      form,
    ];
  }

  function renderForgotForm() {
    const emailInput = el('input', {
      id: 'forgot-email',
      type: 'email',
      class: 'input',
      placeholder: hasDomainLock ? `student@${allowedDomain}` : 'you@example.com',
      required: true,
    });
    const submitBtn = el(
      'button',
      { id: 'forgot-submit', type: 'submit', class: 'btn btn-primary btn-block' },
      'Send reset link'
    );

    return [
      el(
        'div',
        { class: 'auth-heading' },
        el('h2', { class: 'auth-title' }, 'Reset password'),
        el('p', { class: 'auth-subtitle' }, 'Enter your account email to generate a one-time reset link.')
      ),
      renderFeedback(),
      el(
        'form',
        {
          class: 'auth-form',
          onSubmit: async (e) => {
            e.preventDefault();
            submitBtn.disabled = true;
            submitBtn.textContent = 'Preparing link…';
            try {
              const res = await api.forgotPassword(emailInput.value.trim());
              feedback = {
                kind: 'success',
                text: res.message,
                devPreviewUrl: res.devPreviewUrl || null,
              };
              renderCard();
            } catch (err) {
              feedback = { kind: 'error', text: err.message };
              renderCard();
            }
          },
        },
        el(
          'div',
          { class: 'field' },
          el('label', { class: 'label', for: 'forgot-email' }, 'Email address'),
          emailInput
        ),
        submitBtn,
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-ghost btn-block',
            onClick: () => setMode('login', null),
          },
          'Back to sign in'
        )
      ),
    ];
  }

  function renderResetForm() {
    const pw = passwordField(
      'reset-password',
      'New password',
      'Min 8 characters with letters and numbers',
      'new-password'
    );
    const submitBtn = el(
      'button',
      { id: 'reset-submit', type: 'submit', class: 'btn btn-primary btn-block' },
      'Update password'
    );

    return [
      el(
        'div',
        { class: 'auth-heading' },
        el('h2', { class: 'auth-title' }, 'Choose a new password'),
        el('p', { class: 'auth-subtitle' }, 'All existing sessions will be signed out.')
      ),
      renderFeedback(),
      el(
        'form',
        {
          class: 'auth-form',
          onSubmit: async (e) => {
            e.preventDefault();
            submitBtn.disabled = true;
            submitBtn.textContent = 'Updating…';
            try {
              const res = await api.resetPassword(actionToken, pw.input.value);
              actionToken = null;
              setMode('login', { kind: 'success', text: res.message });
            } catch (err) {
              feedback = { kind: 'error', text: err.message };
              renderCard();
            }
          },
        },
        pw.node,
        submitBtn,
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-ghost btn-block',
            onClick: () => setMode('login', null),
          },
          'Back to sign in'
        )
      ),
    ];
  }

  function renderCard() {
    let body;
    if (mode === 'register') body = renderRegisterForm();
    else if (mode === 'forgot') body = renderForgotForm();
    else if (mode === 'reset') body = renderResetForm();
    else if (mode === 'verify') {
      body = [
        el('div', { class: 'auth-heading' }, el('h2', { class: 'auth-title' }, 'Verifying email')),
        renderFeedback(),
      ];
    } else body = renderLoginForm();

    const modeNote = meta.localMode
      ? 'Browser-local mode: data and hashed accounts stay in this browser (IndexedDB). Deploy the Node server on main to share across devices.'
      : 'Privacy guarantee: no names, phone numbers, roll numbers, or raw email addresses are stored. Credentials are isolated and hashed.';

    const privacyFooter = el(
      'div',
      { class: 'auth-privacy-note' },
      icon('shield', 'icon-sm'),
      el('span', null, modeNote)
    );

    const card = el('section', { class: 'auth-card' }, renderTabs(), body, privacyFooter);
    cardMount.replaceChildren(card);
  }

  if (mode === 'verify' && actionToken) {
    triggerVerify(actionToken);
  } else {
    renderCard();
  }

  return page;
}
