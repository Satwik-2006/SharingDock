import nodemailer from 'nodemailer';

/**
 * Transient email sender for verification & password-reset links.
 * Raw student email addresses are passed strictly in memory to SMTP and never persisted.
 * When SMTP is not configured locally, returns a one-time preview link if devPreviewLinks is enabled.
 */
export function createMailer(config) {
  let transporter = null;

  if (config.smtp) {
    transporter = nodemailer.createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.secure,
      auth:
        config.smtp.user || config.smtp.pass
          ? { user: config.smtp.user, pass: config.smtp.pass }
          : undefined,
    });
  }

  async function sendLink({ to, subject, heading, body, actionLabel, url }) {
    if (transporter) {
      await transporter.sendMail({
        from: config.smtp.from,
        to,
        subject,
        text: `${heading}\n\n${body}\n\n${actionLabel}: ${url}\n\nSharingDock stores no personal information — your email address is not retained after sending this message.`,
      });
      return { delivered: true, previewUrl: null };
    }

    if (config.devPreviewLinks) {
      return { delivered: false, previewUrl: url };
    }

    return { delivered: false, previewUrl: null };
  }

  return {
    isSmtpConfigured: Boolean(transporter),

    sendVerificationEmail(to, url) {
      return sendLink({
        to,
        subject: 'Verify your MLRITM email for SharingDock',
        heading: 'Confirm your MLRITM student account',
        body: 'Click the link below within 30 minutes to activate your SharingDock account. Your email address is not stored in our database.',
        actionLabel: 'Verify email',
        url,
      });
    },

    sendPasswordResetEmail(to, url) {
      return sendLink({
        to,
        subject: 'Reset your SharingDock password',
        heading: 'Password reset request',
        body: 'Click the link below within 15 minutes to set a new password. If you did not request this, you can safely ignore this message.',
        actionLabel: 'Reset password',
        url,
      });
    },
  };
}
