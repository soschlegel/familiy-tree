"use client";

/**
 * Auswahlfeld, das sein Formular beim Ändern sofort abschickt. Ohne
 * JavaScript bleibt der Absenden-Knopf des Formulars der Weg.
 */
export function AutoSubmitSelect(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      {...props}
      onChange={(e) => {
        props.onChange?.(e);
        e.currentTarget.form?.requestSubmit();
      }}
    />
  );
}

/**
 * Kontrollkästchen, das sein Formular beim Umschalten sofort abschickt
 * (z.B. „Nur Favoriten“ in der Personenliste). Ohne JavaScript bleibt der
 * Absenden-Knopf des Formulars der Weg.
 */
export function AutoSubmitCheckbox(props: Omit<React.InputHTMLAttributes<HTMLInputElement>, "type">) {
  return (
    <input
      {...props}
      type="checkbox"
      onChange={(e) => {
        props.onChange?.(e);
        e.currentTarget.form?.requestSubmit();
      }}
    />
  );
}
