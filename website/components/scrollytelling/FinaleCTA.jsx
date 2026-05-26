"use client";

import { useState } from "react";

const PHONE_REGEX = /^[6-9]\d{9}$/;

function resolveApiBase() {
  if (process.env.NEXT_PUBLIC_API_URL) return process.env.NEXT_PUBLIC_API_URL;
  if (typeof window !== "undefined") {
    const host = window.location.hostname;
    if (host === "restrobomb.com" || host === "www.restrobomb.com") {
      return "https://app.restrobomb.com/api/v1";
    }
  }
  return "http://localhost:5000/api/v1";
}

function normalizePhone(raw) {
  let digits = raw.replace(/\D/g, "");
  if (digits.startsWith("0")) digits = digits.replace(/^0+/, "");
  if (digits.startsWith("91") && digits.length === 12) return digits.slice(2);
  return digits;
}

export default function FinaleCTA() {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [state, setState] = useState("idle"); // idle | submitting | success | error
  const [error, setError] = useState("");

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    const trimmedName = name.trim();
    const normalizedPhone = normalizePhone(phone);
    if (trimmedName.length < 2) {
      setError("Please enter your name");
      return;
    }
    if (!PHONE_REGEX.test(normalizedPhone)) {
      setError("Please enter a valid 10-digit Indian mobile number");
      return;
    }
    setState("submitting");
    try {
      // source MUST be one of the Lead model's enum values:
      //   ['website','website_v2','manual','referral','event','social','other']
      // Using 'website_v2' for the cinematic-scrollytelling rebuild so leads
      // from the new site are distinguishable from legacy 'website' leads in
      // the dashboard pipeline. (Original 'home_finale' string was rejected
      // by Mongoose validation → 500 → lead never saved.)
      const res = await fetch(`${resolveApiBase()}/public/leads`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: trimmedName,
          phone: normalizedPhone,
          source: "website_v2",
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setState("success");
      if (typeof window !== "undefined" && window.dataLayer) {
        window.dataLayer.push({ event: "demo_lead_submitted" });
      }
      if (typeof window !== "undefined" && window.plausible) {
        window.plausible("demo_lead_submitted");
      }
    } catch (err) {
      console.error(err);
      setState("error");
      setError("Something went wrong. Please try again.");
    }
  }

  return (
    <section id="finale" className="relative min-h-screen bg-surface-base flex items-center justify-center px-6 py-24">
      <div className="max-w-2xl w-full text-center">
        <h2 className="font-display text-5xl lg:text-7xl text-text-primary uppercase tracking-tight leading-tight mb-12">
          Your Friday.<br />Without the fire.
        </h2>

        {state === "success" ? (
          <p className="text-text-secondary text-lg">
            Got it. We'll call within 24 hours. — RestroBomb team
          </p>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4 max-w-md mx-auto">
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Your name"
              autoComplete="name"
              className="w-full px-4 py-3 bg-surface-raised border border-surface-border rounded-md text-text-primary placeholder:text-text-tertiary focus:outline-none focus:border-amber-500"
              disabled={state === "submitting"}
            />
            <input
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="Mobile number"
              autoComplete="tel"
              className="w-full px-4 py-3 bg-surface-raised border border-surface-border rounded-md text-text-primary placeholder:text-text-tertiary focus:outline-none focus:border-amber-500"
              disabled={state === "submitting"}
            />
            {error && <p className="text-danger text-sm">{error}</p>}
            <button
              type="submit"
              disabled={state === "submitting"}
              className="w-full px-6 py-3 rounded-md bg-amber-500 text-surface-base font-medium hover:bg-amber-400 transition-colors disabled:opacity-60"
            >
              {state === "submitting" ? "Sending…" : "Book a 15-min demo →"}
            </button>
          </form>
        )}

        <div className="mt-16 flex justify-center">
          <img src="/logo-wordmark.svg" alt="" width="120" height="20" className="h-5 text-text-tertiary" />
        </div>
      </div>
    </section>
  );
}
