import { GENDER_INITIALS_BG, GENDER_RING, type Gender } from "./gender-style";

const SIZE = {
  md: "h-12 w-12 text-sm",
  /** Kopf der Personenseite; in der Seitenleiste (ab lg) etwas kleiner, damit die Familie Platz hat. */
  lg: "h-24 w-24 text-3xl sm:h-28 sm:w-28 lg:h-24 lg:w-24",
} as const;

/**
 * Rundes Porträt mit dezentem Geschlechtsring; ohne Bild die Initialen.
 * Verstorbene erscheinen leicht entsättigt — ein stiller Hinweis, kein
 * Trauerflor.
 */
export function Avatar({
  person,
  size = "md",
}: {
  person: {
    givenName: string;
    familyName: string | null;
    gender: Gender;
    primaryMediaId: string | null;
    deathDate?: string | null;
    /** Als verstorben erfasst (lib/life-status.ts) — auch ohne Sterbedatum. */
    deceased?: boolean;
  };
  size?: keyof typeof SIZE;
}) {
  const base = `${SIZE[size]} shrink-0 rounded-full ring-2 ring-offset-2 ring-offset-surface ${GENDER_RING[person.gender]}`;
  if (person.primaryMediaId) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={`/api/media/${person.primaryMediaId}?variant=thumb`}
        alt=""
        loading="lazy"
        decoding="async"
        className={`${base} object-cover ${person.deathDate || person.deceased ? "grayscale-[40%] sepia-[15%]" : ""}`}
      />
    );
  }
  const initials = (
    person.givenName.slice(0, 1) + (person.familyName?.slice(0, 1) ?? "")
  ).toUpperCase();
  return (
    <span
      aria-hidden
      className={`${base} ${GENDER_INITIALS_BG[person.gender]} inline-flex items-center justify-center font-serif font-semibold`}
    >
      {initials}
    </span>
  );
}
