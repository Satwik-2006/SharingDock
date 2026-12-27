import { api } from './api.js';
import { brandLockup, el, icon } from './constants.js';

function isValidCollegeEmailInput(value, allowedDomain) {
  const v = value.trim().toLowerCase();
  const parts = v.split('@');
  if (parts.length !== 2) return false;
  return parts[0].length > 0 && parts[1] === allowedDomain;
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
  const allowedDomain = meta.allowedDomain || 'mlritm.ac.in';
  let mode = initialMode; // 'login' | 'register' | 'forgot' | 'verify' | 'reset'
  let feedback = null; // { kind: 'error' | 'success' | 'info', text, devPreviewUrl?, needsResend? }

  const page = el('div', { class: 'auth-page' });

  // Left editorial artwork column
  const hero = el(
    'aside',
    { class: 'auth-hero', 'aria-label': 'About SharingDock' },
    el('img', {
      src: '/assets/study-hall.jpg',
      alt: 'Sunlit university library reading table with open notebooks and textbooks',
      class: 'auth-hero-img',
    }),
    el('div', { class: 'auth-hero-scrim', 'aria-hidden': 'true' }),
    el(
      'div',
      { class: 'auth-hero-content' },
      el('span', { class: 'auth-hero-kicker' }, 'Marri Laxman Reddy Institute of Technology & Management'),
      el('h1', { class: 'auth-hero-title' }, 'A quiet, shared study dock for MLRITM students.'),
      el(
        'p',
        { class: 'auth-hero-lead' },
        'Exchange lecture notes, previous exam papers, lab manuals, and study updates across every semester — locked strictly to verified college emails and built with zero personal data storage.'
      ),
      el(
        'div',
        { class: 'auth-principles' },
        el('span', { class: 'auth-principle' }, icon('shield', 'icon-sm'), `@${allowedDomain} only`),
        el('span', { class: 'auth-principle' }, icon('lock', 'icon-sm'), 'Uploader-only edits'),
        el('span', { class: 'auth-principle' }, icon('check', 'icon-sm'), 'No personal info stored')
      )
    )
  );

  // Right interactive panel
  const cardMount = el('div', { class: 'auth-card-wrap' });
  const panel = el(
    'main',
    { class: 'auth-panel' },
    el(
      'div',
      { class: 'auth-panel-top' },
      brandLockup(),
      el('span', { class: 'domain-chip' }, `@${allowedDomain}`)
    ),
    cardMount,
    el(
      'footer',
      { class: 'auth-footer', id: 'login-footer' },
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
          el('strong', null, 'Local preview mode (SMTP not connected yet)'),
          el(
            'span',
            null,
            'Open this one-time link to finish the flow locally. When you connect SMTP or cloud later, this link is sent strictly by email.'
          ),
          el(
            'button',
            {
              type: 'button',
              class: 'btn btn-secondary btn-sm',
              onClick: () => {
                if (targetHash.startsWith('#verify=')) {
                  const tok = decodeURIComponent(targetHash.slice('#verify='.length));
                  triggerVerify(tok);
                } else if (targetHash.startsWith('#reset=')) {
                  const tok = decodeURIComponent(targetHash.slice('#reset='.length));
                  actionToken = tok;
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
    const emailHint = el(
      'span',
      { class: 'field-hint' },
      `Use your official @${allowedDomain} student email.`
    );
    const emailInput = el('input', {
      id: 'login-email',
      type: 'email',
      class: 'input',
      placeholder: `student@${allowedDomain}`,
      autocomplete: 'username',
      required: true,
      onInput: () => {
        const v = emailInput.value.trim();
        if (!v) {
          emailHint.className = 'field-hint';
          emailHint.textContent = `Use your official @${allowedDomain} student email.`;
        } else if (isValidCollegeEmailInput(v, allowedDomain)) {
          emailHint.className = 'field-hint ok';
          emailHint.textContent = `Valid @${allowedDomain} domain.`;
        } else if (v.includes('@')) {
          emailHint.className = 'field-hint err';
          emailHint.textContent = `Only @${allowedDomain} emails are allowed to sign in.`;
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
          if (!isValidCollegeEmailInput(email, allowedDomain)) {
            feedback = {
              kind: 'error',
              text: `Access restricted: only official @${allowedDomain} student emails can sign in.`,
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
        el('label', { class: 'label', for: 'login-email' }, 'MLRITM Email'),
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
          'New student?'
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
    const emailHint = el(
      'span',
      { class: 'field-hint' },
      `Must end in @${allowedDomain}. Your email is hashed and never stored.`
    );
    const emailInput = el('input', {
      id: 'reg-email',
      type: 'email',
      class: 'input',
      placeholder: `student@${allowedDomain}`,
      autocomplete: 'email',
      required: true,
      onInput: () => {
        const v = emailInput.value.trim();
        if (!v) {
          emailHint.className = 'field-hint';
          emailHint.textContent = `Must end in @${allowedDomain}. Your email is hashed and never stored.`;
        } else if (isValidCollegeEmailInput(v, allowedDomain)) {
          emailHint.className = 'field-hint ok';
          emailHint.textContent = `Eligible @${allowedDomain} email.`;
        } else if (v.includes('@')) {
          emailHint.className = 'field-hint err';
          emailHint.textContent = `Only official @${allowedDomain} emails can create an account.`;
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
      'Create student account'
    );

    const form = el(
      'form',
      {
        class: 'auth-form',
        onSubmit: async (e) => {
          e.preventDefault();
          const email = emailInput.value.trim();
          if (!isValidCollegeEmailInput(email, allowedDomain)) {
            feedback = {
              kind: 'error',
              text: `Only official @${allowedDomain} student emails can register.`,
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
        el('label', { class: 'label', for: 'reg-email' }, 'MLRITM Email'),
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
        el('h2', { class: 'auth-title' }, 'Create student account'),
        el(
          'p',
          { class: 'auth-subtitle' },
          `Exclusively for students with an @${allowedDomain} email.`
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
      placeholder: `student@${allowedDomain}`,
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
        el(
          'p',
          { class: 'auth-subtitle' },
          `Enter your @${allowedDomain} email to generate a one-time reset link.`
        )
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
          el('label', { class: 'label', for: 'forgot-email' }, 'MLRITM Email'),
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

    const privacyFooter = el(
      'div',
      { class: 'auth-privacy-note' },
      icon('shield', 'icon-sm'),
      el(
        'span',
        null,
        'Privacy guarantee: no names, phone numbers, roll numbers, or raw email addresses are stored. Credentials are isolated and hashed with scrypt + keyed HMAC.'
      )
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
