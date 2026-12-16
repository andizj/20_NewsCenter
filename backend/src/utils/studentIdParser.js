/**
 * Kennungsparser für Studierendenkennungen der FH Technikum Wien.
 *
 * Format: <Studiengangskürzel><2-stelliges Jahr><Abschlussbuchstabe><3-stellige Nummer>
 * Beispiel: if24b032 → "if" | "24" | "b" | "032"
 *
 */

const {
  studyPrograms: STUDY_PROGRAMS,
  degrees: DEGREES,
  faculties: FACULTIES,
  coursePrograms: COURSE_PROGRAMS,
} = require("../config/studyPrograms.json");

/** Studiengangskürzel (z.B. "BIF") → Fakultätsschlüssel (z.B. "compsci"). */
const PROGRAM_TO_FACULTY = Object.fromEntries(
  Object.entries(FACULTIES).flatMap(([key, { programs }]) => programs.map((p) => [p, key]))
);

const STUDENT_ID_REGEX = /^[a-zA-Z]{2}\d{2}[a-zA-Z]\d{3}$/;

const UNKNOWN = "unbekannt";

/** Eigene Einträge nachschlagen (kein Treffer über Object.prototype, z.B. "constructor"). */
function lookup(table, key) {
  return Object.prototype.hasOwnProperty.call(table, key) ? table[key] : UNKNOWN;
}


function parseStudentId(rawId) {
  const trimmed = typeof rawId === "string" ? rawId.trim().toLowerCase() : null;
  const studentId = trimmed || null;

  if (!studentId || !STUDENT_ID_REGEX.test(studentId)) {
    return { valid: false, studentId };
  }

  const studyProgramCode = studentId.slice(0, 2);
  const yearPart = studentId.slice(2, 4);
  const degreeCode = studentId.slice(4, 5);
  const number = studentId.slice(5, 8);
  const programKey = `${degreeCode}${studyProgramCode}`.toUpperCase();
  const studyProgram = lookup(STUDY_PROGRAMS, programKey);
  const degree = lookup(DEGREES, degreeCode.toUpperCase());
  // Nur explizit bestätigte Codes, niemals ein Fallback für unbekannte Abschlüsse.
  const isCourse = degree === UNKNOWN && studyProgram !== UNKNOWN && COURSE_PROGRAMS.includes(programKey);

  return {
    valid: true,
    studentId,
    studyProgramCode,
    studyProgram,
    studyStartYear: 2000 + Number(yearPart),
    degreeCode,
    degree: isCourse ? "Lehrgang" : degree,
    number,
    faculty: lookup(PROGRAM_TO_FACULTY, programKey),
  };
}

/** Anzeigename einer konfigurierten Fakultät, sonst null. */
function getFacultyName(facultyKey) {
  if (!facultyKey || !Object.prototype.hasOwnProperty.call(FACULTIES, facultyKey)) return null;
  return FACULTIES[facultyKey].name;
}

/** true, wenn der Schlüssel eine konfigurierte Fakultät ist. */
function isKnownFaculty(facultyKey) {
  return typeof facultyKey === "string" && Object.prototype.hasOwnProperty.call(FACULTIES, facultyKey);
}

/** Alle Fakultäten für Auswahllisten: [{ key, name }]. */
function listFaculties() {
  return Object.entries(FACULTIES).map(([key, { name }]) => ({ key, name }));
}

module.exports = { parseStudentId, getFacultyName, isKnownFaculty, listFaculties };
