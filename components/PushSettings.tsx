"use client";

import { useCallback, useEffect, useState } from "react";

import { HelpLink } from "@/components/HelpLink";
import { LocalTime } from "./LocalTime";
import { apiFetch, jsonBody } from "./api-client";
import { useConfirm } from "./ConfirmDialog";
import { isIos, isStandalone } from "./pwa/platform";

/** Geräte-Eintrag wie GET /api/push ihn liefert (lib/notifications/subscriptions.ts). */
export type PushDevice = {
  id: string;
  label: string;
  createdAt: string;
  lastSuccessAt: string | null;
  failureCount: number;
};

export type PushStatus = {
  enabled: boolean;
  /** Warum nicht nutzbar: vom Betreiber abgeschaltet oder gerade technisch nicht möglich. */
  reason: "disabled" | "unavailable" | null;
  publicKey: string | null;
  devices: PushDevice[];
};

/** Merkt sich, welcher Eintrag der Liste dieses Gerät ist (nur zur Anzeige). */
export const THIS_DEVICE_KEY = "stammbaum-push-geraet";

/**
 * Zustand auf diesem Gerät:
 * - checking: wird noch ermittelt (erste Darstellung, auch auf dem Server)
 * - server-off: Push auf dem Server abgeschaltet oder gerade nicht möglich
 * - ios-install: iPhone/iPad im Browser — erst nach „Zum Home-Bildschirm“
 * - unsupported: Browser kann kein Web-Push
 * - no-worker: kein Service Worker aktiv (Entwicklungsserver, privates Fenster …)
 * - denied: Mitteilungen im Browser blockiert
 * - renew: Der Browser hat ein Abo zu einem anderen Server-Schlüssel (der
 *   Server hat neue Schlüssel) — Schalter aus, Bitte um neues Einschalten
 * - off / on: Schalter
 */
type DeviceState =
  | "checking"
  | "server-off"
  | "ios-install"
  | "unsupported"
  | "no-worker"
  | "denied"
  | "renew"
  | "off"
  | "on";

function pushSupported(): boolean {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

/** Registrierung des Service Workers, höchstens `ms` warten. */
async function workerRegistration(ms = 4000): Promise<ServiceWorkerRegistration | null> {
  const existing = await navigator.serviceWorker.getRegistration("/").catch(() => undefined);
  if (existing?.active) return existing;
  const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), ms));
  return Promise.race([navigator.serviceWorker.ready.catch(() => null), timeout]);
}

/** base64url → Uint8Array (applicationServerKey). */
function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/**
 * Gehört das Browser-Abo zum öffentlichen Schlüssel des Servers? `null`, wenn
 * der Browser den Schlüssel nicht verrät (dann gilt das Abo als passend).
 */
function subscriptionMatchesKey(sub: PushSubscription, publicKey: string | null): boolean | null {
  const raw = sub.options?.applicationServerKey;
  if (!raw || !publicKey) return null;
  const have = new Uint8Array(raw);
  const want = keyBytes(publicKey);
  return have.length === want.length && have.every((b, i) => b === want[i]);
}

function readThisDevice(): string | null {
  try {
    return localStorage.getItem(THIS_DEVICE_KEY);
  } catch {
    return null;
  }
}

function writeThisDevice(id: string | null) {
  try {
    if (id) localStorage.setItem(THIS_DEVICE_KEY, id);
    else localStorage.removeItem(THIS_DEVICE_KEY);
  } catch {
    // ohne Speicher nur ohne Markierung „dieses Gerät“
  }
}

/**
 * Einstellungen „Benachrichtigungen“ (/benachrichtigungen): Geburtstags-
 * Erinnerungen auf diesem Gerät ein- und ausschalten (die Berechtigung fragt
 * der Browser erst beim Einschalten), Liste der eigenen Geräte mit
 * „Entfernen“, „Testmitteilung senden“. Beschreibung:
 * docs/komponenten/benachrichtigungen.md.
 */
export function PushSettings({ initial }: { initial: PushStatus }) {
  const [status, setStatus] = useState<PushStatus>(initial);
  const [state, setState] = useState<DeviceState>("checking");
  const [thisDevice, setThisDevice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const confirm = useConfirm();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const res = await apiFetch<PushStatus>("/api/push");
    if (res.ok) setStatus(res.data);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setThisDevice(readThisDevice());
      let next: DeviceState;
      if (!initial.enabled) next = "server-off";
      else if (isIos() && !isStandalone()) next = "ios-install";
      else if (!pushSupported()) next = "unsupported";
      else if (Notification.permission === "denied") next = "denied";
      else {
        const reg = await workerRegistration();
        if (!reg) next = "no-worker";
        else {
          const sub = await reg.pushManager.getSubscription().catch(() => null);
          if (!sub || Notification.permission !== "granted") next = "off";
          else next = subscriptionMatchesKey(sub, initial.publicKey) === false ? "renew" : "on";
        }
      }
      if (!cancelled) setState(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [initial.enabled, initial.publicKey]);

  async function enable() {
    if (busy || !status.publicKey) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setState(permission === "denied" ? "denied" : "off");
        if (permission !== "denied") setNotice("Ohne deine Erlaubnis kann der Stammbaum keine Mitteilungen zeigen.");
        return;
      }
      const reg = await workerRegistration();
      if (!reg) {
        setState("no-worker");
        return;
      }
      let sub = await reg.pushManager.getSubscription();
      if (sub && subscriptionMatchesKey(sub, status.publicKey) === false) {
        // Abo zu einem alten Server-Schlüssel: beim Server austragen (falls
        // noch bekannt) und im Browser beenden, dann neu anmelden.
        await apiFetch("/api/push/subscriptions", jsonBody("DELETE", { endpoint: sub.endpoint })).catch(() => null);
        await sub.unsubscribe().catch(() => false);
        sub = null;
      }
      if (!sub) {
        sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(status.publicKey) });
      }
      const res = await apiFetch<PushDevice>("/api/push/subscriptions", jsonBody("POST", sub.toJSON()));
      if (!res.ok) {
        await sub.unsubscribe().catch(() => false);
        setError(res.message);
        return;
      }
      writeThisDevice(res.data.id);
      setThisDevice(res.data.id);
      setState("on");
      setNotice("Geburtstags-Benachrichtigungen sind auf diesem Gerät eingeschaltet.");
      await reload();
    } catch (err) {
      setError(`Einschalten hat nicht geklappt: ${(err as Error).message || "unbekannter Fehler"}.`);
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const reg = await workerRegistration();
      const sub = await reg?.pushManager.getSubscription();
      if (sub) {
        await apiFetch("/api/push/subscriptions", jsonBody("DELETE", { endpoint: sub.endpoint }));
        await sub.unsubscribe().catch(() => false);
      }
      writeThisDevice(null);
      setThisDevice(null);
      setState("off");
      setNotice("Auf diesem Gerät kommen keine Geburtstags-Benachrichtigungen mehr.");
      await reload();
    } catch (err) {
      setError(`Ausschalten hat nicht geklappt: ${(err as Error).message || "unbekannter Fehler"}.`);
    } finally {
      setBusy(false);
    }
  }

  async function removeDevice(d: PushDevice) {
    if (busy) return;
    const ok = await confirm({
      title: `Gerät „${d.label}“ entfernen?`,
      text: "Es bekommt dann keine Mitteilungen mehr.",
      confirmLabel: "Entfernen",
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    const res = await apiFetch(`/api/push/subscriptions/${encodeURIComponent(d.id)}`, { method: "DELETE" });
    if (!res.ok) setError(res.message);
    else {
      setNotice(`Gerät „${d.label}“ entfernt.`);
      if (d.id === thisDevice) {
        // Auch das Abo im Browser beenden, damit der Schalter stimmt.
        const reg = await workerRegistration(1000).catch(() => null);
        await (await reg?.pushManager.getSubscription())?.unsubscribe().catch(() => false);
        writeThisDevice(null);
        setThisDevice(null);
        setState((s) => (s === "on" ? "off" : s));
      }
    }
    await reload();
    setBusy(false);
  }

  async function sendTest() {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    const res = await apiFetch<{ sent: number; failed: number; removed: number }>("/api/push/test", { method: "POST" });
    setBusy(false);
    if (!res.ok) {
      setError(res.message);
      return;
    }
    const { sent, failed, removed } = res.data;
    const parts = [
      sent === 1 ? "An 1 Gerät gesendet." : `An ${sent} Geräte gesendet.`,
      failed ? `${failed} ${failed === 1 ? "Gerät" : "Geräte"} nicht erreicht — später erneut versuchen.` : "",
      removed ? `${removed} abgelaufene ${removed === 1 ? "Anmeldung" : "Anmeldungen"} entfernt.` : "",
    ].filter(Boolean);
    if (sent === 0) setError(parts.join(" "));
    else setNotice(parts.join(" "));
    await reload();
  }

  return (
    <div className="space-y-6">
      <section className="card space-y-3 p-4" aria-labelledby="push-this-device" data-testid="push-device" data-state={state}>
        <h2 id="push-this-device" className="section-title">
          Auf diesem Gerät
        </h2>
        <StateText state={state} reason={status.reason} />
        {(state === "off" || state === "on" || state === "renew") && (
          <label className="flex items-start gap-3 text-sm">
            <input
              type="checkbox"
              className="mt-1 h-5 w-5"
              checked={state === "on"}
              disabled={busy}
              onChange={() => void (state === "on" ? disable() : enable())}
              data-testid="push-toggle"
            />
            <span>
              <span className="font-semibold">Geburtstags-Benachrichtigungen</span>
              <span className="block muted">
                Eine Woche vorher und am Tag selbst, für deine Favoriten, die noch leben.
              </span>
            </span>
          </label>
        )}
      </section>

      <div aria-live="polite" className="empty:hidden">
        {error && (
          <p role="alert" className="alert-error" data-testid="push-error">
            {error}
          </p>
        )}
        {notice && !error && (
          <p className="alert-success" data-testid="push-notice">
            {notice}
          </p>
        )}
      </div>

      {status.enabled && (
        <section className="card space-y-3 p-4" aria-labelledby="push-devices-title" data-testid="push-devices">
          <h2 id="push-devices-title" className="section-title">
            Deine Geräte
          </h2>
          {status.devices.length === 0 ? (
            <p className="text-sm muted" data-testid="push-devices-empty">
              Noch kein Gerät angemeldet.
            </p>
          ) : (
            <ul className="divide-y divide-stone-200 dark:divide-stone-700">
              {status.devices.map((d) => (
                <li key={d.id} className="flex flex-wrap items-center gap-3 py-2 text-sm" data-testid="push-device-row">
                  <div className="min-w-[12rem] flex-1">
                    <p className="font-semibold">
                      {d.label}
                      {d.id === thisDevice && <span className="ml-2 font-normal muted">(dieses Gerät)</span>}
                    </p>
                    <p className="muted">
                      Angemeldet <LocalTime iso={d.createdAt} />
                      {d.lastSuccessAt && <> · zuletzt erreicht <LocalTime iso={d.lastSuccessAt} /></>}
                      {d.failureCount > 0 ? ` · ${d.failureCount}× nicht erreicht` : ""}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn-secondary max-md:min-h-11"
                    disabled={busy}
                    onClick={() => void removeDevice(d)}
                  >
                    Entfernen
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div>
            <button
              type="button"
              className="btn-secondary max-md:min-h-11"
              disabled={busy || status.devices.length === 0}
              onClick={() => void sendTest()}
              data-testid="push-test"
            >
              Testmitteilung senden
            </button>
          </div>
        </section>
      )}
    </div>
  );
}

function StateText({ state, reason }: { state: DeviceState; reason: PushStatus["reason"] }) {
  switch (state) {
    case "checking":
      return <p className="text-sm muted">Wird geprüft …</p>;
    case "server-off":
      return (
        <p className="text-sm" data-testid="push-server-off" data-reason={reason ?? undefined}>
          {reason === "disabled"
            ? "Mitteilungen sind auf diesem Server abgeschaltet. Sag einem Administrator Bescheid, wenn du sie nutzen möchtest."
            : "Mitteilungen gehen auf diesem Server gerade nicht. Versuche es später noch einmal — klappt es dann immer noch nicht, sag einem Administrator Bescheid."}
        </p>
      );
    case "ios-install":
      return (
        <div className="space-y-1 text-sm" data-testid="push-ios-install">
          <p>
            Auf dem iPhone und iPad gibt es Mitteilungen nur in der installierten App: in Safari auf{" "}
            <span className="font-semibold">Teilen</span> tippen, dann auf{" "}
            <span className="font-semibold">„Zum Home-Bildschirm“</span>. Öffne danach die App, melde dich an und schalte
            die Benachrichtigungen hier ein.
          </p>
          <HelpLink to="alsApp" label="Wie installiere ich die App?" />
        </div>
      );
    case "unsupported":
      return (
        <p className="text-sm" data-testid="push-unsupported">
          Dieser Browser kann keine Mitteilungen empfangen. Versuche es mit Chrome, Edge, Firefox oder Safari in einer
          aktuellen Version — oder installiere den Stammbaum als App.
        </p>
      );
    case "no-worker":
      return (
        <p className="text-sm" data-testid="push-no-worker">
          Mitteilungen gehen hier gerade nicht (in einem privaten Fenster etwa nicht). Lade die Seite neu und versuche
          es noch einmal.
        </p>
      );
    case "denied":
      return (
        <p className="text-sm" data-testid="push-denied">
          Du hast Mitteilungen für den Stammbaum blockiert. Erlaube sie in den Einstellungen deines Browsers bzw. Handys
          (Website-Einstellungen → Benachrichtigungen) und lade die Seite danach neu.
        </p>
      );
    case "renew":
      return (
        <p className="text-sm" data-testid="push-renew">
          Die Benachrichtigungen auf diesem Gerät müssen neu eingeschaltet werden, weil sich die Einrichtung des
          Servers geändert hat. Setze den Haken einfach noch einmal.
        </p>
      );
    case "off":
      return <p className="text-sm muted">Auf diesem Gerät sind die Benachrichtigungen aus.</p>;
    case "on":
      return <p className="text-sm muted">Auf diesem Gerät sind die Benachrichtigungen an.</p>;
  }
}
