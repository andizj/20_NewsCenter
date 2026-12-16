const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { reactive, computed, ref, h, createSSRApp } = require('vue');
const { parse, compileTemplate } = require('@vue/compiler-sfc');
const { renderToString } = require('@vue/server-renderer');

const ACCOUNT = { id: 'account-fixture', email: 'profile@example.test', role: 'STUDENT', displayName: 'legacy-id-fixture' };
const NAME = 'LDAP Namens-Fixture';
const TAG = { id: 'tag-fixture', name: 'events', subscriberCount: 3 };
const PROFILE = { ...ACCOUNT, displayName: NAME, studyProgram: 'Informatik', degree: 'Bachelor', studyStartYear: 2024, currentSemester: 5 };
const read = file => fs.readFileSync(path.join(__dirname, '..', 'src', file), 'utf8');
const stripImports = source => source.replace(/^import[^\n]*\n/gm, '');

function fixture({ stored = JSON.stringify(ACCOUNT), profile = PROFILE, api: suppliedApi } = {}) {
  const values = new Map([['user', stored]]);
  const sessionStorage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key),
  };
  const userStore = new Function('reactive', 'sessionStorage',
    stripImports(read('store/user.js')).replace('export const userStore', 'const userStore') + '; return userStore;'
  )(reactive, sessionStorage);
  const api = suppliedApi || {
    post: async () => ({ data: { user: { ...ACCOUNT, displayName: NAME }, token: randomBytes(24).toString('hex') } }),
    get: async () => ({ data: {} }),
  };
  const llmSettings = new Function('api', 'localStorage',
    stripImports(read('services/llmSettings.js')).replace(/^export /gm, '') +
    '; return { getLlmProviders, getLlmModels, getLlmSelection, setLlmSelection };'
  )(api, sessionStorage);
  const dependencies = {
    userStore, sessionStorage, localStorage: sessionStorage,
    ...llmSettings,
    notificationStore: { unread: [], newSubscribed: [] },
    api,
    getMyProfile: async () => profile,
    getTags: async () => [TAG],
    getTagSuggestions: async () => [{ ...TAG, type: 'existing' }],
    isAutoTaggingEnabled: () => true,
    setAutoTaggingEnabled: () => {},
    onAutoTaggingChange: () => () => {},
    useSubscriptions: () => ({ subscriptions: ref([TAG]), loading: ref(false), load: async () => {},
      addSubscription: async () => {}, removeSubscription: async () => {} }),
  };
  function component(file, extra = {}) {
    const { descriptor } = parse(read(file));
    const imports = { ...dependencies, ...extra };
    const options = new Function(...Object.keys(imports),
      stripImports(descriptor.script.content).replace('export default', 'return')
    )(...Object.values(imports));
    const compiled = compileTemplate({ source: descriptor.template.content, filename: file,
      id: 'profile-test', ssr: true, ssrCssVars: [], transformAssetUrls: false });
    assert.equal(compiled.errors.length, 0);
    const code = compiled.code
      .replace(/import \{([^}]+)\} from "([^"]+)"/g,
        (_, names, module) => `const {${names.replace(/ as /g, ': ')}} = require("${module}")`)
      .replace('export function ssrRender', 'function ssrRender');
    options.ssrRender = new Function('require', code + '; return ssrRender;')(require);
    return options;
  }
  return { sessionStorage, userStore, component, llmSettings };
}

test('the login response updates the session and an already computed header name', async () => {
  const { userStore, sessionStorage, component } = fixture();
  const header = component('components/AppHeader.vue');
  const displayed = computed(() => header.computed.displayName());
  assert.equal(displayed.value, ACCOUNT.displayName);
  const landing = component('views/LandingView.vue');
  const routes = [];
  const context = { ...landing.data(), email: ACCOUNT.email, password: 'synthetic-password',
    $router: { push: route => routes.push(route) } };
  await landing.methods.handleLogin.call(context);
  assert.equal(displayed.value, NAME);
  assert.equal(userStore.user.displayName, NAME);
  assert.equal(JSON.parse(sessionStorage.getItem('user')).displayName, NAME);
  assert.equal(JSON.parse(sessionStorage.getItem('user')).id, ACCOUNT.id);
  assert.ok(sessionStorage.getItem('token'));
  assert.deepEqual(routes, ['/feed']);
});

test('profile refresh synchronizes header, settings and stored user without changing token or role', async () => {
  const { userStore, sessionStorage, component } = fixture();
  const token = randomBytes(24).toString('hex');
  sessionStorage.setItem('token', token);
  const header = component('components/AppHeader.vue');
  const settings = component('views/SettingsView.vue', { AppHeader: header });
  const headerName = computed(() => header.computed.displayName());
  const settingsName = computed(() => settings.computed.displayName());
  assert.equal(headerName.value, ACCOUNT.displayName);
  assert.equal(settingsName.value, ACCOUNT.displayName);
  const context = reactive({ ...settings.data() });
  await settings.methods.loadProfile.call(context);
  assert.equal(headerName.value, NAME);
  assert.equal(settingsName.value, NAME);
  assert.equal(settings.computed.profileRows.call(context)[0].value, NAME);
  assert.equal(context.profileLoading, false);
  assert.equal(userStore.user.id, ACCOUNT.id);
  assert.equal(userStore.user.role, ACCOUNT.role);
  assert.equal(sessionStorage.getItem('token'), token);
});

test('late profile responses from another session cannot overwrite the logged-in user', () => {
  const { userStore, sessionStorage } = fixture();
  const before = sessionStorage.getItem('user');
  userStore.updateFromProfile({ ...PROFILE, id: 'different-account' });
  assert.equal(userStore.user.displayName, ACCOUNT.displayName);
  assert.equal(sessionStorage.getItem('user'), before);
});

test('failed profile loads preserve a previously known name', async () => {
  const { userStore, component } = fixture({ stored: JSON.stringify({ ...ACCOUNT, displayName: NAME }) });
  const settings = component('views/SettingsView.vue', {
    AppHeader: { render: () => null }, getMyProfile: async () => { throw new Error('unavailable'); },
  });
  const context = reactive({ ...settings.data() });
  await settings.methods.loadProfile.call(context);
  assert.equal(userStore.user.displayName, NAME);
  assert.equal(context.profile, null);
  assert.ok(context.profileError);
});

test('missing names use explicit placeholders rather than identifier or email fallbacks', () => {
  const { userStore, component } = fixture();
  userStore.setUser({ ...ACCOUNT, displayName: '' });
  const header = component('components/AppHeader.vue');
  const settings = component('views/SettingsView.vue', { AppHeader: header });
  assert.equal(header.computed.displayName(), 'Nicht verfügbar');
  assert.equal(header.computed.userInitial(), '?');
  assert.equal(settings.computed.displayName(), 'Nicht verfügbar');
  // Profilkarte: leere Felder werden ausgeblendet – nie durch Kennung/E-Mail ersetzt.
  const rows = settings.computed.profileRows.call({ profile: { ...PROFILE, displayName: '' } });
  assert.equal(rows.some(row => row.label === 'Name'), false);
  assert.equal(rows.some(row => row.value === ACCOUNT.id), false);
  assert.equal(rows.find(row => row.label === 'E-Mail').value, ACCOUNT.email);
});

test('profile card shows labeled rows per role and hides empty values', () => {
  const { component } = fixture();
  const settings = component('views/SettingsView.vue', { AppHeader: component('components/AppHeader.vue') });
  const rowsFor = profile => Object.fromEntries(
    settings.computed.profileRows.call({ profile }).map(row => [row.label, row.value])
  );

  const student = rowsFor({ ...PROFILE, facultyName: 'Computer Science & Applied Mathematics', verband: 'D', group: '3' });
  assert.equal(student.Rolle, 'Studierende/r');
  assert.equal(student.Studium, 'Informatik');
  assert.equal(student.Abschluss, 'Bachelor');
  assert.equal(student.Fakultät, 'Computer Science & Applied Mathematics');
  assert.equal(student.Semester, '5. Semester');
  assert.equal(student.Verband, 'D');
  assert.equal(student.Gruppe, '3');
  assert.equal('Studienbeginnjahr' in student, false);

  const external = rowsFor({ ...ACCOUNT, role: 'EXTERNAL', displayName: NAME, studyProgram: 'Informatik' });
  assert.deepEqual(Object.keys(external), ['Name', 'E-Mail', 'Rolle']);
  assert.equal(external.Rolle, 'Extern');

  const employee = rowsFor({
    ...ACCOUNT, role: 'EMPLOYEE', displayName: NAME,
    ldapAttributes: { ou: ['People', 'Department X'], title: ['Lektor/in'] },
  });
  assert.equal(employee.Rolle, 'Mitarbeiter/in');
  assert.equal(employee.Department, 'Department X');
  assert.equal(employee.Funktion, 'Lektor/in');
  assert.equal('Studium' in employee, false);
});

test('logout clears the reactive user and the existing session credentials', () => {
  const { userStore, sessionStorage, component } = fixture();
  sessionStorage.setItem('token', randomBytes(24).toString('hex'));
  const header = component('components/AppHeader.vue');
  const displayed = computed(() => header.computed.displayName());
  assert.equal(displayed.value, ACCOUNT.displayName);
  let route;
  header.methods.logout.call({ $router: { push: next => { route = next; } } });
  assert.equal(userStore.user, null);
  assert.equal(sessionStorage.getItem('user'), null);
  assert.equal(sessionStorage.getItem('token'), null);
  assert.equal(displayed.value, 'Nicht verfügbar');
  assert.equal(route, '/');
});

test('malformed stored user data does not prevent a subsequent login update', () => {
  const { userStore } = fixture({ stored: '{invalid' });
  assert.equal(userStore.user, null);
  userStore.setUser({ ...ACCOUNT, displayName: NAME });
  assert.equal(userStore.user.displayName, NAME);
});

test('rendered settings show the updated name in header and profile alongside subscriber counts', async () => {
  const profile = { ...PROFILE, faculty: 'compsci', facultyName: 'Computer Science & Applied Mathematics', verband: 'D', group: '3' };
  const { userStore, component } = fixture({ profile });
  userStore.updateFromProfile(profile);
  const header = component('components/AppHeader.vue');
  const settings = component('views/SettingsView.vue', { AppHeader: header });
  const app = createSSRApp({ ...settings, data() { return { ...settings.data(), profile, profileLoading: false }; } });
  app.component('router-link', { render() { return h('a', this.$slots.default?.()); } });
  const html = await renderToString(app);
  assert.ok(html.split(NAME).length >= 3);
  assert.ok(html.includes('Informatik'));
  assert.ok(html.includes('Bachelor'));
  assert.ok(html.includes('Computer Science &amp; Applied Mathematics'));
  assert.ok(html.includes('5. Semester'));
  assert.ok(html.includes('Verband'));
  assert.ok(html.includes('Gruppe'));
  assert.ok(html.includes('3 Subs'));
  assert.ok(html.includes('agent-status'));
  assert.ok(!html.includes(ACCOUNT.displayName));
});

test('publish suggestions and subscriber counts remain rendered after the session-store change', async () => {
  const { component } = fixture();
  const publish = component('components/CreateMessageForm.vue');
  const html = await renderToString(createSSRApp({ ...publish, data() {
    return { ...publish.data(), form: { tagId: TAG.id, targetRole: 'ALL', title: 'Events', body: 'Events meetup information' },
      suggestions: [{ ...TAG, type: 'existing' }] };
  } }, { availableTags: [TAG], visible: true }));
  assert.ok(html.includes('Passende Themenvorschläge'));
  assert.ok(html.includes('3 Subs'));
});

test('the profile explicitly shows Lehrgang while employees retain their organization view', () => {
  const { component } = fixture();
  const settings = component('views/SettingsView.vue', { AppHeader: component('components/AppHeader.vue') });
  const courseRows = settings.computed.profileRows.call({ profile: { ...PROFILE, degree: 'Lehrgang', studyProgram: 'Web-Development' } });
  assert.equal(courseRows.find(row => row.label === 'Lehrgang').value, 'Web-Development');
  assert.equal(courseRows.find(row => row.label === 'Studienart').value, 'Lehrgang');
  const employeeRows = settings.computed.profileRows.call({ profile: { ...PROFILE, role: 'EMPLOYEE' } });
  assert.equal(employeeRows.some(row => row.label === 'Lehrgang'), false);
});

test('saving the selected provider and model affects the real MessageCard summary request', async () => {
  const posts = [];
  const api = {
    get: async url => ({ data: url.endsWith('/providers')
      ? { defaultProvider: 'openai', providers: [{ id: 'openai', name: 'OpenAI', configured: true }] }
      : { models: [{ id: 'gpt-4o-mini' }, { id: 'gpt-4.1-mini' }], defaultModel: 'gpt-4o-mini' } }),
    post: async (url, body) => { posts.push({ url, body }); return { data: { summary: 'Ausgewählte Zusammenfassung.' } }; },
  };
  const { component, llmSettings } = fixture({ api });
  const settings = component('views/SettingsView.vue', { AppHeader: component('components/AppHeader.vue') });
  const context = { ...settings.data(), ...settings.methods };
  await context.loadLlmSettings();
  assert.equal(context.llmModel, 'gpt-4o-mini');
  context.llmModel = 'gpt-4.1-mini';
  context.saveLlmSettings();
  assert.equal(context.llmSaved, true);
  assert.deepEqual(llmSettings.getLlmSelection(), { provider: 'openai', model: 'gpt-4.1-mini' });

  const card = component('components/MessageCard.vue');
  const summaryContext = { ...card.data(), message: { id: 'message-fixture' } };
  await card.methods.summarizeMessage.call(summaryContext);
  assert.deepEqual(posts, [{ url: '/messages/message-fixture/summarize', body: { provider: 'openai', model: 'gpt-4.1-mini' } }]);
  assert.equal(summaryContext.summary, 'Ausgewählte Zusammenfassung.');
});

test('Groq can be selected, loaded dynamically, saved, restored and used by MessageCard', async () => {
  const gets = [];
  const posts = [];
  const selectedModel = 'vendor/new-chat-model';
  const api = {
    get: async (url, options) => {
      gets.push({ url, provider: options?.params?.provider });
      if (url.endsWith('/providers')) return { data: { defaultProvider: 'ollama', providers: [
        { id: 'ollama', name: 'Ollama (lokal)', configured: true },
        { id: 'openai', name: 'OpenAI', configured: true },
        { id: 'anthropic', name: 'Anthropic (Claude)', configured: true },
        { id: 'groq', name: 'Groq', configured: true },
      ] } };
      const ids = options.params.provider === 'groq' ? ['llama-3.3-70b-versatile', selectedModel] : ['llama3.2:3b'];
      return { data: { models: ids.map(id => ({ id, name: id })), defaultModel: ids[0] } };
    },
    post: async (url, body) => { posts.push({ url, body }); return { data: { summary: 'Groq-Zusammenfassung.' } }; },
  };
  const { component, llmSettings, sessionStorage } = fixture({ api });
  const settings = component('views/SettingsView.vue', { AppHeader: { render: () => null } });
  const context = { ...settings.data(), ...settings.methods };
  await context.loadLlmSettings();
  context.llmProvider = 'groq';
  await context.loadLlmModels();
  assert.equal(context.llmModel, 'llama-3.3-70b-versatile');
  assert.equal(gets.at(-1).url, '/llm/models');
  assert.equal(gets.at(-1).provider, 'groq');
  context.llmModel = selectedModel;
  context.saveLlmSettings();
  assert.equal(context.llmSaved, true);
  assert.deepEqual(JSON.parse(sessionStorage.getItem('newscenter_llm_selection')), { provider: 'groq', model: selectedModel });

  const restored = { ...settings.data(), ...settings.methods };
  await restored.loadLlmSettings();
  assert.equal(restored.llmProvider, 'groq');
  assert.equal(restored.llmModel, selectedModel);
  const html = await renderToString(createSSRApp({ ...settings, data() {
    return { ...settings.data(), llmProviders: restored.llmProviders, llmProvider: restored.llmProvider,
      llmModels: restored.llmModels, llmModel: restored.llmModel, llmLoading: false };
  } }));
  assert.ok(html.includes('value="groq"'));
  assert.ok(html.includes(selectedModel));
  assert.ok(html.includes('GROQ_API_KEY'));

  const card = component('components/MessageCard.vue');
  const summaryContext = { ...card.data(), message: { id: 'groq-message-fixture' } };
  await card.methods.summarizeMessage.call(summaryContext);
  assert.deepEqual(posts, [{ url: '/messages/groq-message-fixture/summarize', body: { provider: 'groq', model: selectedModel } }]);
  assert.deepEqual(llmSettings.getLlmSelection(), { provider: 'groq', model: selectedModel });
  assert.equal(summaryContext.summary, 'Groq-Zusammenfassung.');
});

test('a late model response cannot overwrite a more recent provider selection', async () => {
  const pending = {};
  const { component } = fixture();
  const settings = component('views/SettingsView.vue', {
    AppHeader: component('components/AppHeader.vue'),
    getLlmModels: provider => new Promise(resolve => { pending[provider] = resolve; }),
  });
  const context = { ...settings.data(), ...settings.methods, llmProvider: 'openai' };
  const first = context.loadLlmModels();
  context.llmProvider = 'anthropic';
  const second = context.loadLlmModels();
  pending.anthropic({ models: [{ id: 'claude-haiku-4-5' }], defaultModel: 'claude-haiku-4-5' });
  await second;
  pending.openai({ models: [{ id: 'gpt-4o-mini' }], defaultModel: 'gpt-4o-mini' });
  await first;
  assert.equal(context.llmModel, 'claude-haiku-4-5');
  assert.equal(context.llmLoading, false);
});

for (const provider of ['openai', 'groq']) {
  test(`missing ${provider} server credentials display an error without replacing a saved selection`, async () => {
    const { component, llmSettings } = fixture();
    llmSettings.setLlmSelection({ provider: 'ollama', model: 'llama3.2:3b' });
    const settings = component('views/SettingsView.vue', {
      AppHeader: component('components/AppHeader.vue'),
      getLlmModels: async () => { throw { response: { data: { error: 'API-Key ist auf dem Server nicht konfiguriert' } } }; },
    });
    const context = { ...settings.data(), ...settings.methods, llmProvider: provider };
    await context.loadLlmModels();
    assert.match(context.llmError, /API-Key/);
    assert.equal(context.llmModel, '');
    context.saveLlmSettings();
    assert.equal(llmSettings.getLlmSelection().provider, 'ollama');
  });
}

test('only provider and model are persisted and malformed preferences fall back to the server default', () => {
  const { llmSettings, sessionStorage } = fixture();
  llmSettings.setLlmSelection({ provider: 'openai', model: 'gpt-4o-mini', apiKey: 'discarded-fixture' });
  assert.deepEqual(JSON.parse(sessionStorage.getItem('newscenter_llm_selection')), { provider: 'openai', model: 'gpt-4o-mini' });
  sessionStorage.setItem('newscenter_llm_selection', '{broken');
  assert.equal(llmSettings.getLlmSelection(), null);
});
