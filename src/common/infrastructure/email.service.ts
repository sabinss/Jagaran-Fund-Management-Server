import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import { config } from '../../config/index.js';
import { logger } from '../../config/logger.js';

const transporter: Transporter = nodemailer.createTransport({
  host: config.mail.host,
  port: config.mail.port,
  auth: {
    user: config.mail.user,
    pass: config.mail.pass,
  },
});

export async function sendMail(to: string, subject: string, html: string) {
  const info = await transporter.sendMail({
    from: config.mail.from,
    to,
    subject,
    html,
  });
  logger.info('Email sent', { messageId: info.messageId, to });
}

export function buildActivationEmail(name: string, activationUrl: string) {
  const subject = 'Activate your Kosh account';
  const html = `
    <div style="font-family: sans-serif; max-width: 480px; margin: 0 auto;">
      <h2>Welcome to Kosh, ${escapeHtml(name)}!</h2>
      <p>You've been invited to join the Jagaran Samuha management system.</p>
      <p>Click the button below to set your password and activate your account. This link expires in 7 days.</p>
      <p style="text-align: center; margin: 32px 0;">
        <a href="${escapeHtml(activationUrl)}"
           style="background: #2563eb; color: #fff; padding: 12px 24px; border-radius: 6px; text-decoration: none; font-weight: 600;">
          Activate Account
        </a>
      </p>
      <p style="font-size: 13px; color: #6b7280;">
        If the button doesn't work, copy and paste this URL into your browser:<br/>
        <a href="${escapeHtml(activationUrl)}">${escapeHtml(activationUrl)}</a>
      </p>
    </div>
  `;
  return { subject, html };
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
