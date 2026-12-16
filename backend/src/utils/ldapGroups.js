/**
 * Wertet die LDAP-Gruppen (memberOf) von Studierenden aus.
 *
 * Gruppenschema (bestätigt per LDAP-Diagnose mit einem BIF-Konto):
 *   BIF5    → Studiengang BIF, 5. Semester
 *   BIF5D   → Verband D
 *   BIF5D3  → Gruppe 3 im Verband D
 * Gruppen früherer Semester bleiben im LDAP erhalten (z.B. BIF4D3), daher
 * zählt nur das HÖCHSTE Semester.
 */

/** <Studiengang><Semester><Verband><Gruppe?>, z.B. BIF5D3 */
const VERBAND_GROUP_REGEX = /^([A-Z]{3})(\d{1,2})([A-Z])(\d{1,2})?$/;


function parseStudyGroup(memberOf, programCode) {
  if (!Array.isArray(memberOf) || typeof programCode !== "string" || !programCode) return null;
  const program = programCode.trim().toUpperCase();

  const matches = memberOf
    .map((name) => VERBAND_GROUP_REGEX.exec(String(name).trim().toUpperCase()))
    .filter((m) => m && m[1] === program)
    .map((m) => ({ semester: Number(m[2]), verband: m[3], group: m[4] ?? null }));
  if (!matches.length) return null;

  const semester = Math.max(...matches.map((m) => m.semester));
  const current = matches.filter((m) => m.semester === semester);
  const verband = current[0].verband;
  // Mehrere Verbände im selben Semester wären widersprüchlich → nichts raten.
  if (current.some((m) => m.verband !== verband)) return null;

  const groups = [...new Set(current.map((m) => m.group).filter(Boolean))];
  return { semester, verband, group: groups.length === 1 ? groups[0] : null };
}

module.exports = { parseStudyGroup };
