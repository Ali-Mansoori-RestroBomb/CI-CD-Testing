'use client';

import Character from './Character';

/**
 * The journey under a frame sequence: who is doing what, at each step.
 *
 * This replaces the step dots rather than sitting beside them. Dots say
 * "slide 3 of 5"; a rail of people says "the guest sat, the order went in,
 * the kitchen fired" — which is the argument the section is making. The
 * steps stay real buttons, so the sequence remains keyboard-operable.
 *
 * The connector fills up to the active step, so the rail doubles as a
 * progress indicator without needing a second control.
 */
export default function JourneyRail({ steps, active, onSelect }) {
  return (
    /* Column count comes from the journey, not from a class: sequences run
       four or five steps and a hardcoded grid-cols-5 left a gap on the four. */
    <ol
      className="mt-5 grid gap-1.5 sm:gap-3"
      style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}
    >
      {steps.map((step, i) => {
        const done = i <= active;
        const isActive = i === active;
        return (
          <li key={step.label}>
            <button
              type="button"
              onClick={() => onSelect(i)}
              aria-current={isActive ? 'step' : undefined}
              className="group flex w-full flex-col items-center gap-2 text-center"
            >
              {/* Connector sits behind the character and fills to the active step. */}
              <span className="relative flex h-px w-full items-center" aria-hidden="true">
                <span className={`h-px w-full transition-colors duration-500 ${done ? 'bg-ember' : 'bg-glassline'}`} />
              </span>

              <Character
                name={step.char}
                className={`h-6 w-6 shrink-0 transition-colors duration-500 sm:h-7 sm:w-7 ${
                  isActive ? 'text-ember' : done ? 'text-mid' : 'text-low'
                } group-hover:text-hi`}
              />

              <span
                className={`text-[10.5px] leading-tight transition-colors duration-500 sm:text-[12px] ${
                  isActive ? 'text-hi' : 'text-low'
                } group-hover:text-mid`}
              >
                {step.label}
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}
