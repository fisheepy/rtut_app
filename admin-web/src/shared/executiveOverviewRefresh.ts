const eastern = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", dateStyle: "short" });

export function startRefresh(load: (signal: AbortSignal) => Promise<boolean>, now = Date.now, visible = () => !document.hidden) {
  const abort = new AbortController();
  let pending = false, queued = false, last = 0, retry = 0, day = "";
  async function refresh(force = false, resume = false) {
    if (abort.signal.aborted) return;
    if (pending) { queued ||= force; return; }
    const time = now();
    if (!force && (!visible() || time < retry || (!retry && day === eastern.format(time) && time - last < (resume ? 300000 : 900000)))) return;
    pending = true;
    day = eastern.format(time);
    try {
      const ok = await load(abort.signal);
      last = now();
      retry = ok ? 0 : last + 60000;
    } finally {
      pending = false;
      const next = queued;
      queued = false;
      if (next || day !== eastern.format(now())) void refresh(next);
    }
  }
  return { refresh, stop: () => abort.abort(), superseded: () => queued };
}
