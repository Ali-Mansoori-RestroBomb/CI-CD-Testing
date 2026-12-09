import { createContext, useContext } from 'react';

export const CustomerSessionContext = createContext(null);

export function useCustomerSession() {
  const ctx = useContext(CustomerSessionContext);
  if (!ctx) throw new Error('useCustomerSession must be used within CustomerSessionProvider');
  return ctx;
}
console.log(1);

export function useCustomerSessionOptional() {
  return useContext(CustomerSessionContext);
}
