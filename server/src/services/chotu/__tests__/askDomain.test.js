import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { classifyAsk } from '../askDomain.js';

describe('classifyAsk — which knowledge domain a spoken ask is about', () => {
  const rows = [
    ['Aaj kitna sale hua?', 'sales', 'fact'],
    ['Sales kaise badhau?', 'sales', 'advice'],
    ['Spicy mein kya accha hai?', 'menu', 'fact'],
    ['Table 4 ka bill kitna hai?', 'tables', 'fact'],
    ['Kal se zyada bika kya?', 'sales', 'fact'],
    ['Ramesh ki salary kitni hai?', 'staff', 'fact'],
    ['4 log ke liye kitna wait hai?', 'tables', 'fact'],
    ['Kal kitni parties chali gayi, kitna loss?', 'money', 'fact'],
    ['Is hafte ka sale?', 'sales', 'fact'],
    ['Paneer kitna bacha hai?', 'stock', 'fact'],
    ['Aaj mausam kaisa hai?', 'outside', 'fact'],
  ];
  for (const [text, domain, kind] of rows) {
    it(`"${text}" -> ${domain} (${kind})`, () => {
      const r = classifyAsk(text);
      assert.equal(r?.domain, domain);
      assert.equal(r?.kind, kind);
    });
  }

  it('wages is its own topic inside staff', () => {
    assert.equal(classifyAsk('Ramesh ki salary kitni hai?').topic, 'wages');
  });

  it('walk-away loss is its own topic inside money', () => {
    assert.equal(classifyAsk('Kal kitni parties chali gayi, kitna loss?').topic, 'walkaway');
  });

  describe('order speech is not an ask', () => {
    for (const text of ['do paneer tikka', 'punch kar do', 'ho gaya', 'table 4 pe do chai', 'ek special thali', 'bill print karo']) {
      it(`"${text}" -> null`, () => assert.equal(classifyAsk(text), null));
    }
  });
});
