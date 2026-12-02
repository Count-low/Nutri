/** Horodatage UTC ISO (ex. 2026-12-01T09:30:00.000Z) pour created_at / updated_at. */
export function nowIso(): string {
  return new Date().toISOString();
}

/** Jour civil LOCAL de l'utilisateur, au format AAAA-MM-JJ (jamais l'UTC). */
export function todayLocal(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
