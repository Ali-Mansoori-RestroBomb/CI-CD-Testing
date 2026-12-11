'use client';
import { useEffect, useState } from 'react';
import { apiBase } from '../../lib/lead';
import { parseLiveStats, POLL_MS } from '../../lib/liveStats';

/*
 * One poller for the whole page, however many numbers subscribe to it (the
 * hero and the stat strip both do). Polls while at least one subscriber is
 * mounted and the tab is visible; a hidden tab asks nothing. Any failure keeps
 * the last good figure — or the baked-in one if there has never been a live one.
 */
let live = null;
const subscribers = new Set();
let timer = null;
let listening = false;

async function refresh() {
  try {
    const res = await fetch(`${apiBase()}/public/site-stats`, { credentials: 'omit' });
    if (!res.ok) return;
    const next = parseLiveStats(await res.json());
    if (!next) return;
    live = next;
    subscribers.forEach((fn) => fn(live));
  } catch {
    /* offline, CORS, API down: the page keeps the number it already shows */
  }
}

function start() {
  if (timer || document.visibilityState === 'hidden') return;
  refresh();
  timer = setInterval(refresh, POLL_MS);
}

function stop() {
  clearInterval(timer);
  timer = null;
}

function onVisibility() {
  if (document.visibilityState === 'hidden') stop();
  else if (subscribers.size) start();
}

export default function useLiveStats() {
  const [value, setValue] = useState(live);
  useEffect(() => {
    subscribers.add(setValue);
    if (!listening) {
      document.addEventListener('visibilitychange', onVisibility);
      listening = true;
    }
    start();
    return () => {
      subscribers.delete(setValue);
      if (!subscribers.size) {
        stop();
        document.removeEventListener('visibilitychange', onVisibility);
        listening = false;
      }
    };
  }, []);
  return value;
}
