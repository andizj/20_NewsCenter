jest.mock('../src/db', () => ({ pool: { query: jest.fn() } }));

const express = require('express');
const jwt = require('jsonwebtoken');
const { pool } = require('../src/db');
const llmRouter = require('../src/routes/llm');
const messagesRouter = require('../src/routes/messages')();

const MESSAGE_ID = '11111111-1111-4111-8111-111111111111';
const ENV_KEYS = ['JWT_SECRET', 'LLM_PROVIDER', 'LLM_BASE_URL', 'LLM_API_KEY', 'LLM_MODEL',
  'OLLAMA_BASE_URL', 'OPENAI_API_KEY', 'OPENAI_MODEL', 'ANTHROPIC_API_KEY', 'ANTHROPIC_MODEL',
  'GROQ_API_KEY', 'GROQ_MODEL'];
const savedEnv = Object.fromEntries(ENV_KEYS.map(key => [key, process.env[key]]));
const realFetch = global.fetch;
let server;
let baseUrl;
let providerFetch;

const headers = () => ({
  'Content-Type': 'application/json',
  Authorization: `Bearer ${jwt.sign({ userId: MESSAGE_ID, role: 'STUDENT' }, process.env.JWT_SECRET)}`,
});

beforeAll(() => {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/llm', llmRouter);
  app.use('/llm', llmRouter);
  app.use('/api/v1/messages', messagesRouter);
  server = app.listen(0);
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

beforeEach(() => {
  ENV_KEYS.forEach(key => delete process.env[key]);
  process.env.JWT_SECRET = 'llm-api-test-signature';
  process.env.OPENAI_API_KEY = 'openai-server-fixture';
  process.env.ANTHROPIC_API_KEY = 'anthropic-server-fixture';
  process.env.GROQ_API_KEY = 'groq-server-fixture';
  pool.query.mockReset().mockResolvedValue({ rows: [{ id: MESSAGE_ID, title: 'Termin', body: 'Morgen um 10 Uhr' }] });
  providerFetch = jest.fn(async (_url, options) => ({
    ok: true, status: 200,
    json: async () => options.method === 'GET'
      ? { data: [{ id: 'gpt-4o-mini' }, { id: 'claude-haiku-4-5' }, { id: 'llama3.2:3b' }, { id: 'llama-3.1-8b-instant' }] }
      : { choices: [{ message: { content: 'Termin morgen um 10 Uhr.' } }] },
  }));
  jest.spyOn(global, 'fetch').mockImplementation((url, options) => String(url).startsWith(baseUrl)
    ? realFetch(url, options) : providerFetch(url, options));
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => jest.restoreAllMocks());
afterAll(async () => {
  await new Promise(resolve => server.close(resolve));
  ENV_KEYS.forEach(key => {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  });
});

test.each(['/api/v1/llm/providers', '/llm/providers'])('%s gibt nur Anbieter und Key-Status zurück', async path => {
  const response = await fetch(baseUrl + path, { headers: headers() });
  const text = await response.text();
  expect(response.status).toBe(200);
  expect(JSON.parse(text).providers.find(p => p.id === 'openai').configured).toBe(true);
  expect(JSON.parse(text).providers.find(p => p.id === 'groq').configured).toBe(true);
  expect(text).not.toContain('openai-server-fixture');
  expect(text).not.toContain('anthropic-server-fixture');
  expect(text).not.toContain('groq-server-fixture');
  expect(text).not.toMatch(/apiKey|Authorization|baseUrl/);
});

test.each(['/api/v1/llm/providers', '/api/v1/llm/models', '/llm/models'])('%s erfordert ein JWT', async path => {
  expect((await fetch(baseUrl + path)).status).toBe(401);
  expect(providerFetch).not.toHaveBeenCalled();
});

test.each([
  ['openai', 'gpt-4o-mini', 'https://api.openai.com/v1', 'openai-server-fixture'],
  ['anthropic', 'claude-haiku-4-5', 'https://api.anthropic.com/v1', 'anthropic-server-fixture'],
  ['ollama', 'llama3.2:3b', 'http://localhost:11434/v1', null],
  ['groq', 'llama-3.1-8b-instant', 'https://api.groq.com/openai/v1', 'groq-server-fixture'],
])('die %s-Auswahl gelangt durch die echte Summary-Route bis zum Provider', async (provider, model, url, key) => {
  const response = await fetch(`${baseUrl}/api/v1/messages/${MESSAGE_ID}/summarize`, {
    method: 'POST', headers: headers(),
    body: JSON.stringify({ provider, model, apiKey: 'ignored-client-value', baseUrl: 'https://untrusted.invalid' }),
  });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ summary: 'Termin morgen um 10 Uhr.' });
  const [actualUrl, options] = providerFetch.mock.calls.find(([, opts]) => opts.method === 'POST');
  expect(actualUrl).toBe(`${url}/chat/completions`);
  expect(JSON.parse(options.body).model).toBe(model);
  expect(options.headers.Authorization).toBe(key ? `Bearer ${key}` : undefined);
  expect(JSON.stringify(options)).not.toContain('ignored-client-value');
});

test('Modellkatalog ist authentifiziert erreichbar und enthält keine Keys', async () => {
  const response = await fetch(`${baseUrl}/api/v1/llm/models?provider=openai`, { headers: headers() });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    provider: 'openai', models: [{ id: 'gpt-4o-mini', name: 'gpt-4o-mini' }], defaultModel: 'gpt-4o-mini',
  });
});

test('eine unsichtbare Nachricht erreicht auch mit gewähltem Modell keinen Provider', async () => {
  pool.query.mockResolvedValue({ rows: [] });
  const response = await fetch(`${baseUrl}/api/v1/messages/${MESSAGE_ID}/summarize`, {
    method: 'POST', headers: headers(), body: JSON.stringify({ provider: 'openai', model: 'gpt-4o-mini' }),
  });
  expect(response.status).toBe(404);
  expect(providerFetch).not.toHaveBeenCalled();
});

test.each(['openai', 'groq'])('%s-Anbieterfehler werden ohne externe Fehlerdetails oder Key zurückgegeben', async provider => {
  const secret = `${provider}-server-fixture`;
  providerFetch.mockResolvedValue({ ok: false, status: 401,
    json: async () => ({ error: secret }) });
  const response = await fetch(`${baseUrl}/api/v1/llm/models?provider=${provider}`, { headers: headers() });
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: 'KI-Dienst: API-Key ungültig oder fehlt' });
  expect(JSON.stringify(console.error.mock.calls)).not.toContain(secret);
});

test('Groq-Modelle kommen dynamisch vom festen Server-Endpunkt und enthalten nur öffentliche Felder', async () => {
  providerFetch.mockResolvedValue({ ok: true, status: 200, json: async () => ({
    apiKey: 'groq-server-fixture',
    data: [{ id: 'vendor/new-chat-model', active: true, apiKey: 'groq-server-fixture' },
      { id: 'whisper-large-v3', active: true }, { id: 'retired-chat-model', active: false }],
  }) });
  const response = await fetch(`${baseUrl}/api/v1/llm/models?provider=groq`, { headers: headers() });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    provider: 'groq', models: [{ id: 'vendor/new-chat-model', name: 'vendor/new-chat-model' }], defaultModel: 'vendor/new-chat-model',
  });
  expect(providerFetch).toHaveBeenCalledWith('https://api.groq.com/openai/v1/models', expect.objectContaining({
    method: 'GET', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer groq-server-fixture' },
  }));
  expect(JSON.stringify(console.error.mock.calls)).not.toContain('groq-server-fixture');
});

test.each([
  ['/api/v1/llm/models?provider=groq', 'GET'],
  [`/api/v1/messages/${MESSAGE_ID}/summarize`, 'POST'],
])('fehlender GROQ_API_KEY verhindert externe Requests über %s', async (path, method) => {
  delete process.env.GROQ_API_KEY;
  process.env.LLM_API_KEY = 'legacy-server-fixture';
  const response = await fetch(baseUrl + path, {
    method, headers: headers(),
    ...(method === 'POST' && { body: JSON.stringify({ provider: 'groq', model: 'llama-3.1-8b-instant' }) }),
  });
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: 'KI-Dienst: API-Key ist auf dem Server nicht konfiguriert' });
  expect(providerFetch).not.toHaveBeenCalled();
});

test('Groq-Generierungsfehler geben weder Provider-Fehlerdetails noch Keys an Browser oder Logs weiter', async () => {
  providerFetch.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ data: [{ id: 'llama-3.1-8b-instant' }] }) })
    .mockResolvedValueOnce({ ok: false, status: 429, json: async () => ({ error: 'groq-server-fixture' }) });
  const response = await fetch(`${baseUrl}/api/v1/messages/${MESSAGE_ID}/summarize`, {
    method: 'POST', headers: headers(), body: JSON.stringify({ provider: 'groq', model: 'llama-3.1-8b-instant' }),
  });
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: 'KI-Dienst: Anfragelimit erreicht, bitte später erneut versuchen' });
  expect(providerFetch).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(console.error.mock.calls)).not.toContain('groq-server-fixture');
});
