const userRepository = require("../repositories/userRepository");
const tagRepository = require("../repositories/tagRepository");
const authService = require("./authService");
const { normalizeEmail } = require("../utils/validators");
const { parseStudentId, getFacultyName } = require("../utils/studentIdParser");
const { calculateSemester } = require("../utils/semester");
const { parseStudyGroup } = require("../utils/ldapGroups");

// Lokal registrierte Konten sind weder Studierende noch Mitarbeitende.
const LOCAL_ACCOUNT_ROLE = "EXTERNAL";
// FH-Angehörige melden sich per LDAP an – lokale Registrierung mit FH-Adresse
// ist gesperrt (sonst könnte man fremde FH-Konten vorab belegen).
const FH_EMAIL_REGEX = /@([a-z0-9-]+\.)*technikum-wien\.at$/i;
// Placeholder hash that signals the user is LDAP-only (no local login allowed).
const LDAP_DUMMY_HASH = "$2b$10$INVALID_LOCAL_LOGIN_FOR_LDAP_USER_0000000";
// Regex that matches Technikum Wien student IDs (e.g. "if22b001").
const STUDENT_ID_REGEX = /^[a-zA-Z]{2}\d{2}[a-zA-Z]\d{3}$/;

/**
 * Creates a new local user account.
 * The role is always EXTERNAL and set server-side – a client-supplied role is ignored.
 * Throws { status, message } for expected validation / conflict errors.
 */
async function createUser({ displayName, email, password }) {
  if (!displayName?.trim() || !email || !password)
    throw { status: 400, message: "displayName, email and password are required" };

  if (FH_EMAIL_REGEX.test(String(email).trim()))
    throw { status: 400, message: "FH-Angehörige melden sich direkt mit ihrer FH-Kennung an – eine Registrierung ist nicht nötig." };

  if (password.length < 8)
    throw { status: 400, message: "Password must be at least 8 characters long" };

  const passwordHash = await authService.hashPassword(password);

  try {
    return await userRepository.create({
      displayName: displayName.trim(),
      email: normalizeEmail(email),
      passwordHash,
      role: LOCAL_ACCOUNT_ROLE,
    });
  } catch (err) {
    if (err.code === "23505") throw { status: 409, message: "Email already exists" };
    throw err;
  }
}

/**
 * Returns all users (public fields only).
 */
async function getAllUsers() {
  return userRepository.findAll();
}

/**
 * Returns a single user by UUID.
 * Throws 404 if not found.
 */
async function getUserById(id) {
  const user = await userRepository.findById(id);
  if (!user) throw { status: 404, message: "User not found" };
  return user;
}

/**
 * Profile of the authenticated user (id comes from the validated JWT only).
 * Returns the account data plus the stored LDAP profile fields and the
 * dynamically computed current semester (never stored).
 * Profile fields are null when no Kennung-derived data exists (local accounts,
 * employees, unknown formats). Never includes password hashes.
 * @param {string} userId - from req.user.id (JWT payload)
 * @returns {Promise<object>}
 * Throws 404 if the user does not exist.
 */
async function getMyProfile(userId) {
  const user = await userRepository.findById(userId);
  if (!user) throw { status: 404, message: "User not found" };

  const profile = await userRepository.findProfileById(userId);
  // Auch bestehende Profile ohne erneuten Login anhand der bestätigten Codes
  // erkennen. Die technische Rolle bleibt unverändert; Mitarbeiter sind ausgeschlossen.
  const parsed = parseStudentId(profile?.studentId);
  const isCourse = user.role === "STUDENT" && parsed.degree === "Lehrgang";

  return {
    id: user.id,
    displayName: user.displayName,
    email: user.email,
    role: user.role,
    studyProgram: profile?.studyProgram ?? null,
    degree: isCourse ? "Lehrgang" : profile?.degree === "Lehrgang" ? "unbekannt" : profile?.degree ?? null,
    studyStartYear: profile?.studyStartYear ?? null,
    currentSemester: calculateSemester(profile?.studyStartYear ?? null),
    faculty: profile?.faculty ?? null,
    facultyName: getFacultyName(profile?.faculty),
    // Weitere LDAP-Attribute, nur zur Anzeige (keine Logik darauf).
    ldapAttributes: profile?.ldapAttributes ?? null,
    // Verband/Gruppe aus den LDAP-Gruppen (z.B. BIF5D3 → D / 3); null wenn unbekannt.
    ...studyGroupFields(profile?.ldapAttributes),
  };
}

/** Verband/Gruppe aus memberOf + employeeType ableiten (siehe utils/ldapGroups). */
function studyGroupFields(ldapAttributes) {
  const parsed = parseStudyGroup(ldapAttributes?.memberOf, ldapAttributes?.employeeType?.[0]);
  return { verband: parsed?.verband ?? null, group: parsed?.group ?? null };
}

/**
 * Derives the LDAP profile fields from a username via the Kennungsparser.
 * Unbekannte Kürzel/Buchstaben bleiben als "unbekannt" stehen (Parser-Fallback).
 * Returns null if the username is not a valid student ID (e.g. employee
 * accounts) – then no profile data is stored at all.
 * @param {string} ldapUsername
 * @returns {{ studentId: string, studyProgram: string, degree: string, studyStartYear: number }|null}
 */
function deriveProfile(ldapUsername, role) {
  const parsed = parseStudentId(ldapUsername);
  if (!parsed.valid) return null;
  if (parsed.degree === "Lehrgang" && role !== "STUDENT") return null;

  return {
    studentId: parsed.studentId,
    studyProgram: parsed.studyProgram,
    degree: parsed.degree,
    studyStartYear: parsed.studyStartYear,
    // Unbekannte Kürzel haben keine Fakultät → NULL statt "unbekannt" speichern.
    faculty: parsed.faculty === "unbekannt" ? null : parsed.faculty,
  };
}

/**
 * Hybrid login: tries local DB first, then LDAP as fallback.
 * LDAP users are provisioned Just-in-Time on first successful login.
 * Returns { message, token, user } on success.
 * Throws { status, message } on failure.
 */
async function login({ email: emailInput, password }) {
  if (!process.env.JWT_SECRET)
    throw { status: 500, message: "JWT_SECRET is not set" };

  const normalizedEmail = normalizeEmail(emailInput);
  if (!normalizedEmail || !password)
    throw { status: 400, message: "email and password are required" };

  // Ensure we always look up by a full email address in the DB.
  const userEmail = normalizedEmail.includes("@")
    ? normalizedEmail
    : `${normalizedEmail}@technikum-wien.at`;

  let isAuthenticated = false;
  let authUser = null;
  let ldapIdentity = null;

  // --- Step 1: Local DB check (bcrypt) ---
  const dbUser = await userRepository.findByEmail(userEmail);
  const isLocalUser = dbUser && !dbUser.password_hash.includes("INVALID_LOCAL_LOGIN");

  if (isLocalUser) {
    const valid = await authService.comparePassword(password, dbUser.password_hash);
    if (valid) {
      isAuthenticated = true;
      authUser = dbUser;
      console.log("[Auth] Local login succeeded");
    }
  }

  // --- Step 2: LDAP fallback ---
  if (!isAuthenticated) {
    const ldapUsername = normalizedEmail.includes("@")
      ? normalizedEmail.split("@")[0]
      : normalizedEmail;

    try {
      ldapIdentity = await authService.authenticateLDAP(ldapUsername, password);
      isAuthenticated = true;
      console.log("[Auth] LDAP login succeeded");
    } catch {
      // LDAP errors may contain a DN or other personal data: never log them.
      console.error("[Auth] LDAP authentication failed");
    }

    if (isAuthenticated) {
      const displayName = ldapIdentity?.profileReadStatus === "ok" && typeof ldapIdentity.displayName === "string"
        ? ldapIdentity.displayName.trim() : "";
      // Profil aus der Kennung ableiten (Studiengang, Abschluss, Studienbeginn).
      const role = dbUser?.role ?? (STUDENT_ID_REGEX.test(ldapUsername) ? "STUDENT" : "EMPLOYEE");
      const profile = deriveProfile(ldapUsername, role);

      // JIT provisioning: create DB record on first LDAP login.
      if (!dbUser) {
        authUser = await userRepository.create({
          // Empty is deliberately "not available", never a guessed name/kennung.
          displayName,
          email: userEmail,
          passwordHash: LDAP_DUMMY_HASH,
          role,
          ...(profile || {}),
        });
        authUser = { ...authUser, faculty: authUser.faculty ?? profile?.faculty ?? null };
      } else {
        authUser = dbUser;
        // Profildaten bei jedem LDAP-Login nachführen – ausschließlich für
        // LDAP-Konten, lokale Benutzerkonten bleiben unverändert.
        if (!isLocalUser) {
          if (profile) {
            await userRepository.updateProfile(dbUser.id, profile);
            authUser = { ...authUser, faculty: profile.faculty };
          }
          if (displayName) {
            const updated = await userRepository.updateLdapDisplayName(dbUser.id, displayName);
            if (!updated) throw { status: 404, message: "User not found" };
            // Use the fresh DB row; the pre-login display_name must not shadow it.
            authUser = { ...updated, faculty: authUser.faculty ?? null };
          }
        }
      }
    }
  }

  // Zusätzliche LDAP-Attribute nur für LDAP-Konten speichern (nur Anzeige).
  // Ein Fehler hier darf den Login nicht verhindern.
  if (isAuthenticated && authUser && !isLocalUser && ldapIdentity?.ldapAttributes) {
    try {
      await userRepository.updateLdapAttributes(authUser.id, ldapIdentity.ldapAttributes);
    } catch {
      console.error("[Auth] Storing LDAP attributes failed");
    }
  }

  // --- Step 3: Final verdict ---
  if (!isAuthenticated)
    throw { status: 401, message: "Ungültige Anmeldedaten (Lokal & LDAP fehlgeschlagen)" };

  const token = authService.generateToken({
    id: authUser.id,
    email: authUser.email,
    role: authUser.role,
    faculty: authUser.faculty ?? null,
  });

  return {
    message: "Login erfolgreich",
    token,
    user: {
      id: authUser.id,
      email: authUser.email,
      displayName: authUser.display_name ?? authUser.displayName ?? "",
      role: authUser.role,
      faculty: authUser.faculty ?? null,
    },
  };
}

/**
 * Returns all tags a user has subscribed to.
 * Throws 404 if the user does not exist.
 */
async function getSubscriptions(userId) {
  const user = await userRepository.findById(userId);
  if (!user) throw { status: 404, message: "User not found" };
  return userRepository.findSubscriptions(userId);
}

/**
 * Subscribes a user to a tag.
 * Throws 404 if user or tag not found.
 * Returns the new subscription or an info object if it already existed.
 */
async function addSubscription(userId, tagId) {
  const user = await userRepository.findById(userId);
  if (!user) throw { status: 404, message: "User not found" };

  const tag = await tagRepository.findById(tagId);
  if (!tag) throw { status: 404, message: "Tag not found" };

  const result = await userRepository.addSubscription(userId, tagId);
  if (!result) return { userId, tagId, info: "User is already subscribed to this tag" };
  return result;
}

/**
 * Removes a user's subscription to a tag.
 * Returns a success or "already gone" message.
 */
async function removeSubscription(userId, tagId) {
  const rowCount = await userRepository.removeSubscription(userId, tagId);
  if (rowCount === 0) return { message: "Subscription not found or already deleted" };
  return { success: true, message: "Unsubscribed successfully" };
}

module.exports = {
  createUser,
  getAllUsers,
  getUserById,
  getMyProfile,
  login,
  getSubscriptions,
  addSubscription,
  removeSubscription,
};
