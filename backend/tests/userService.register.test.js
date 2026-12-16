jest.mock('../src/repositories/userRepository');
jest.mock('../src/services/authService');

const fs = require('fs');
const path = require('path');
const userRepository = require('../src/repositories/userRepository');
const authService = require('../src/services/authService');
const { createUser } = require('../src/services/userService');

const VALID = { displayName: 'Erika Extern', email: 'erika@example.com', password: 'geheim123' };

beforeEach(() => {
  jest.clearAllMocks();
  authService.hashPassword.mockResolvedValue('hashed');
  userRepository.create.mockImplementation(async (u) => ({ id: 'u1', ...u }));
});

describe('createUser – Rolle EXTERNAL', () => {
  test('lokal registrierte Konten bekommen immer die Rolle EXTERNAL', async () => {
    await createUser(VALID);
    expect(userRepository.create).toHaveBeenCalledWith(expect.objectContaining({ role: 'EXTERNAL' }));
  });

  test.each(['EMPLOYEE', 'STUDENT', 'ADMIN'])('vom Client gesendete Rolle %s wird ignoriert', async (role) => {
    await createUser({ ...VALID, role });
    expect(userRepository.create.mock.calls[0][0].role).toBe('EXTERNAL');
  });
});

describe('createUser – FH-Adressen gesperrt', () => {
  test.each([
    'if24b032@technikum-wien.at',
    'IF24B032@Technikum-Wien.AT',
    'mustermann@stud.technikum-wien.at',
    '  muster@technikum-wien.at  ',
  ])('%s → 400, nichts wird angelegt', async (email) => {
    await expect(createUser({ ...VALID, email })).rejects.toMatchObject({ status: 400 });
    expect(userRepository.create).not.toHaveBeenCalled();
  });

  test.each(['jemand@technikum-wien.at.example.com', 'technikum-wien.at@example.com'])(
    'ähnliche, aber fremde Domain %s ist erlaubt',
    async (email) => {
      await expect(createUser({ ...VALID, email })).resolves.toBeDefined();
    }
  );
});

describe('createUser – bestehende Validierung', () => {
  test('Pflichtfelder fehlen → 400', async () => {
    await expect(createUser({ ...VALID, displayName: ' ' })).rejects.toMatchObject({ status: 400 });
  });

  test('Passwort zu kurz → 400', async () => {
    await expect(createUser({ ...VALID, password: 'kurz' })).rejects.toMatchObject({ status: 400 });
  });

  test('doppelte E-Mail → 409', async () => {
    userRepository.create.mockRejectedValue({ code: '23505' });
    await expect(createUser(VALID)).rejects.toMatchObject({ status: 409 });
  });
});

describe('Migration 005 / Schema', () => {
  const root = path.join(__dirname, '..', '..', 'db');
  const migration = fs.readFileSync(path.join(root, 'migrations', '005_role_external.sql'), 'utf8');
  const schema = fs.readFileSync(path.join(root, 'init', '01_schema.sql'), 'utf8');

  test('Schema erlaubt EXTERNAL', () => {
    expect(schema).toMatch(/CHECK \(role IN \('STUDENT', 'EMPLOYEE', 'EXTERNAL'\)\)/);
  });

  test('Migration stellt nur lokale Konten um (LDAP-Konten bleiben)', () => {
    expect(migration).toMatch(/SET role = 'EXTERNAL'/);
    expect(migration).toMatch(/POSITION\('INVALID_LOCAL_LOGIN' IN password_hash\) = 0/);
  });
});
