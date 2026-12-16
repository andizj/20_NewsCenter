jest.mock('../src/db', () => ({ pool: { query: jest.fn() } }));

const { pool } = require('../src/db');
const messageRepository = require('../src/repositories/messageRepository');
const { createMessage, getMessages } = require('../src/services/messageService');
const { listFaculties, isKnownFaculty } = require('../src/utils/studentIdParser');

const lastQuery = () => pool.query.mock.calls[pool.query.mock.calls.length - 1];

beforeEach(() => {
  jest.clearAllMocks();
  pool.query.mockResolvedValue({ rows: [] });
});

describe('Fakultäts-Targeting – Erstellen', () => {
  test('ohne targetFaculties wird ein leeres Array gespeichert (= alle Fakultäten)', async () => {
    await createMessage({ authorId: 'a1', title: 'T', body: 'B' });
    const [sql, params] = lastQuery();
    expect(sql).toContain('target_faculties');
    expect(params).toEqual(['a1', 'ALL', [], 'T', 'B']);
  });

  test('speichert gültige Fakultäten ohne Duplikate', async () => {
    await createMessage({ authorId: 'a1', title: 'T', body: 'B', targetFaculties: ['compsci', ' compsci ', 'electronic'] });
    expect(lastQuery()[1][2]).toEqual(['compsci', 'electronic']);
  });

  test('unbekannte Fakultät → 400, nichts wird gespeichert', async () => {
    await expect(createMessage({ authorId: 'a1', title: 'T', body: 'B', targetFaculties: ['hogwarts'] }))
      .rejects.toMatchObject({ status: 400 });
    expect(pool.query).not.toHaveBeenCalled();
  });

  test('falscher Typ → 400', async () => {
    await expect(createMessage({ authorId: 'a1', title: 'T', body: 'B', targetFaculties: 'compsci' }))
      .rejects.toMatchObject({ status: 400 });
    await expect(createMessage({ authorId: 'a1', title: 'T', body: 'B', targetFaculties: [42] }))
      .rejects.toMatchObject({ status: 400 });
  });
});

describe('Fakultäts-Targeting – Sichtbarkeit (serverseitig)', () => {
  const FACULTY_FILTER = 'm.target_faculties @> ARRAY[';

  test.each([
    ['Feed (all)', () => getMessages({ userRole: 'STUDENT', userFaculty: 'compsci', userId: 'u1', filter: 'all' })],
    ['Feed (Tag)', () => getMessages({ userRole: 'STUDENT', userFaculty: 'compsci', userId: 'u1', tag: 'news' })],
    ['Suche', () => messageRepository.search({ terms: ['x'], userRole: 'STUDENT', userFaculty: 'compsci' })],
    ['Einzelnachricht', () => messageRepository.findById('m1', 'STUDENT', 'compsci')],
  ])('%s filtert nach Fakultät des Nutzers', async (_name, run) => {
    await run();
    const [sql, params] = lastQuery();
    expect(sql).toContain('cardinality(m.target_faculties) = 0');
    expect(sql).toContain(FACULTY_FILTER);
    expect(params).toContain('compsci');
  });

  test('Feed mit Abos filtert ebenfalls nach Fakultät', async () => {
    pool.query
      .mockResolvedValueOnce({ rows: [{ tag_id: 't1' }] })
      .mockResolvedValueOnce({ rows: [] });
    await getMessages({ userRole: 'STUDENT', userFaculty: 'electronic', userId: 'u1' });
    const [sql, params] = lastQuery();
    expect(sql).toContain(FACULTY_FILTER);
    expect(params).toEqual(['u1', 'STUDENT', 'electronic']);
  });

  test('Nutzer ohne Fakultät: Parameter ist null (sieht nur ungezielte Nachrichten)', async () => {
    await getMessages({ userRole: 'EMPLOYEE', userId: 'u1', filter: 'all' });
    expect(lastQuery()[1]).toEqual(['EMPLOYEE', null]);
  });
});

describe('Fakultäts-Config', () => {
  test.each([
    ['compsci', 'Computer Science & Applied Mathematics'],
    ['electronic', 'Electronic Engineering & Entrepreneurship'],
  ])('listFaculties liefert den vollständigen Anzeigenamen für %s', (key, name) => {
    expect(listFaculties()).toContainEqual({ key, name });
  });

  test('isKnownFaculty erkennt nur konfigurierte Schlüssel', () => {
    expect(isKnownFaculty('compsci')).toBe(true);
    expect(isKnownFaculty('constructor')).toBe(false);
    expect(isKnownFaculty(null)).toBe(false);
  });
});
