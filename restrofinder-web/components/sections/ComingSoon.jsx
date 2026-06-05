"use client";
import { useState } from "react";
import SectionHeading from "../ui/SectionHeading";
import Pill from "../ui/Pill";
import { CITIES } from "@/content/copy";

export default function ComingSoon() {
  const [email, setEmail] = useState("");
  const [city, setCity] = useState("");
  const [status, setStatus] = useState("idle"); // "idle" | "loading" | "success" | "error"
  const [errorMsg, setErrorMsg] = useState("");

  async function handleSubmit(e) {
    e.preventDefault();
    setErrorMsg("");

    // Lazy-import validator + submit to keep this a client chunk
    const { validateWaitlist, submitWaitlist } = await import("@/lib/waitlist");
    const validation = validateWaitlist({ email, city });
    if (!validation.ok) {
      setErrorMsg(validation.error);
      return;
    }

    setStatus("loading");
    try {
      await submitWaitlist({ email, city });
      setStatus("success");
    } catch (err) {
      setStatus("error");
      setErrorMsg(err.message || "Could not join the waitlist. Try again.");
    }
  }

  return (
    <section id="cities" className="py-20 md:py-28">
      <div className="mx-auto max-w-6xl px-6">
        <div className="mx-auto max-w-3xl text-center">
          <p className="mb-4 text-sm font-semibold uppercase tracking-widest text-[var(--color-accent)]">
            Expanding soon
          </p>
          <SectionHeading>{CITIES.heading}</SectionHeading>
          <p className="mt-5 text-lg leading-[1.7] text-[var(--color-secondary)]">
            {CITIES.sub}
          </p>

          {/* City pills */}
          <div
            className="mt-8 flex flex-wrap items-center justify-center gap-3"
            aria-label="Coming soon cities"
          >
            {CITIES.list.map((c) => (
              <Pill key={c}>{c}</Pill>
            ))}
          </div>
        </div>

        {/* Waitlist form */}
        <div
          className="mx-auto mt-12 max-w-lg rounded-2xl border border-[var(--color-border)] bg-white p-8 shadow-sm"
        >
          {status === "success" ? (
            <div className="flex flex-col items-center gap-4 py-4 text-center">
              <div
                className="flex h-12 w-12 items-center justify-center rounded-full"
                style={{ background: "rgba(161,98,7,0.1)" }}
                aria-hidden="true"
              >
                <svg
                  className="h-6 w-6 text-[var(--color-accent)]"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="m4.5 12.75 6 6 9-13.5"
                  />
                </svg>
              </div>
              <p
                className="text-xl font-semibold text-[var(--color-primary)]"
                style={{ fontFamily: "var(--font-serif)" }}
              >
                You&rsquo;re on the list ✦
              </p>
              <p className="text-sm text-[var(--color-secondary)]">
                We&rsquo;ll let you know the moment your city goes live.
              </p>
            </div>
          ) : (
            <form onSubmit={handleSubmit} noValidate aria-label="City waitlist form">
              <p
                className="mb-6 text-lg font-semibold text-[var(--color-primary)]"
                style={{ fontFamily: "var(--font-serif)" }}
              >
                {CITIES.cta}
              </p>

              {/* Email */}
              <div className="mb-4">
                <label
                  htmlFor="waitlist-email"
                  className="mb-1.5 block text-sm font-medium text-[var(--color-primary)]"
                >
                  Email address <span aria-hidden="true" className="text-[var(--color-accent)]">*</span>
                  <span className="sr-only">(required)</span>
                </label>
                <input
                  id="waitlist-email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-background)] px-4 py-3 text-sm text-[var(--color-primary)] placeholder-[var(--color-secondary)] transition-colors focus:border-[var(--color-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--color-accent)] focus:ring-offset-1 min-h-[44px]"
                  aria-required="true"
                  aria-describedby={errorMsg ? "waitlist-error" : undefined}
                />
              </div>

              {/* City */}
              <div className="mb-6">
                <label
                  htmlFor="waitlist-city"
                  className="mb-1.5 block text-sm font-medium text-[var(--color-primary)]"
                >
                  Your city <span aria-hidden="true" className="text-[var(--color-accent)]">*</span>
                  <span className="sr-only">(required)</span>
                </label>
                <select
                  id="waitlist-city"
                  required
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-background)] px-4 py-3 text-sm text-[var(--color-primary)] transition-colors focus:border-[var(--color-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--color-accent)] focus:ring-offset-1 min-h-[44px] cursor-pointer"
                  aria-required="true"
                >
                  <option value="">Select a city…</option>
                  {CITIES.list.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                  <option value="Other">Other</option>
                </select>
              </div>

              {/* Inline error */}
              {errorMsg && (
                <p
                  id="waitlist-error"
                  role="alert"
                  className="mb-4 text-sm font-medium"
                  style={{ color: "#B91C1C" }}
                >
                  {errorMsg}
                </p>
              )}

              <button
                type="submit"
                disabled={status === "loading"}
                className="inline-flex w-full items-center justify-center gap-2 rounded-full px-7 py-3.5 text-base font-medium text-white transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] focus-visible:ring-offset-2 cursor-pointer min-h-[44px] disabled:opacity-60 disabled:cursor-not-allowed"
                style={{
                  background:
                    status === "loading"
                      ? "var(--color-secondary)"
                      : "var(--color-primary)",
                }}
                aria-live="polite"
              >
                {status === "loading" ? (
                  <>
                    <svg
                      className="h-4 w-4 animate-spin"
                      fill="none"
                      viewBox="0 0 24 24"
                      aria-hidden="true"
                    >
                      <circle
                        className="opacity-25"
                        cx="12"
                        cy="12"
                        r="10"
                        stroke="currentColor"
                        strokeWidth="4"
                      />
                      <path
                        className="opacity-75"
                        fill="currentColor"
                        d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
                      />
                    </svg>
                    Joining…
                  </>
                ) : (
                  "Notify me"
                )}
              </button>
            </form>
          )}
        </div>
      </div>
    </section>
  );
}
