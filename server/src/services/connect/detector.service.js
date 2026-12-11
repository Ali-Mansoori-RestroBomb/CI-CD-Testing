import { detectors } from './detectors/index.js';

export async function detect({ headers, rows }) {
  const scored = await Promise.all(
    detectors.map((d) =>
      Promise.resolve(d.detect(headers, rows)).then((c) => ({
        name: d.meta.name,
        confidence: c,
        detector: d,
      }))
    )
  );
  scored.sort((a, b) => b.confidence - a.confidence);
  const best = scored[0];
  if (!best || best.confidence < 0.5) {
    return { source: null, confidence: 'low', fallback: 'manual_mapping' };
  }
  if (best.confidence >= 0.8) {
    return { source: best.name, confidence: 'high', detector: best.detector };
  }
  return { source: best.name, confidence: 'medium', detector: best.detector, suggestManualReview: true };
}
