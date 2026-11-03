import { describe, it, expect } from 'vitest';
import { voiceAgentOn } from '../voiceGate.js';

const onPlan = { plan: { tier: 'growth', isActive: true, featureOverrides: { posVoice: true } } };

describe('voiceAgentOn (#266 bug 8, QA case FLAG-1)', () => {
  it('is off when the master switch is off, even with the plan feature on', () => {
    expect(voiceAgentOn({ ...onPlan, flags: { posVoiceSpine: false } })).toBe(false);
  });
  it('is off when the flag was never set', () => {
    expect(voiceAgentOn({ ...onPlan, flags: {} })).toBe(false);
    expect(voiceAgentOn(onPlan)).toBe(false);
    expect(voiceAgentOn(null)).toBe(false);
  });
  it('is off when the plan has no voice, even with the master switch on', () => {
    expect(voiceAgentOn({ plan: { tier: 'starter', isActive: true, featureOverrides: { posVoice: false } }, flags: { posVoiceSpine: true } })).toBe(false);
  });
  it('is on only with both', () => {
    expect(voiceAgentOn({ ...onPlan, flags: { posVoiceSpine: true } })).toBe(true);
  });
});
