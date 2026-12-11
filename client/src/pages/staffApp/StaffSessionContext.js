import { createContext, useContext } from 'react';

/** The signed-in person (`GET /me`) and a way to sign out, for every staff screen. */
export const StaffSessionContext = createContext(null);
export const useStaffSession = () => useContext(StaffSessionContext);
