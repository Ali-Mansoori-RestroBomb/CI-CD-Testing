/**
 * F6 (#176): guest listening may not run in a real service until the DPDP notice
 * at the table exists. Until the product owner lifts that, the enable script can
 * only ever write to the isolated test database.
 */
export const TEST_DB_NAME = 'restrobomb_test';

export function assertTestDatabase({ env = process.env, dbName = null } = {}) {
  if (env.USE_DEV_DB !== '1') {
    throw new Error('guest-assist: refusing — set USE_DEV_DB=1 (restrobomb_test only, pending the DPDP notice)');
  }
  if (dbName !== null && dbName !== TEST_DB_NAME) {
    throw new Error(`guest-assist: refusing — connected to "${dbName}", not ${TEST_DB_NAME}`);
  }
}
