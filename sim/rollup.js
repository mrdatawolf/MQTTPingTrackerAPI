// Frozen v1 rollup field set, computed the same way as the real agent
// (../MQTTPingTracker/agent/src/aggregator.js). Copied rather than imported
// so the simulator works without the sibling repo checked out; if the agent's
// math changes, update this too.
export function computeRollup(minute, samples) {
  const latencies = samples.filter((s) => s.ok).map((s) => s.ms).sort((a, b) => a - b);
  const sent = samples.length;
  const lost = sent - latencies.length;

  let lossRuns = 0;
  let longestRun = 0;
  let run = 0;
  for (const s of samples) {
    if (!s.ok) {
      run += 1;
      if (run === 1) lossRuns += 1;
      if (run > longestRun) longestRun = run;
    } else {
      run = 0;
    }
  }

  const n = latencies.length;
  return {
    v: 1,
    minute,
    sent,
    lost,
    minMs: n ? latencies[0] : null,
    avgMs: n ? Number((latencies.reduce((a, b) => a + b, 0) / n).toFixed(1)) : null,
    maxMs: n ? latencies[n - 1] : null,
    p95Ms: n ? latencies[Math.min(n - 1, Math.ceil(n * 0.95) - 1)] : null,
    lossRuns,
    longestRun,
  };
}

export function minuteOf(date) {
  const d = new Date(date);
  d.setUTCSeconds(0, 0);
  return d.toISOString();
}
