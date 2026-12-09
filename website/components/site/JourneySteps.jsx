'use client';

import Character from './Character';

/**
 * The vertical form of the journey, for portrait sequences.
 *
 * A phone or a tablet frame is tall and narrow, so it takes a column rather
 * than the full width, and the horizontal rail that sits under a 16:9 frame
 * has nowhere to go. Here the steps run down the side of the screen instead,
 * and the active step carries its caption inline — so the sentence describing
 * what you are looking at is next to the thing, not under it.
 *
 * Same contract as JourneyRail: real buttons, `aria-current` on the active
 * step, the connector doubling as progress.
 */
export default function JourneySteps({ steps, captions, active, onSelect }) {
  return (
    <ol className="relative">
      {steps.map((step, i) => {
        const done = i <= active;
        const isActive = i === active;
        const last = i === steps.length - 1;
        return (
          <li key={step.label} className="relative">
            <button
              type="button"
              onClick={() => onSelect(i)}
              aria-current={isActive ? 'step' : undefined}
              className="group flex w-full items-start gap-3.5 py-2.5 text-left"
            >
              <span className="relative flex shrink-0 flex-col items-center self-stretch" aria-hidden="true">
                <span
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ring-1 transition-colors duration-500 ${
                    isActive ? 'bg-ember/12 ring-ember/45' : 'bg-white/[.03] ring-glassline'
                  }`}
                >
                  <Character
                    name={step.char}
                    className={`h-[18px] w-[18px] transition-colors duration-500 ${
                      isActive ? 'text-ember' : done ? 'text-mid' : 'text-low'
                    } group-hover:text-hi`}
                  />
                </span>
                {/* Connector runs to the next character, and fills behind the
                    steps already taken. */}
                {!last && (
                  <span
                    className={`w-px flex-1 transition-colors duration-500 ${
                      i < active ? 'bg-ember/45' : 'bg-glassline'
                    }`}
                  />
                )}
              </span>

              <span className="min-w-0 pb-1">
                <span
                  className={`block text-[14px] font-medium leading-snug transition-colors duration-500 ${
                    isActive ? 'text-hi' : 'text-low'
                  } group-hover:text-mid`}
                >
                  {step.label}
                </span>
                {isActive && captions?.[i] && (
                  <span className="mt-1 block text-[13px] leading-relaxed text-mid">{captions[i]}</span>
                )}
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}
