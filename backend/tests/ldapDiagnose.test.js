const { EventEmitter } = require('events');
const { spawnSync } = require('child_process');
const path = require('path');
const ldap = require('ldapjs');
const { SearchResultEntry } = require('@ldapjs/messages');
const { diagnose, ORG_ATTRIBUTES } = require('../scripts/ldap-diagnose');

// Entirely synthetic fixtures. No network, application login or database.
const PASSWORD = 'synthetic-password-never-print';
const OPTIONS = {
  username: 'employee-fixture', password: PASSWORD, accountType: 'employee',
  ldapUrl: 'ldap://diagnostic.invalid', baseDN: 'ou=people,dc=example,dc=invalid',
};
let client;
let bindDN;
let plans;
let originalTLSSetting;

function emitEntry(result, attributes, dn = bindDN) {
  result.emit('searchEntry', new SearchResultEntry({ objectName: dn, attributes }));
}

function complete(attributes) {
  return result => { emitEntry(result, attributes); result.emit('end', { status: 0 }); };
}

beforeEach(() => {
  originalTLSSetting = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  plans = [
    complete([{ type: 'givenName', values: ['Synthetic Given'] }, { type: 'sn', values: ['Synthetic Surname'] }]),
    complete([
      { type: 'uid', values: [OPTIONS.username] },
      { type: 'eduPersonAffiliation', values: ['employee', 'staff', 'member'] },
      { type: 'memberOf', values: ['cn=synthetic-a,dc=example,dc=invalid', 'cn=synthetic-b,dc=example,dc=invalid'] },
    ]),
    complete([{ type: 'syntheticOrgCode', values: [] }, { type: 'givenName', values: [] }]),
  ];
  client = new EventEmitter();
  client.starttls = jest.fn((options, controls, callback) => callback(null));
  client.bind = jest.fn((dn, password, callback) => { bindDN = dn; callback(null); });
  client.search = jest.fn((base, options, callback) => {
    const plan = plans.shift();
    const result = new EventEmitter();
    callback(null, result);
    if (plan) queueMicrotask(() => plan(result, options));
  });
  client.unbind = jest.fn(callback => callback());
  client.destroy = jest.fn();
  jest.spyOn(ldap, 'createClient').mockReturnValue(client);
});

afterEach(() => {
  if (originalTLSSetting === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  else process.env.NODE_TLS_REJECT_UNAUTHORIZED = originalTLSSetting;
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test.each([
  ['student', 'if24b032'], ['employee', OPTIONS.username], ['student', 'not-a-student-id'],
])('accepts %s only as a label and reads only the bound uid %s', async (accountType, username) => {
  plans[1] = complete([{ type: 'uid', values: [username] }]);
  const report = await diagnose({ ...OPTIONS, accountType, username });
  expect(report).toMatchObject({ status: 'ok', accountTypeLabel: accountType, ownEntryVerified: true, loginNameReadStatus: 'ok' });
  expect(client.search).toHaveBeenCalledTimes(3);
  for (const [base, options] of client.search.mock.calls) {
    expect(base).toBe(bindDN);
    expect(options).toMatchObject({ scope: 'base', filter: '(objectClass=*)', derefAliases: 0, sizeLimit: 1, timeLimit: 5 });
  }
  expect(client.search.mock.calls[0][1].attributes).toEqual(['givenName', 'sn', 'displayName', 'cn', 'uid']);
  expect(client.search.mock.calls[1][1]).toMatchObject({ typesOnly: false, attributes: ['uid', ...ORG_ATTRIBUTES] });
  expect(client.search.mock.calls[2][1]).toMatchObject({ typesOnly: true, attributes: ['*', ...ORG_ATTRIBUTES] });
  expect(client.bind).toHaveBeenCalledWith(bindDN, PASSWORD, expect.any(Function));
  expect(client.starttls.mock.invocationCallOrder[0]).toBeLessThan(client.bind.mock.invocationCallOrder[0]);
  expect(client.bind.mock.invocationCallOrder[0]).toBeLessThan(client.search.mock.invocationCallOrder[0]);
  expect(client.unbind.mock.invocationCallOrder[0]).toBeGreaterThan(client.search.mock.invocationCallOrder[2]);
  expect(client.destroy).toHaveBeenCalledTimes(1);
});

test('keeps all multi-values, language variants and range limits without inferring roles', async () => {
  plans[1] = complete([
    { type: 'uid', values: [OPTIONS.username] },
    { type: 'MEMBEROF;range=0-1499', values: ['cn=synthetic-a', 'cn=synthetic-b'] },
    { type: 'title;lang-de', values: ['Synthetische Funktion'] },
    { type: 'title;lang-en', values: ['Synthetic function'] },
    { type: 'eduPersonEntitlement', values: ['urn:synthetic:Case', 'urn:synthetic:case'] },
    { type: 'department', values: [' '] },
  ]);
  const report = await diagnose({ ...OPTIONS, showValues: true });
  const byName = name => report.attributes.find(row => row.attribute === name);
  expect(byName('memberOf')).toMatchObject({ status: 'returned', valueCount: 2, multipleValuesInOneVariant: true, rangedResponse: true });
  expect(byName('title')).toMatchObject({ valueCount: 2, multipleValuesInOneVariant: false });
  expect(byName('title').variants).toHaveLength(2);
  expect(byName('eduPersonEntitlement').variants[0].values).toEqual(['urn:synthetic:Case', 'urn:synthetic:case']);
  expect(byName('department').status).toBe('returned_empty');
  expect(byName('ou').status).toBe('not_returned');
  expect(report).not.toHaveProperty('roles');
});

test('default output contains counts and names of additional types, never arbitrary attribute values', async () => {
  plans[2] = complete([{ type: 'syntheticOrgCode', values: [PASSWORD] }]);
  const report = await diagnose(OPTIONS);
  expect(report.attributes.find(row => row.attribute === 'eduPersonAffiliation')).toMatchObject({ valueCount: 3 });
  expect(report.attributeDiscovery).toEqual({ status: 'ok', typesOnly: true, additionalAttributeTypes: ['syntheticOrgCode'] });
  const serialized = JSON.stringify(report);
  for (const secret of [OPTIONS.username, PASSWORD, 'Synthetic Given', 'cn=synthetic-a']) expect(serialized).not.toContain(secret);
  report.attributes.forEach(row => row.variants.forEach(variant => expect(variant).not.toHaveProperty('values')));
});

test('explicit value display still omits uid, raw entries, passwords and credential echoes', async () => {
  plans[1] = complete([
    { type: 'uid', values: [OPTIONS.username] },
    { type: 'employeeNumber', values: [OPTIONS.username.toUpperCase()] },
    { type: 'title', values: [`synthetic ${PASSWORD}`] },
    { type: 'userPassword', values: ['should-never-be-in-the-report'] },
  ]);
  const report = await diagnose({ ...OPTIONS, showValues: true });
  const serialized = JSON.stringify(report);
  for (const secret of [OPTIONS.username.toUpperCase(), PASSWORD, 'should-never-be-in-the-report', bindDN]) expect(serialized).not.toContain(secret);
  expect(report.attributes.find(row => row.attribute === 'employeeNumber').variants[0].values).toEqual(['[REDACTED]']);
});

test.each([
  ['unrelated DN with matching uid', result => emitEntry(result, [{ type: 'uid', values: [OPTIONS.username] }], bindDN.replace('ou=people', 'ou=other'))],
  ['conflicting uid', result => emitEntry(result, [{ type: 'uid', values: ['another-identity'] }])],
  ['unconfirmed DN value case', result => emitEntry(result, [], bindDN.replace('ou=people', 'ou=People'))],
  ['referral', result => { emitEntry(result, []); result.emit('searchReference', { uris: ['ldap://foreign.invalid'] }); }],
  ['multiple entries', result => { emitEntry(result, []); emitEntry(result, []); }],
])('rejects %s before producing attribute evidence', async (_, emit) => {
  plans[1] = result => { emit(result); result.emit('end', { status: 0 }); };
  await expect(diagnose(OPTIONS)).rejects.toMatchObject({ code: 'unverified_entry', message: 'LDAP diagnostic failed' });
  expect(client.search).toHaveBeenCalledTimes(2);
  expect(client.destroy).toHaveBeenCalledTimes(1);
});

test('accepts standard DN value case only with uid proof, including the following types-only read', async () => {
  plans[1] = result => {
    emitEntry(result, [{ type: 'uid', values: [OPTIONS.username] }], bindDN.replace('ou=people', 'ou=People'));
    result.emit('end', { status: 0 });
  };
  plans[2] = result => {
    emitEntry(result, [{ type: 'syntheticOrgCode', values: [] }], bindDN.replace('ou=people', 'ou=People'));
    result.emit('end', { status: 0 });
  };
  expect((await diagnose(OPTIONS)).status).toBe('ok');
});

test('escapes an RDN without changing the supplied identity', async () => {
  const username = 'employee,synthetic+fixture';
  plans[1] = complete([{ type: 'uid', values: [username] }]);
  await diagnose({ ...OPTIONS, username });
  expect(ldap.parseDN(bindDN).rdnAt(0).getValue('uid')).toBe(username);
});

test.each([
  ['query_failed', result => { emitEntry(result, []); result.emit('end', { status: 50 }); }],
  ['not_found', result => result.emit('end', { status: 0 })],
  ['query_failed', result => result.emit('error', new Error(`${PASSWORD} private LDAP detail`))],
  ['invalid_response', result => { result.emit('searchEntry', { objectName: bindDN, attributes: 'invalid' }); result.emit('end', { status: 0 }); }],
])('failed organization read gives %s, not an absence report %#', async (code, plan) => {
  plans[1] = plan;
  await expect(diagnose(OPTIONS)).rejects.toMatchObject({ code, message: 'LDAP diagnostic failed' });
  expect(client.destroy).toHaveBeenCalledTimes(1);
});

test('failed discovery preserves verified organization evidence as a partial result', async () => {
  plans[2] = result => result.emit('error', new Error(PASSWORD));
  const report = await diagnose(OPTIONS);
  expect(report).toMatchObject({ status: 'partial', ownEntryVerified: true, attributeDiscovery: { status: 'query_failed' } });
  expect(report.attributes.find(row => row.attribute === 'memberOf').valueCount).toBe(2);
  expect(JSON.stringify(report)).not.toContain(PASSWORD);
});

test.each(['tls', 'bind', 'connection'])('failure at %s never reads entries and always cleans up', async stage => {
  if (stage === 'tls') client.starttls.mockImplementation((_, controls, callback) => callback(new Error(PASSWORD)));
  if (stage === 'bind') client.bind.mockImplementation((dn, password, callback) => callback(new Error(PASSWORD)));
  if (stage === 'connection') client.starttls.mockImplementation(() => queueMicrotask(() => client.emit('error', new Error(PASSWORD))));
  await expect(diagnose(OPTIONS)).rejects.toThrow('LDAP diagnostic failed');
  expect(client.search).not.toHaveBeenCalled();
  expect(client.destroy).toHaveBeenCalledTimes(1);
});

test.each([
  { password: '' }, { username: '' }, { username: 'someone@example.invalid' },
  { ldapUrl: 'https://diagnostic.invalid' }, { ldapUrl: 'ldap://name:secret@diagnostic.invalid' },
  { baseDN: '' }, { accountType: 'guessed' },
])('invalid input never opens an LDAP connection %#', async override => {
  await expect(diagnose({ ...OPTIONS, ...override })).rejects.toThrow('LDAP diagnostic failed');
  expect(ldap.createClient).not.toHaveBeenCalled();
});

test('refuses disabled TLS certificate validation', async () => {
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  await expect(diagnose(OPTIONS)).rejects.toMatchObject({ code: 'configuration_error' });
  expect(ldap.createClient).not.toHaveBeenCalled();
});

test.each(['bind', 'organization read'])('a stalled %s times out with bounded cleanup', async stage => {
  jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });
  if (stage === 'bind') client.bind.mockImplementation(() => {});
  else plans[1] = () => {};
  const pending = expect(diagnose(OPTIONS)).rejects.toMatchObject({ code: 'timeout' });
  await jest.advanceTimersByTimeAsync(0);
  await jest.advanceTimersByTimeAsync(stage === 'bind' ? 40000 : 6000);
  await pending;
  expect(client.destroy).toHaveBeenCalledTimes(1);
  expect(jest.getTimerCount()).toBe(0);
});

test('a stalled unbind is forcibly closed and no values are logged', async () => {
  jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });
  const logs = ['log', 'error', 'warn'].map(method => jest.spyOn(console, method).mockImplementation(() => {}));
  client.unbind.mockImplementation(() => {});
  const pending = diagnose(OPTIONS);
  await jest.advanceTimersByTimeAsync(0);
  await jest.advanceTimersByTimeAsync(1000);
  expect((await pending).status).toBe('ok');
  expect(client.destroy).toHaveBeenCalledTimes(1);
  logs.forEach(log => expect(log).not.toHaveBeenCalled());
  expect(jest.getTimerCount()).toBe(0);
});

test.each(['invalid-json-synthetic-secret', JSON.stringify({ ...OPTIONS, ldapUrl: 'https://diagnostic.invalid' })])('CLI never echoes invalid stdin or credentials %#', input => {
  const result = spawnSync(process.execPath, [path.join(__dirname, '../scripts/ldap-diagnose.js')], { input, encoding: 'utf8' });
  expect(result.status).toBe(1);
  expect(result.stdout).toBe('');
  expect(JSON.parse(result.stderr)).toMatchObject({ status: 'failed' });
  expect(result.stderr).not.toContain(PASSWORD);
  expect(result.stderr).not.toContain(OPTIONS.username);
  expect(result.stderr).not.toContain(input);
});
