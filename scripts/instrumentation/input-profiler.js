/**
 * Input latency via the Event Timing API.
 *
 * Perceived sluggishness is often input latency, not low FPS: a module with a
 * heavy click/keydown handler (on the canvas or a sheet) makes the UI feel slow
 * even at 60fps. Event Timing reports, per interaction, the input delay
 * (queueing) and the handler processing time. We track recent slow interactions
 * and the worst one (an INP-style metric).
 *
 * Attribute the offending handler by correlating an event's timestamp with the
 * LoAF tab's scripts (whose invokerType is "event-listener") at the same time.
 */

import { store } from "../store.js";

let observer = null;

function supports(type) {
  try {
    return PerformanceObserver.supportedEntryTypes?.includes(type);
  } catch {
    return false;
  }
}

function handle(entry) {
  if (!store.config.enableInputLatency) return;
  store.recordInput({
    name: entry.name,
    delay: Number((entry.processingStart - entry.startTime).toFixed(1)),
    processing: Number((entry.processingEnd - entry.processingStart).toFixed(1)),
    duration: entry.duration,
    interactionId: entry.interactionId || 0
  });
}

export function installInputProfiler() {
  if (observer || !supports("event")) return;
  observer = new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) handle(entry);
  });
  try {
    observer.observe({ type: "event", durationThreshold: 16, buffered: true });
  } catch {
    try {
      observer.observe({ entryTypes: ["event"] });
    } catch {
      observer = null;
    }
  }
}
