import { MemoryRouter } from 'react-router-dom';
import { StaffSessionContext } from '../StaffSessionContext.js';

export const ME = {
  id: 's1', name: 'Asha', role: 'cashier', isManager: false, sections: { hr: true, ops: true }, grace: 10,
};

export function withSession(ui, me = ME, path = '/staff-app') {
  return (
    <MemoryRouter initialEntries={[path]}>
      <StaffSessionContext.Provider value={{ me, signOut: () => {} }}>{ui}</StaffSessionContext.Provider>
    </MemoryRouter>
  );
}
