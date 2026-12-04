import { requirePage } from "@/lib/session";
import { HelpLink } from "@/components/HelpLink";
import { InstallApp } from "@/components/pwa/InstallApp";

export const dynamic = "force-dynamic";
export const metadata = { title: "Als App installieren" };

/**
 * Installation als App jederzeit von Hand anstoßen — für jeden Angemeldeten,
 * unabhängig vom Hinweis auf der Startseite. docs/komponenten/pwa.md.
 */
export default async function InstallAppPage() {
  await requirePage();

  return (
    <div className="space-y-5">
      <div>
        <p className="eyebrow">Dein Konto</p>
        <h1 className="page-title">Als App installieren</h1>
        <p className="mt-1 max-w-3xl text-sm muted">
          Hol dir den Stammbaum wie eine App auf dein Handy, dein Tablet oder deinen Rechner — mit eigenem Symbol und
          eigenem Fenster ohne Adressleiste. Es bleibt dieselbe Seite mit denselben Daten.
        </p>
        <p className="mt-1">
          <HelpLink to="alsAppMenue" />
        </p>
      </div>
      <section className="card max-w-3xl space-y-3 p-4" aria-labelledby="install-app-title">
        <h2 id="install-app-title" className="section-title">
          Auf diesem Gerät
        </h2>
        <InstallApp />
      </section>
    </div>
  );
}
