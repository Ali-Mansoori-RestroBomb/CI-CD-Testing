import nodemailer from 'nodemailer';

const SMTP_HOST = process.env.SMTP_HOST;
const SMTP_PORT = Number(process.env.SMTP_PORT) || 587;
const SMTP_SECURE = process.env.SMTP_SECURE === 'true';
const SMTP_USER = process.env.SMTP_USER;
const SMTP_PASS = process.env.SMTP_PASS;
const SMTP_FROM = process.env.SMTP_FROM;
const defaultBase = (process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/$/, '');
const LOGIN_URL = process.env.LOGIN_URL || `${defaultBase}/login`;

export function isEmailConfigured() {
  return !!(SMTP_HOST && SMTP_USER && SMTP_PASS && SMTP_FROM);
}

let transporter = null;

function getTransporter() {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: SMTP_HOST,
      port: SMTP_PORT,
      secure: SMTP_SECURE,
      auth: {
        user: SMTP_USER,
        pass: SMTP_PASS,
      },
    });
  }
  return transporter;
}

/**
 * Generic send-email helper.
 * @param {{ to: string, subject: string, text: string, html?: string }} opts
 * @returns {Promise<boolean>} true if sent, false if SMTP not configured
 */
export async function sendEmail({ to, subject, text, html }) {
  if (!isEmailConfigured()) {
    console.warn('[email] SMTP not configured, skipping email to', to);
    return false;
  }
  await getTransporter().sendMail({
    from: SMTP_FROM,
    to,
    subject,
    text,
    html: html || undefined,
  });
  return true;
}

/**
 * Build professional HTML email template for login credentials.
 */
function buildCredentialsEmailHtml(opts) {
  const { ownerName, restaurantName, password, loginUrl } = opts;
  const email = opts.to;
  const escapedName = (ownerName || 'there').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const escapedRestaurant = (restaurantName || '').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const escapedEmail = (email || '').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const escapedPassword = (password || '').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Your RestroBomb Login</title>
</head>
<body style="margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; background-color: #f4f4f5; line-height: 1.6;">
  <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%" style="background-color: #f4f4f5;">
    <tr>
      <td style="padding: 40px 20px;">
        <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%" style="max-width: 560px; margin: 0 auto; background-color: #ffffff; border-radius: 12px; box-shadow: 0 4px 6px rgba(0, 0, 0, 0.07); overflow: hidden;">
          <tr>
            <td style="padding: 40px 40px 32px; background: linear-gradient(135deg, #ea580c 0%, #c2410c 100%);">
              <h1 style="margin: 0; font-size: 24px; font-weight: 600; color: #ffffff; letter-spacing: -0.02em;">RestroBomb</h1>
              <p style="margin: 8px 0 0; font-size: 14px; color: rgba(255, 255, 255, 0.9);">Restaurant management made simple</p>
            </td>
          </tr>
          <tr>
            <td style="padding: 32px 40px;">
              <p style="margin: 0 0 24px; font-size: 16px; color: #1f2937;">Hi ${escapedName},</p>
              <p style="margin: 0 0 24px; font-size: 15px; color: #4b5563;">Your restaurant <strong style="color: #1f2937;">"${escapedRestaurant}"</strong> has been set up. Use the credentials below to access your dashboard.</p>

              <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%" style="margin: 24px 0; background-color: #f9fafb; border-radius: 8px; border: 1px solid #e5e7eb;">
                <tr>
                  <td style="padding: 20px 24px;">
                    <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%">
                      <tr>
                        <td style="padding-bottom: 12px;">
                          <span style="font-size: 11px; font-weight: 600; color: #9ca3af; text-transform: uppercase; letter-spacing: 0.05em;">Email</span>
                          <p style="margin: 4px 0 0; font-size: 15px; font-weight: 500; color: #1f2937; font-family: 'SF Mono', Monaco, monospace;">${escapedEmail}</p>
                        </td>
                      </tr>
                      <tr>
                        <td>
                          <span style="font-size: 11px; font-weight: 600; color: #9ca3af; text-transform: uppercase; letter-spacing: 0.05em;">Password</span>
                          <p style="margin: 4px 0 0; font-size: 15px; font-weight: 500; color: #1f2937; font-family: 'SF Mono', Monaco, monospace;">${escapedPassword}</p>
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>

              <p style="margin: 0 0 24px; font-size: 14px; color: #6b7280;">Click the button below to sign in. We recommend changing your password after your first login.</p>

              <table role="presentation" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td style="border-radius: 8px; background-color: #ea580c;">
                    <a href="${loginUrl}" target="_blank" rel="noopener" style="display: inline-block; padding: 14px 28px; font-size: 15px; font-weight: 600; color: #ffffff; text-decoration: none;">Sign in to dashboard</a>
                  </td>
                </tr>
              </table>

              <p style="margin: 24px 0 0; font-size: 13px; color: #9ca3af;">Or copy and paste this link into your browser:<br><a href="${loginUrl}" style="color: #ea580c; word-break: break-all;">${loginUrl}</a></p>
            </td>
          </tr>
          <tr>
            <td style="padding: 24px 40px; background-color: #f9fafb; border-top: 1px solid #e5e7eb;">
              <p style="margin: 0; font-size: 12px; color: #9ca3af;">If you didn't request this account, you can safely ignore this email.</p>
              <p style="margin: 8px 0 0; font-size: 12px; color: #9ca3af;">RestroBomb &middot; Restaurant SaaS</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

/**
 * Send login credentials to a new restaurant owner.
 * @param {{ to: string, ownerName: string, restaurantName: string, password: string, loginUrl?: string }} opts
 */
export async function sendRestaurantOwnerCredentials(opts) {
  const { to, ownerName, restaurantName, password } = opts;
  const loginUrl = opts.loginUrl || LOGIN_URL;

  const subject = `Your RestroBomb login for ${restaurantName}`;
  const text = [
    `Hi ${ownerName},`,
    '',
    `Your restaurant "${restaurantName}" has been set up on RestroBomb.`,
    '',
    'Login details:',
    `  URL: ${loginUrl}`,
    `  Email: ${to}`,
    `  Password: ${password}`,
    '',
    'Use the link above and sign in with your email and this password.',
  ].join('\n');

  const html = buildCredentialsEmailHtml({ ...opts, loginUrl });

  const mailOptions = {
    from: SMTP_FROM,
    to,
    subject,
    text,
    html,
  };

  const transport = getTransporter();
  await transport.sendMail(mailOptions);
}

/**
 * Send password reset OTP to restaurant owner.
 * @param {{ to: string, otp: string }} opts
 * @throws If SMTP is not configured
 */
export async function sendPasswordResetOtp(opts) {
  const { to, otp } = opts;
  if (!isEmailConfigured()) {
    throw new Error('Email is not configured');
  }
  const subject = 'Your TableOS password reset code';
  const text = [
    'You requested a password reset for your TableOS restaurant account.',
    '',
    `Your reset code is: ${otp}`,
    '',
    'This code expires in 10 minutes. If you did not request this, you can ignore this email.',
  ].join('\n');

  const mailOptions = {
    from: SMTP_FROM,
    to,
    subject,
    text,
  };

  const transport = getTransporter();
  await transport.sendMail(mailOptions);
}

/**
 * Send invoice PDF to customer by email.
 * @param {{ to: string, restaurantName: string, tableNumber: number, invoiceNumber: string, pdfBuffer: Buffer }} opts
 */
export async function sendInvoiceEmail(opts) {
  const { to, restaurantName, tableNumber, invoiceNumber, pdfBuffer } = opts;
  if (!isEmailConfigured()) {
    throw new Error('Email is not configured');
  }
  const subject = `Your bill – ${restaurantName} (Table ${tableNumber})`;
  const text = [
    `Thank you for dining with us.`,
    '',
    `Please find your invoice attached for Table ${tableNumber}.`,
    `Invoice number: ${invoiceNumber}`,
    '',
    `– ${restaurantName}`,
  ].join('\n');

  const mailOptions = {
    from: SMTP_FROM,
    to,
    subject,
    text,
    attachments: [
      {
        filename: `invoice-table-${tableNumber}-${invoiceNumber}.pdf`,
        content: pdfBuffer,
        contentType: 'application/pdf',
      },
    ],
  };

  const transport = getTransporter();
  await transport.sendMail(mailOptions);
}
