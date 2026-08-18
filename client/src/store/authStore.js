import { create } from 'zustand';
import api from '../api/axiosInstance.js';
import { clearKdsDeviceToken } from '../utils/kdsDeviceToken.js';

// Persist the user so an offline reload stays logged in. The auth cookie itself lives
// 7 days server-side; the only bug was treating a network error as "logged out".
const USER_KEY = 'rb-user';
function loadUser() {
  try { return JSON.parse(localStorage.getItem(USER_KEY) || 'null'); } catch { return null; }
}
function saveUser(u) {
  try { u ? localStorage.setItem(USER_KEY, JSON.stringify(u)) : localStorage.removeItem(USER_KEY); } catch { /* ignore */ }
}

// Which branch (if any) a group owner is currently "inside". Persisted so a reload
// keeps the operator in the branch they were viewing; server-side the auth cookie
// already carries the branch token, this just tracks UI state.
const ACTIVE_BRANCH_KEY = 'rb-active-branch';
function loadActiveBranch() {
  try { return JSON.parse(localStorage.getItem(ACTIVE_BRANCH_KEY) || 'null'); } catch { return null; }
}
function saveActiveBranch(ab) {
  try { ab ? localStorage.setItem(ACTIVE_BRANCH_KEY, JSON.stringify(ab)) : localStorage.removeItem(ACTIVE_BRANCH_KEY); } catch { /* ignore */ }
}

export const useAuthStore = create((set) => ({
  user: loadUser(),
  activeBranch: loadActiveBranch(),
  setAuth: (user) => { saveUser(user); set({ user }); },
  // Group owner login: no branch is active yet.
  setGroupSession: (user) => { saveUser(user); saveActiveBranch(null); set({ user, activeBranch: null }); },
  // Group owner enters a branch: server has already swapped the auth cookie to the
  // branch token; track the branch user + which branch here.
  enterBranchSession: ({ user, restaurantId, name, access }) => {
    saveUser(user);
    const ab = { restaurantId, name, access };
    saveActiveBranch(ab);
    set({ user, activeBranch: ab });
  },
  // Server has re-minted the group cookie (via POST /group/resume); restore group user.
  backToGroup: (user) => { saveUser(user); saveActiveBranch(null); set({ user, activeBranch: null }); },
  // Both chain identities: the single owner, and the executives (CFO/CMO/...)
  // added by the chain-roles feature. Matching only 'group_owner' bounced every
  // executive straight back to /login — a successful sign-in that landed on the
  // login form.
  isGroup: () => ['group_owner', 'group_member'].includes(useAuthStore.getState().user?.role),
  logout: async () => {
    saveUser(null);
    saveActiveBranch(null);
    /**
     * Never present on a real staff browser — `captureKdsDeviceToken` refuses the
     * key anywhere but /kitchen and refuses it outright while a user is logged in,
     * and a kitchen screen has no user and so never logs out. Belt and braces for
     * a token that reached storage before either of those guards existed: dropping
     * it here stops the next logged-out visit turning into somebody else's board.
     */
    clearKdsDeviceToken();
    set({ user: null, activeBranch: null });
    try {
      await api.post('/restaurants/sessions/logout');
    } catch (_) { /* ignore */ }
  },
  restoreSession: async () => {
    try {
      const { data } = await api.get('/auth/me');
      saveUser(data.user);
      set({ user: data.user });
      return true;
    } catch (err) {
      // Real 401 (server reachable, session invalid) → clear.
      // Network error (offline) → KEEP the last-known user so the app stays usable offline.
      if (err?.response?.status === 401) {
        saveUser(null);
        set({ user: null });
        return false;
      }
      const cached = loadUser();
      set({ user: cached });
      return !!cached;
    }
  },
  isOwner: () => useAuthStore.getState().user?.role === 'owner',
  isSuperadmin: () => ['root', 'support', 'sales'].includes(useAuthStore.getState().user?.role),
}));
