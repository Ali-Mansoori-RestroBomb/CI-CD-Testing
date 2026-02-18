/**
 * E2E environment. Use E2E_BASE_URL_* and E2E_API_BASE_URL for target apps.
 * Run tests with server (5000), client (5173), customer-pwa (5174) already running.
 */
export const dashboardBaseURL =
  process.env.E2E_BASE_URL_DASHBOARD || 'http://localhost:5173';
export const pwaBaseURL =
  process.env.E2E_BASE_URL_PWA || 'http://localhost:5174';
export const apiBaseURL =
  process.env.E2E_API_BASE_URL || 'http://localhost:8000';

export const superadminUsername =
  process.env.E2E_SUPERADMIN_USERNAME || process.env.SUPERADMIN_USERNAME || 'admin@admin.com';
export const superadminPassword =
  process.env.E2E_SUPERADMIN_PASSWORD || process.env.SUPERADMIN_PASSWORD || 'admin@123';


  console.log(superadminPassword)
  console.log(superadminUsername)