import { describe, it, expect, beforeEach } from 'vitest';
import { useAuthStore } from '../authStore.js';

beforeEach(() => {
  localStorage.clear();
  const s = useAuthStore.getState();
  s.setGroupSession(null);
  s.backToGroup(null);
});

describe('group session', () => {
  it('setGroupSession marks a group user with no active branch', () => {
    useAuthStore.getState().setGroupSession({ id: 'g1', role: 'group_owner', groupId: 'g1', email: 'g@x.com' });
    const s = useAuthStore.getState();
    expect(s.user.role).toBe('group_owner');
    expect(s.activeBranch).toBe(null);
    expect(s.isGroup()).toBe(true);
  });

  it('enterBranchSession swaps to branch user + records active branch; backToGroup restores', () => {
    const st = useAuthStore.getState();
    st.setGroupSession({ id: 'g1', role: 'group_owner', groupId: 'g1', email: 'g@x.com' });
    st.enterBranchSession({ user: { role: 'owner', restaurantId: 'r1', actingAs: 'group', access: 'view', groupId: 'g1' }, restaurantId: 'r1', name: 'Branch A', access: 'view' });
    let s = useAuthStore.getState();
    expect(s.user.role).toBe('owner');
    expect(s.activeBranch.access).toBe('view');
    expect(s.activeBranch.name).toBe('Branch A');
    st.backToGroup({ id: 'g1', role: 'group_owner', groupId: 'g1', email: 'g@x.com' });
    s = useAuthStore.getState();
    expect(s.user.role).toBe('group_owner');
    expect(s.activeBranch).toBe(null);
  });
});
