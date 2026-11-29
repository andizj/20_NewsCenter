// Local, read-only feasibility probe. Never imported by the application.
const ldap = require("ldapjs");
const { readOwnProfile } = require("../src/services/ldapProfileService");

const ORG_ATTRIBUTES = [
  "memberOf", "title", "department", "ou", "employeeType", "employeeNumber",
  "eduPersonAffiliation", "eduPersonScopedAffiliation", "eduPersonEntitlement",
  "departmentNumber", "o", "businessCategory", "division", "company", "isMemberOf",
  "eduPersonPrimaryAffiliation", "eduPersonOrgDN", "eduPersonOrgUnitDN",
  "eduPersonPrimaryOrgUnitDN", "primaryGroupID", "objectClass",
];
const LOGIN_ATTRIBUTES = ["givenName", "sn", "displayName", "cn", "uid"];
// Same conservative DN matching rules as ldapProfileService; no schema guessing.
const CASE_IGNORE_TYPES = new Set(["uid", "cn", "sn", "givenname", "ou", "o", "dc", "c", "l", "st"]);
const ERROR_CODES = new Set([
  "configuration_error", "input_error", "tls_failed", "bind_failed", "connection_error",
  "timeout", "query_failed", "invalid_response", "unverified_entry", "not_found", "cancelled",
]);

function failure(code) {
  return Object.assign(new Error("LDAP diagnostic failed"), { code });
}

function safeCode(error) {
  return ERROR_CODES.has(error?.code) ? error.code : "invalid_response";
}

function normalizedDN(dn, ignoreValueCase) {
  return JSON.stringify(Array.from({ length: dn.length }, (_, index) => {
    const rdn = dn.rdnAt(index);
    return [...rdn.keys()].map(key => {
      const type = key.toLowerCase();
      const value = rdn.getValue(key);
      if (typeof value !== "string") throw failure("unverified_entry");
      return [type, ignoreValueCase && CASE_IGNORE_TYPES.has(type) ? value.toLowerCase() : value];
    }).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b), "en"));
  }));
}

function ownEntry(message, bindDN, username, uidConfirmed) {
  const entry = message?.pojo ?? message;
  const objectName = entry?.objectName;
  const dn = typeof objectName === "string" ? objectName
    : Object.prototype.toString.call(objectName) === "[object LdapDn]" ? objectName.toString() : null;
  if (!dn || !Array.isArray(entry.attributes)) throw failure("invalid_response");
  for (const attribute of entry.attributes) {
    if (typeof attribute?.type !== "string" || !Array.isArray(attribute.values) ||
        attribute.values.some(value => typeof value !== "string")) throw failure("invalid_response");
  }
  const uids = entry.attributes.filter(attribute => attribute.type.split(";")[0].toLowerCase() === "uid")
    .flatMap(attribute => attribute.values).map(value => value.trim()).filter(Boolean);
  const uidMatches = uids.some(uid => uid.toLowerCase() === username.toLowerCase());
  if (uids.length && !uidMatches) throw failure("unverified_entry");
  const base = ldap.parseDN(bindDN);
  const actual = ldap.parseDN(dn);
  if (!base.length || !actual.length) throw failure("unverified_entry");
  const exact = normalizedDN(base, false) === normalizedDN(actual, false);
  // A types-only read can reuse uid proof from the preceding verified read on
  // this connection, but can never authorize a different DN.
  const caseIgnore = (uidMatches || uidConfirmed) && normalizedDN(base, true) === normalizedDN(actual, true);
  if (!exact && !caseIgnore) throw failure("unverified_entry");
  return { attributes: entry.attributes, uidMatches };
}

function readOwnEntry(client, bindDN, username, { attributes, typesOnly = false, uidConfirmed = false, signal }) {
  return new Promise((resolve, reject) => {
    let done = false;
    let count = 0;
    let referral = false;
    let entry;
    let entryError;
    let timer;
    const finish = (error, value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      if (error) reject(error);
      else resolve(value);
    };
    const abort = () => finish(failure("cancelled"));
    if (signal.aborted) return abort();
    signal.addEventListener("abort", abort, { once: true });
    timer = setTimeout(() => finish(failure("timeout")), 6000);
    try {
      client.search(bindDN, {
        scope: "base", filter: "(objectClass=*)", attributes: attributes.slice(),
        typesOnly, derefAliases: 0, sizeLimit: 1, timeLimit: 5,
      }, (error, result) => {
        if (done) return;
        if (error) return finish(failure("query_failed"));
        if (!result || typeof result.on !== "function") return finish(failure("invalid_response"));
        result.on("searchReference", () => { referral = true; });
        result.on("searchEntry", message => {
          if (done || ++count !== 1) return;
          try { entry = ownEntry(message, bindDN, username, uidConfirmed); }
          catch (error) { entryError = failure(safeCode(error)); }
        });
        result.on("error", () => finish(failure("query_failed")));
        result.on("end", response => {
          if (done) return;
          if (response?.status !== 0) return finish(failure("query_failed"));
          if (referral || count > 1) return finish(failure("unverified_entry"));
          if (!count) return finish(failure("not_found"));
          finish(entryError, entry);
        });
      });
    } catch { finish(failure("query_failed")); }
  });
}

function redactValue(value, username, password) {
  const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // No uid/DN is printed. Also mask credentials if an organizational value
  // happens to contain them (e.g. employeeNumber equals the login identifier).
  return value.replace(new RegExp(escape(password), "g"), "[REDACTED]")
    .replace(new RegExp(escape(username), "gi"), "[REDACTED]");
}

function attributeReport(attributes, { showValues, username, password }) {
  return ORG_ATTRIBUTES.map(name => {
    const matches = attributes.filter(attribute => attribute.type.split(";")[0].toLowerCase() === name.toLowerCase());
    const variants = matches.map(attribute => {
      const values = [...new Set(attribute.values.filter(value => value.trim()))];
      return {
        attribute: attribute.type, valueCount: values.length,
        ...(showValues ? { values: values.map(value => redactValue(value, username, password)) } : {}),
      };
    });
    const valueCount = new Set(matches.flatMap(attribute => attribute.values).filter(value => value.trim())).size;
    return {
      attribute: name,
      status: !matches.length ? "not_returned" : valueCount ? "returned" : "returned_empty",
      valueCount,
      multipleValuesInOneVariant: variants.some(variant => variant.valueCount > 1),
      rangedResponse: matches.some(attribute => /;range=/i.test(attribute.type)),
      variants,
    };
  });
}

function closeClient(client) {
  if (!client) return Promise.resolve();
  return new Promise(resolve => {
    let closed = false;
    const finish = () => {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      try { client.destroy(); } catch { /* Never expose raw LDAP errors. */ }
      resolve();
    };
    const timer = setTimeout(finish, 1000);
    try { client.unbind(finish); } catch { finish(); }
  });
}

function diagnose({ username, password, accountType, ldapUrl, baseDN, showValues = false }) {
  return new Promise((resolve, reject) => {
    if (typeof username !== "string" || !username.trim() || username !== username.trim() || username.includes("@") ||
        typeof password !== "string" || !password || !["student", "employee"].includes(accountType) ||
        typeof showValues !== "boolean") return reject(failure("input_error"));
    let bindDN;
    try {
      const url = new URL(ldapUrl);
      // Match the existing ldap:// + StartTLS transport. Never downgrade TLS
      // validation or follow a referral to another server.
      if (url.protocol !== "ldap:" || !url.hostname || url.username || url.password ||
          (url.pathname && url.pathname !== "/") || url.search || url.hash) throw failure("configuration_error");
      if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0") throw failure("configuration_error");
      if (typeof baseDN !== "string") throw failure("configuration_error");
      const base = ldap.parseDN(baseDN);
      if (!base.length) throw failure("configuration_error");
      bindDN = new ldap.DN({ rdns: [new ldap.RDN({ uid: username }),
        ...Array.from({ length: base.length }, (_, index) => base.rdnAt(index))] }).toString();
    } catch { return reject(failure("configuration_error")); }

    let client;
    let settled = false;
    let timer;
    const reads = new AbortController();
    const finish = (error, report) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reads.abort();
      closeClient(client).then(() => error ? reject(failure(safeCode(error))) : resolve(report));
    };
    try {
      client = ldap.createClient({ url: ldapUrl, connectTimeout: 8000, timeout: 10000, reconnect: false });
      client.on("error", () => finish(failure("connection_error")));
      timer = setTimeout(() => finish(failure("timeout")), 40000);
      client.starttls({}, null, tlsError => {
        if (settled) return;
        if (tlsError) return finish(failure("tls_failed"));
        try {
          client.bind(bindDN, password, async bindError => {
            if (settled) return;
            if (bindError) return finish(failure("bind_failed"));
            try {
              const profile = await readOwnProfile(client, bindDN, username, { signal: reads.signal });
              if (settled) return;
              const entry = await readOwnEntry(client, bindDN, username, {
                attributes: ["uid", ...ORG_ATTRIBUTES], signal: reads.signal,
              });
              if (settled) return;
              let discovery;
              try {
                // Discover FH-specific attribute NAMES, never arbitrary values.
                // '*' does not enumerate all operational attributes.
                const types = await readOwnEntry(client, bindDN, username, {
                  attributes: ["*", ...ORG_ATTRIBUTES], typesOnly: true,
                  uidConfirmed: entry.uidMatches, signal: reads.signal,
                });
                const known = new Set([...ORG_ATTRIBUTES, ...LOGIN_ATTRIBUTES].map(name => name.toLowerCase()));
                discovery = {
                  status: "ok", typesOnly: true,
                  additionalAttributeTypes: [...new Set(types.attributes.map(attribute => attribute.type))]
                    .filter(type => !known.has(type.split(";")[0].toLowerCase())).sort(),
                };
              } catch (error) { discovery = { status: safeCode(error), typesOnly: true }; }
              if (settled) return;
              finish(null, {
                status: discovery.status === "ok" ? "ok" : "partial",
                checkedAt: new Date().toISOString(),
                accountTypeLabel: accountType, // Caller-supplied label, NOT an LDAP role.
                ownEntryVerified: true, ldapResultCode: 0,
                loginNameReadStatus: profile.profileReadStatus,
                valuesShown: showValues,
                attributes: attributeReport(entry.attributes, { showValues, username, password }),
                attributeDiscovery: discovery,
              });
            } catch (error) { finish(error); }
          });
        } catch { finish(failure("bind_failed")); }
      });
    } catch { finish(failure("connection_error")); }
  });
}

async function main() {
  try {
    // Credentials arrive only via the launcher's private stdin pipe.
    let input = "";
    process.stdin.setEncoding("utf8");
    for await (const chunk of process.stdin) {
      input += chunk;
      if (input.length > 65536) throw failure("input_error");
    }
    let options;
    try { options = JSON.parse(input); } catch { throw failure("input_error"); }
    input = "";
    if (!options || typeof options !== "object" || Array.isArray(options)) throw failure("input_error");
    const report = await diagnose(options);
    options = null;
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    if (report.status !== "ok") process.exitCode = 2;
  } catch (error) {
    process.stderr.write(`${JSON.stringify({ status: "failed", reason: safeCode(error) })}\n`);
    process.exitCode = 1;
  }
}

if (require.main === module) main();

module.exports = { diagnose, ORG_ATTRIBUTES };
