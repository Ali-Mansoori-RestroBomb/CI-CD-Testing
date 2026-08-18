import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import TemplatePicker from '../TemplatePicker.jsx';
import { OPS_TEMPLATES } from '../../../config/opsTemplates.js';

describe('TemplatePicker', () => {
  it('renders one card per template, with its name, blurb and task count', () => {
    render(<TemplatePicker onChoose={vi.fn()} onStartEmpty={vi.fn()} />);
    for (const tpl of OPS_TEMPLATES) {
      const card = screen.getByRole('button', { name: new RegExp(`use the ${tpl.name} template`, 'i') });
      expect(card).toHaveTextContent(tpl.name);
      expect(card).toHaveTextContent(tpl.blurb);
      expect(card).toHaveTextContent(`${tpl.tasks.length} task${tpl.tasks.length === 1 ? '' : 's'}`);
    }
  });

  it('offers Start empty alongside the templates', () => {
    render(<TemplatePicker onChoose={vi.fn()} onStartEmpty={vi.fn()} />);
    expect(screen.getByRole('button', { name: /^start empty$/i })).toBeInTheDocument();
  });

  // Test-hygiene trap the brief names by name: "a picker test asserting the
  // cards render proves nothing about what choosing one DOES." The test
  // above only proves three buttons exist with the right labels — it would
  // stay green even if every one of them called `onChoose(OPS_TEMPLATES[0])`
  // regardless of which was clicked. This is the test that actually
  // distinguishes the cards from one another: click one specific card,
  // assert `onChoose` received THAT exact template object, not merely that
  // "some" call happened.
  it('choosing a template calls onChoose with that exact template object', async () => {
    const user = userEvent.setup();
    const onChoose = vi.fn();
    render(<TemplatePicker onChoose={onChoose} onStartEmpty={vi.fn()} />);
    const fullDay = OPS_TEMPLATES.find((t) => t.id === 'full-day');
    await user.click(screen.getByRole('button', { name: /use the full day template/i }));
    expect(onChoose).toHaveBeenCalledTimes(1);
    expect(onChoose).toHaveBeenCalledWith(fullDay);
  });

  it('choosing a different card calls onChoose with a different template object', async () => {
    const user = userEvent.setup();
    const onChoose = vi.fn();
    render(<TemplatePicker onChoose={onChoose} onStartEmpty={vi.fn()} />);
    const cafeDaily = OPS_TEMPLATES.find((t) => t.id === 'cafe-daily');
    await user.click(screen.getByRole('button', { name: /use the cafe daily template/i }));
    expect(onChoose).toHaveBeenCalledTimes(1);
    expect(onChoose).toHaveBeenCalledWith(cafeDaily);
    expect(onChoose).not.toHaveBeenCalledWith(OPS_TEMPLATES.find((t) => t.id === 'full-day'));
  });

  it('Start empty calls onStartEmpty and never onChoose', async () => {
    const user = userEvent.setup();
    const onChoose = vi.fn();
    const onStartEmpty = vi.fn();
    render(<TemplatePicker onChoose={onChoose} onStartEmpty={onStartEmpty} />);
    await user.click(screen.getByRole('button', { name: /^start empty$/i }));
    expect(onStartEmpty).toHaveBeenCalledTimes(1);
    expect(onChoose).not.toHaveBeenCalled();
  });
});
