'use client';

import { SegmentProvider } from '../context/SegmentContext';

export default function ClientProviders({ children }) {
  return <SegmentProvider>{children}</SegmentProvider>;
}
