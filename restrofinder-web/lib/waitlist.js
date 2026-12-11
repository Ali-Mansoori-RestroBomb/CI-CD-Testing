const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Validate a waitlist submission payload.
 * Pure function — no side effects, safe for Node --test.
 * @param {{ email: string, city: string }} payload
 * @returns {{ ok: true } | { ok: false, error: string }}
 */
export function validateWaitlist({ email, city }) {
  if (!email || !EMAIL.test(email)) return { ok: false, error: "Enter a valid email." };
  if (!city || !city.trim()) return { ok: false, error: "Pick a city." };
  return { ok: true };
}

/**
 * Submit a waitlist entry via Supabase REST (anon insert).
 * Reads NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY from env.
 * Throws on failure.
 * @param {{ email: string, city: string }} payload
 */
export async function submitWaitlist({ email, city }) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !key) {
    throw new Error("Supabase is not configured. Please try again later.");
  }

  const res = await fetch(`${url}/rest/v1/restrofinder_waitlist`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: key,
      Authorization: `Bearer ${key}`,
      Prefer: "return=minimal",
    },
    body: JSON.stringify({ email, city }),
  });

  if (!res.ok) {
    // 409 = duplicate email — treat as success to avoid enumeration
    if (res.status === 409) return;
    throw new Error("Could not join the waitlist. Try again.");
  }
}
