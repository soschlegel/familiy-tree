import { requireScope } from "@/lib/session";
import { pushStatus } from "@/lib/notifications/status";
import { PushSettings } from "@/components/PushSettings";
import { HelpLink } from "@/components/HelpLink";

export const dynamic = "force-dynamic";
export const metadata = { title: "Benachrichtigungen" };

/**
 * Eigene Benachrichtigungen jedes angemeldeten Benutzers: Geburtstags-
 * Erinnerungen per Push auf diesem Gerät, Liste der eigenen Geräte,
 * Testmitteilung. docs/komponenten/benachrichtigungen.md.
 */
export default async function NotificationsPage() {
  const { scope } = await requireScope();
  const status = await pushStatus(scope.userId);

  return (
    <div className="space-y-5">
      <div>
        <p className="eyebrow">Dein Konto</p>
        <h1 className="page-title">Benachrichtigungen</h1>
        <p className="mt-1 max-w-3xl text-sm muted">
          Lass dich auf deinem Handy oder Rechner an Geburtstage erinnern: eine Woche vorher und am Tag selbst — für
          die Personen, die du als Favoriten markiert hast und die noch leben.
        </p>
        <p className="mt-1">
          <HelpLink to="benachrichtigungen" label="Wie funktionieren die Benachrichtigungen?" />
        </p>
      </div>
      <PushSettings initial={status} />
    </div>
  );
}
