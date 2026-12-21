import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { BellRing, BellOff, Phone, Volume2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getNewOrderAlerts } from "@/lib/queries";
import { formatINRFromPaise } from "@/lib/format";
import { formatMobile } from "@/lib/phone";

const CURSOR_KEY = "jata_order_alert_cursor";
const SOUND_KEY = "jata_order_alert_sound";
const POLL_MS = 8000;

const read = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } };

// Web Audio ring (no audio file needed). Browsers only allow sound after a user
// click, so the receptionist enables it once per page load via the sidebar button.
function useRinger() {
  const ctxRef = useRef(null);
  const timerRef = useRef(null);

  const tone = (ctx, freq, start, dur) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.value = freq;
    const t0 = ctx.currentTime + start;
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(0.5, t0 + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
  };

  const ring = useCallback(() => {
    const ctx = ctxRef.current;
    if (!ctx || ctx.state !== "running") return false;
    [0, 0.3, 0.6, 0.9].forEach((o, i) => tone(ctx, i % 2 ? 660 : 880, o, 0.22));
    return true;
  }, []);

  // Must be called from a click handler. Returns true if audio is running.
  const unlock = useCallback(async () => {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    if (!ctxRef.current) ctxRef.current = new AC();
    await ctxRef.current.resume();
    return ctxRef.current.state === "running";
  }, []);

  const start = useCallback(() => {
    if (timerRef.current) return;
    ring();
    timerRef.current = setInterval(ring, 2500);
  }, [ring]);

  const stop = useCallback(() => {
    clearInterval(timerRef.current);
    timerRef.current = null;
  }, []);

  useEffect(() => stop, [stop]);
  return { unlock, start, stop, ring };
}

export default function NewOrderAlerts() {
  const ringer = useRinger();
  // Cursor = placedAt of the last order the receptionist acknowledged. Persisted, so
  // orders that arrive while the panel is closed still alert on the next visit.
  const cursorRef = useRef(read(CURSOR_KEY) || (() => { const now = new Date().toISOString(); write(CURSOR_KEY, now); return now; })());
  const [ackedIds, setAckedIds] = useState(() => new Set());
  const [soundOn, setSoundOn] = useState(() => read(SOUND_KEY) === "on");
  const [audioReady, setAudioReady] = useState(false);
  const [muted, setMuted] = useState(false);

  const { data } = useQuery({
    queryKey: ["new-order-alerts"],
    queryFn: () => getNewOrderAlerts(cursorRef.current),
    refetchInterval: POLL_MS,
    refetchIntervalInBackground: true,
    retry: true,
  });

  const queue = useMemo(() => (data || []).filter((o) => !ackedIds.has(o.id)), [data, ackedIds]);
  const current = queue[0];

  // Ring while an order is waiting (and sound is on and not muted via "Call now").
  useEffect(() => {
    if (current && soundOn && audioReady && !muted) ringer.start();
    else ringer.stop();
  }, [current, soundOn, audioReady, muted, ringer]);

  // A new order un-mutes the ringer.
  useEffect(() => { setMuted(false); }, [current?.id]);

  // Flash the tab title so it's noticeable from another tab.
  useEffect(() => {
    if (!queue.length) return undefined;
    const original = document.title;
    let on = false;
    const t = setInterval(() => { on = !on; document.title = on ? `🔔 (${queue.length}) NEW ORDER` : original; }, 1000);
    return () => { clearInterval(t); document.title = original; };
  }, [queue.length]);

  // If sound was left on before a reload, the first click anywhere re-activates audio.
  useEffect(() => {
    if (!soundOn || audioReady) return undefined;
    const onFirstClick = async () => { if (await ringer.unlock()) setAudioReady(true); };
    window.addEventListener("pointerdown", onFirstClick, { once: true });
    return () => window.removeEventListener("pointerdown", onFirstClick);
  }, [soundOn, audioReady, ringer]);

  async function toggleSound() {
    if (soundOn) {
      setSoundOn(false); write(SOUND_KEY, "off"); ringer.stop();
      return;
    }
    const ok = await ringer.unlock();
    setAudioReady(ok); setSoundOn(true); write(SOUND_KEY, "on");
    if (ok) ringer.ring(); // test ring so they know it works
  }

  function acknowledge(order) {
    cursorRef.current = order.placedAt;
    write(CURSOR_KEY, order.placedAt);
    setAckedIds((prev) => new Set(prev).add(order.id));
  }

  function acknowledgeAll() {
    const last = queue[queue.length - 1];
    if (!last) return;
    cursorRef.current = last.placedAt;
    write(CURSOR_KEY, last.placedAt);
    setAckedIds((prev) => new Set([...prev, ...queue.map((o) => o.id)]));
  }

  const needsTap = soundOn && !audioReady;

  return (
    <>
      <div className="mt-4 border-t border-border pt-4">
        <button
          onClick={toggleSound}
          className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium ${soundOn ? "bg-emerald-50 text-emerald-800" : "text-muted-foreground hover:bg-muted"}`}
        >
          {soundOn ? <Volume2 className="h-4 w-4" /> : <BellOff className="h-4 w-4" />}
          {soundOn ? "Order sound: ON" : "Enable order sound"}
        </button>
        {needsTap && <p className="mt-1 px-3 text-xs text-amber-700">Click anywhere on the page to activate sound.</p>}
        {!soundOn && <p className="mt-1 px-3 text-xs text-muted-foreground">Turn on to hear a ring for each new order.</p>}
      </div>

      {current && (
        <div className="fixed inset-0 z-[100] grid place-items-center bg-black/60 p-4" role="alertdialog" aria-modal="true" aria-label="New order">
          <div className="w-full max-w-md rounded-3xl bg-card p-6 shadow-2xl ring-4 ring-primary/40">
            <div className="flex items-center gap-3">
              <span className="grid h-11 w-11 animate-pulse place-items-center rounded-full bg-primary text-primary-foreground"><BellRing className="h-5 w-5" /></span>
              <div>
                <h2 className="font-display text-2xl leading-tight text-foreground">New order!</h2>
                <p className="text-xs text-muted-foreground">{queue.length > 1 ? `${queue.length} orders waiting for a call` : "Call the customer to confirm"} · {current.orderNumber}</p>
              </div>
            </div>

            <div className="mt-5 rounded-2xl bg-muted/50 p-4 text-center">
              <p className="text-sm text-muted-foreground">{current.customerName}</p>
              <a href={`tel:${current.customerPhone}`} className="mt-1 block font-display text-3xl font-semibold tracking-wide text-primary">{formatMobile(current.customerPhone)}</a>
            </div>

            <dl className="mt-4 space-y-1.5 text-sm">
              <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Payment</dt><dd className="font-medium text-foreground">{current.paymentMethod === "cod" ? `Cash on Delivery – collect ${formatINRFromPaise(current.totalPaise)}` : `Paid online – ${formatINRFromPaise(current.totalPaise)}`}</dd></div>
              <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Items</dt><dd className="text-foreground">{current.itemCount}</dd></div>
              <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Deliver to</dt><dd className="text-right text-foreground">{current.address}</dd></div>
              {current.notes && <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Notes</dt><dd className="text-right text-foreground">{current.notes}</dd></div>}
            </dl>

            <div className="mt-6 grid gap-2">
              <Button asChild size="lg" className="rounded-full" onClick={() => setMuted(true)}>
                <a href={`tel:${current.customerPhone}`}><Phone className="mr-2 h-4 w-4" /> Call now</a>
              </Button>
              <div className="grid grid-cols-2 gap-2">
                <Button asChild variant="outline" className="rounded-full" onClick={() => acknowledge(current)}>
                  <Link to={`/admin/orders/${current.id}`}>View order</Link>
                </Button>
                <Button variant="outline" className="rounded-full" onClick={() => acknowledge(current)}>Done – stop alert</Button>
              </div>
              {queue.length > 1 && <button onClick={acknowledgeAll} className="text-xs text-muted-foreground underline">Dismiss all {queue.length}</button>}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
