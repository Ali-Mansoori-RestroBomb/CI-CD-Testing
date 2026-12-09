import { fireEvent } from '@testing-library/react';

// Drive a SearchableSelect in tests: open its trigger and click the option
// carrying `value` (options render with data-value). The menu is portalled to
// <body>, so query the whole document for the listbox.
export function pickOption(trigger, value) {
  fireEvent.click(trigger);
  const opt = document.querySelector(`[role="listbox"] [data-value="${String(value)}"]`);
  if (!opt) throw new Error(`pickOption: no option with value "${value}"`);
  fireEvent.click(opt);
}
