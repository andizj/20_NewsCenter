const { parseStudyGroup } = require('../src/utils/ldapGroups');

// Gruppenliste wie in der LDAP-Diagnose eines BIF-Kontos (5. Semester, Verband D, Gruppe 3)
const MEMBER_OF = [
  'TW_STD', 'TW_BAMA', 'TW_STD_M', 'BIF_VZ',
  'BIF4', 'BIF4D', 'BIF4D3', 'BIF-4VDO1', 'BIF-4SWARC',
  'PRE_ALUMNI_WINTERSEMESTER',
  'BIF5', 'BIF5D', 'BIF5D3', 'BIF-5VDO1',
];

describe('parseStudyGroup', () => {
  test('nimmt das höchste Semester und liefert Verband und Gruppe', () => {
    expect(parseStudyGroup(MEMBER_OF, 'BIF')).toEqual({ semester: 5, verband: 'D', group: '3' });
  });

  test('ignoriert Gruppen anderer Studiengänge und Sondergruppen', () => {
    expect(parseStudyGroup(['BWI3A1', 'BIF-5VDO1', 'TW_STD'], 'BIF')).toBeNull();
  });

  test('Verband ohne Gruppe → group null', () => {
    expect(parseStudyGroup(['BIF3', 'BIF3B'], 'BIF')).toEqual({ semester: 3, verband: 'B', group: null });
  });

  test('zweistellige Semester werden korrekt verglichen', () => {
    expect(parseStudyGroup(['MSE9A1', 'MSE10A2'], 'MSE')).toEqual({ semester: 10, verband: 'A', group: '2' });
  });

  test('widersprüchliche Verbände im selben Semester → null (nichts raten)', () => {
    expect(parseStudyGroup(['BIF5A1', 'BIF5D3'], 'BIF')).toBeNull();
  });

  test('mehrere Gruppen im selben Verband → Verband ja, Gruppe null', () => {
    expect(parseStudyGroup(['BIF5D1', 'BIF5D3'], 'BIF')).toEqual({ semester: 5, verband: 'D', group: null });
  });

  test.each([
    [undefined, 'BIF'],
    [MEMBER_OF, undefined],
    ['BIF5D3', 'BIF'],
    [[], 'BIF'],
  ])('ungültige Eingaben → null (%p, %p)', (memberOf, program) => {
    expect(parseStudyGroup(memberOf, program)).toBeNull();
  });
});
