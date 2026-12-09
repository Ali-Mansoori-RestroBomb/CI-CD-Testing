import { create } from 'zustand';

/** The order the server is holding for this person, as VoiceDraftCard shows it. */
export const useVoiceDraftStore = create((set) => ({
  draft: null,
  setDraft: (draft) => set({ draft }),
}));
