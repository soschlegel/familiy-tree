import { describe, expect, it } from "vitest";

import { differingBirthName, nameWithAdditions, personName, personNameWithBirth, RESTRICTED_NAME } from "@/lib/person-name";
import { maskPerson } from "@/lib/scope";

describe("Anzeigenamen (lib/person-name.ts)", () => {
  it("üblicher Name: fehlende Teile entfallen", () => {
    expect(personName({ givenName: "Anna", familyName: "Beispiel" })).toBe("Anna Beispiel");
    expect(personName({ givenName: "Anna", familyName: null })).toBe("Anna");
    expect(personName({ givenName: "", familyName: "Beispiel" })).toBe("Beispiel");
    expect(personName({ givenName: null, familyName: null })).toBe("");
  });

  it("mit Geburtsnamen: immer, wenn erfasst — auch gleich dem Nachnamen", () => {
    expect(personNameWithBirth({ givenName: "Anna", familyName: "Beispiel", birthName: "Muster" })).toBe("Anna Beispiel geb. Muster");
    expect(personNameWithBirth({ givenName: "Anna", familyName: "Beispiel", birthName: "Beispiel" })).toBe("Anna Beispiel geb. Beispiel");
    expect(personNameWithBirth({ givenName: "Anna", familyName: "Beispiel", birthName: null })).toBe("Anna Beispiel");
  });

  it("Geburtsname nur, wenn er vom Nachnamen abweicht", () => {
    expect(differingBirthName({ familyName: "Beispiel", birthName: "Muster" })).toBe("Muster");
    expect(differingBirthName({ familyName: null, birthName: "Muster" })).toBe("Muster");
    expect(differingBirthName({ familyName: "Beispiel", birthName: "Beispiel" })).toBeNull();
    expect(differingBirthName({ familyName: "Beispiel", birthName: null })).toBeNull();
  });

  it("mit allen Zusätzen", () => {
    expect(nameWithAdditions({ prefix: "Dr.", givenName: "Anna", nickname: "Anni", familyName: "Beispiel", suffix: "jun." })).toBe(
      "Dr. Anna „Anni“ Beispiel jun.",
    );
    expect(nameWithAdditions({ nickname: "Anni" })).toBe("„Anni“");
  });

  it("verborgene Person: der Platzhalter ist ihr Anzeigename", () => {
    expect(personName(maskPerson("x"))).toBe(RESTRICTED_NAME);
  });
});
