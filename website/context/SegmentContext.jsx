'use client';

import { createContext, useContext, useState, useEffect, useCallback } from 'react';

const SEGMENT_KEY = 'restrobomb-segment';

export const SEGMENTS = {
  QSR: 'qsr',
  RESTAURANT: 'restaurant',
};

const SegmentContext = createContext({
  segment: SEGMENTS.QSR,
  setSegment: () => {},
  isQSR: true,
  isRestaurant: false,
});

function readStoredSegment() {
  if (typeof window === 'undefined') return SEGMENTS.QSR;
  try {
    const stored = localStorage.getItem(SEGMENT_KEY);
    if (stored === SEGMENTS.QSR || stored === SEGMENTS.RESTAURANT) return stored;
  } catch (_) {}
  return SEGMENTS.QSR;
}

export function SegmentProvider({ children }) {
  const [segment, setSegmentState] = useState(SEGMENTS.QSR);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setSegmentState(readStoredSegment());
    setMounted(true);
  }, []);

  const setSegment = useCallback((value) => {
    setSegmentState(value);
    try {
      localStorage.setItem(SEGMENT_KEY, value);
    } catch (_) {}
  }, []);

  const value = {
    segment: mounted ? segment : SEGMENTS.QSR,
    setSegment,
    isQSR: segment === SEGMENTS.QSR,
    isRestaurant: segment === SEGMENTS.RESTAURANT,
  };

  return (
    <SegmentContext.Provider value={value}>
      {children}
    </SegmentContext.Provider>
  );
}

export function useSegment() {
  const ctx = useContext(SegmentContext);
  if (!ctx) throw new Error('useSegment must be used within SegmentProvider');
  return ctx;
}
