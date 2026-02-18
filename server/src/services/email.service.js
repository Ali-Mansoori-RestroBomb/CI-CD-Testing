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
 * Send login credentials to a new restaurant owner.
 * @param {{ to: string, ownerName: string, restaurantName: string, password: string, loginUrl?: string }} opts
 */
export async function sendRestaurantOwnerCredentials(opts) {
  const { to, ownerName, restaurantName, password } = opts;
  const loginUrl = opts.loginUrl || LOGIN_URL;

  const subject = `Your TableOS login for ${restaurantName}`;
  const text = [
    `Hi ${ownerName},`,
    '',
    `Your restaurant "${restaurantName}" has been set up on TableOS.`,
    '',
    'Login details:',
    `  URL: ${loginUrl}`,
    `  Email: ${to}`,
    `  Password: ${password}`,
    '',
    'Use the link above and sign in with your email and this password.',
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
