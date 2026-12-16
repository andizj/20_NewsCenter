const { generateText, getConfig, getProviders, listModels } = require('../src/services/llmService');

const ENV_KEYS = ['LLM_BASE_URL', 'LLM_API_KEY', 'LLM_MODEL', 'LLM_TIMEOUT_MS', 'LLM_PROVIDER',
  'OLLAMA_BASE_URL', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'OPENAI_MODEL', 'ANTHROPIC_MODEL',
  'GROQ_API_KEY', 'GROQ_MODEL'];

const modelsResponse = (ids, extra = {}) => ({
  ok: true, status: 200, json: async () => ({ data: ids.map(id => ({ id })), ...extra }),
});

function okResponse(content) {
  return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content } }] }) };
}

describe('llmService', () => {
  const savedEnv = {};
  const realFetch = global.fetch;

  beforeEach(() => {
    ENV_KEYS.forEach(k => { savedEnv[k] = process.env[k]; delete process.env[k]; });
    global.fetch = jest.fn();
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    ENV_KEYS.forEach(k => {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    });
    global.fetch = realFetch;
    jest.restoreAllMocks();
  });

  test('verwendet ohne Konfiguration lokales Ollama als Default', () => {
    expect(getConfig()).toEqual({
      baseUrl: 'http://localhost:11434/v1',
      apiKey: '',
      model: 'llama3.2:3b',
      timeoutMs: 60000,
    });
  });

  test('sendet Anfrage an konfigurierten Anbieter mit API-Key und Modell', async () => {
    process.env.LLM_BASE_URL = 'https://api.example.com/v1/';
    process.env.LLM_API_KEY = 'secret-key';
    process.env.LLM_MODEL = 'some-model';
    global.fetch.mockResolvedValue(okResponse('  Kurze Zusammenfassung.  '));

    await expect(generateText('Hallo')).resolves.toBe('Kurze Zusammenfassung.');

    const [url, options] = global.fetch.mock.calls[0];
    expect(url).toBe('https://api.example.com/v1/chat/completions');
    expect(options.method).toBe('POST');
    expect(options.headers.Authorization).toBe('Bearer secret-key');
    expect(JSON.parse(options.body)).toEqual({
      model: 'some-model',
      messages: [{ role: 'user', content: 'Hallo' }],
    });
  });

  test('sendet keinen Authorization-Header ohne API-Key', async () => {
    global.fetch.mockResolvedValue(okResponse('Text'));
    await generateText('Hallo');
    expect(global.fetch.mock.calls[0][1].headers.Authorization).toBeUndefined();
  });

  test.each([
    [401, /API-Key/],
    [403, /API-Key/],
    [404, /Modell/],
    [429, /Anfragelimit/],
    [500, /nicht verfügbar/],
  ])('wandelt HTTP %i in 503 mit passender Meldung um', async (status, message) => {
    global.fetch.mockResolvedValue({ ok: false, status, json: async () => ({}) });
    await expect(generateText('x')).rejects.toMatchObject({ status: 503, message: expect.stringMatching(message) });
  });

  test('meldet nicht erreichbaren Dienst als 503', async () => {
    global.fetch.mockRejectedValue(new TypeError('fetch failed'));
    await expect(generateText('x')).rejects.toMatchObject({ status: 503, message: 'KI-Dienst nicht erreichbar' });
  });

  test('meldet Timeout als 503', async () => {
    const err = new Error('timeout');
    err.name = 'TimeoutError';
    global.fetch.mockRejectedValue(err);
    await expect(generateText('x')).rejects.toMatchObject({ status: 503, message: expect.stringMatching(/Timeout/) });
  });

  test('lehnt leere oder ungültige Antworten ab', async () => {
    global.fetch.mockResolvedValue({ ok: true, status: 200, json: async () => ({ choices: [] }) });
    await expect(generateText('x')).rejects.toMatchObject({ status: 503 });

    global.fetch.mockResolvedValue({ ok: true, status: 200, json: async () => { throw new SyntaxError(); } });
    await expect(generateText('x')).rejects.toMatchObject({ status: 503 });
  });

  test('gibt den API-Key nie in Logs aus', async () => {
    process.env.LLM_API_KEY = 'top-secret';
    global.fetch.mockResolvedValue({ ok: false, status: 401, json: async () => ({}) });
    await expect(generateText('x')).rejects.toBeDefined();
    const logged = console.error.mock.calls.flat().join(' ');
    expect(logged).not.toContain('top-secret');
  });

  test('liefert nur öffentliche Anbieterinformationen und getrennte Key-Status', () => {
    process.env.OPENAI_API_KEY = 'openai-fixture-secret';
    process.env.GROQ_API_KEY = 'groq-fixture-secret';
    const info = getProviders();
    expect(info.defaultProvider).toBe('ollama');
    expect(info.providers.find(p => p.id === 'openai').configured).toBe(true);
    expect(info.providers.find(p => p.id === 'anthropic').configured).toBe(false);
    expect(info.providers.find(p => p.id === 'groq')).toEqual({
      id: 'groq', name: 'Groq', configured: true, defaultModel: 'llama-3.3-70b-versatile',
    });
    expect(JSON.stringify(info)).not.toContain('openai-fixture-secret');
    expect(JSON.stringify(info)).not.toContain('groq-fixture-secret');
    expect(info.providers.every(p => !('apiKey' in p))).toBe(true);
  });

  test('OpenAI-Auswahl verwendet nur den OpenAI-Key und das tatsächlich ausgewählte Modell', async () => {
    process.env.OPENAI_API_KEY = 'openai-fixture-secret';
    process.env.ANTHROPIC_API_KEY = 'anthropic-fixture-secret';
    global.fetch.mockResolvedValueOnce(modelsResponse(['gpt-4o-mini', 'gpt-4.1-mini']))
      .mockResolvedValueOnce(okResponse('OpenAI-Zusammenfassung'));
    await expect(generateText('Text', { provider: 'openai', model: 'gpt-4.1-mini' })).resolves.toBe('OpenAI-Zusammenfassung');
    const [url, options] = global.fetch.mock.calls[1];
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
    expect(options.headers.Authorization).toBe('Bearer openai-fixture-secret');
    expect(JSON.parse(options.body).model).toBe('gpt-4.1-mini');
    expect(JSON.stringify(options)).not.toContain('anthropic-fixture-secret');
  });

  test('Claude-Auswahl nutzt seinen eigenen Key und weiterhin den gemeinsamen Chat-Completions-Pfad', async () => {
    process.env.OPENAI_API_KEY = 'openai-fixture-secret';
    process.env.ANTHROPIC_API_KEY = 'anthropic-fixture-secret';
    global.fetch.mockResolvedValueOnce(modelsResponse(['claude-haiku-4-5']))
      .mockResolvedValueOnce(okResponse('Claude-Zusammenfassung'));
    await expect(generateText('Text', { provider: 'anthropic', model: 'claude-haiku-4-5' })).resolves.toBe('Claude-Zusammenfassung');
    expect(global.fetch.mock.calls[0][1].headers).toEqual({
      'x-api-key': 'anthropic-fixture-secret', 'anthropic-version': '2023-06-01',
    });
    const [url, options] = global.fetch.mock.calls[1];
    expect(url).toBe('https://api.anthropic.com/v1/chat/completions');
    expect(options.headers.Authorization).toBe('Bearer anthropic-fixture-secret');
    expect(JSON.parse(options.body).model).toBe('claude-haiku-4-5');
    expect(JSON.stringify(options)).not.toContain('openai-fixture-secret');
  });

  test('Ollama liefert installierte Modelle und bleibt ohne Cloud-Key auswählbar', async () => {
    global.fetch.mockResolvedValueOnce(modelsResponse(['llama3.2:3b', 'llama3.2:1b']))
      .mockResolvedValueOnce(okResponse('Lokal'));
    await expect(generateText('Text', { provider: 'ollama', model: 'llama3.2:1b' })).resolves.toBe('Lokal');
    expect(global.fetch.mock.calls[0][0]).toBe('http://localhost:11434/v1/models');
    expect(global.fetch.mock.calls[1][1].headers.Authorization).toBeUndefined();
    expect(JSON.parse(global.fetch.mock.calls[1][1].body).model).toBe('llama3.2:1b');
  });

  test('listet verfügbare OpenAI-Textmodelle ohne Audio-, Bild- und Embedding-Modelle', async () => {
    process.env.OPENAI_API_KEY = 'fixture';
    global.fetch.mockResolvedValue(modelsResponse(['gpt-4o-mini', 'gpt-4o-audio-preview', 'text-embedding-3-small', 'dall-e-3', 'o3-mini']));
    expect((await listModels('openai')).models.map(m => m.id)).toEqual(['gpt-4o-mini', 'o3-mini']);
  });

  test('berücksichtigt paginierte Claude-Modelllisten', async () => {
    process.env.ANTHROPIC_API_KEY = 'fixture';
    global.fetch.mockResolvedValueOnce(modelsResponse(['claude-a'], { has_more: true, last_id: 'claude-a' }))
      .mockResolvedValueOnce(modelsResponse(['claude-b'], { has_more: false }));
    expect((await listModels('anthropic')).models).toHaveLength(2);
    expect(global.fetch.mock.calls[1][0]).toContain('after_id=claude-a');
  });

  test('unbekanntes Modell wird vor der Generierung abgelehnt', async () => {
    process.env.OPENAI_API_KEY = 'fixture';
    global.fetch.mockResolvedValue(modelsResponse(['gpt-4o-mini']));
    await expect(generateText('Text', { provider: 'openai', model: 'claude-other' })).rejects.toMatchObject({ status: 400 });
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  test.each(['openai', 'anthropic', 'groq'])('fehlender %s-Key wird ohne externen Request gemeldet', async provider => {
    await expect(listModels(provider)).rejects.toMatchObject({ status: 503, message: expect.stringMatching(/Server/) });
    await expect(generateText('Text', { provider, model: 'some-model' })).rejects.toMatchObject({ status: 503 });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test.each([{}, { model: 'x' }, { provider: 'constructor', model: 'x' }, { provider: 'ollama', model: ['x'] }])(
    'lehnt ungültige Auswahlen ohne Request ab: %p', async selection => {
      await expect(generateText('Text', selection)).rejects.toMatchObject({ status: 400 });
      expect(global.fetch).not.toHaveBeenCalled();
    }
  );

  test.each([['anthropic', 'ANTHROPIC_API_KEY'], ['groq', 'GROQ_API_KEY']])(
    'externe %s-Fehlermeldungen mit Credentials gelangen weder in Fehler noch Logs', async (provider, envKey) => {
      const secret = `${provider}-fixture-secret`;
      process.env[envKey] = secret;
      global.fetch.mockRejectedValue(new Error(secret));
      await expect(listModels(provider)).rejects.toEqual({ status: 503, message: 'KI-Dienst nicht erreichbar' });
      expect(JSON.stringify(console.error.mock.calls)).not.toContain(secret);
    }
  );

  test('Groq verwendet die feste Basisadresse, seinen eigenen Key und das ausgewählte Modell', async () => {
    process.env.LLM_BASE_URL = 'https://legacy.example.test/v1';
    process.env.LLM_API_KEY = 'legacy-fixture-secret';
    process.env.OPENAI_API_KEY = 'openai-fixture-secret';
    process.env.ANTHROPIC_API_KEY = 'anthropic-fixture-secret';
    process.env.GROQ_API_KEY = 'groq-fixture-secret';
    process.env.GROQ_MODEL = 'llama-3.3-70b-versatile';
    global.fetch.mockResolvedValueOnce(modelsResponse(['llama-3.3-70b-versatile', 'llama-3.1-8b-instant']))
      .mockResolvedValueOnce(okResponse('  Groq-Zusammenfassung  '));

    await expect(generateText('Nachrichtentext', { provider: 'groq', model: 'llama-3.1-8b-instant' }))
      .resolves.toBe('Groq-Zusammenfassung');
    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(global.fetch.mock.calls[0]).toEqual([
      'https://api.groq.com/openai/v1/models', expect.objectContaining({
        method: 'GET', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer groq-fixture-secret' },
      }),
    ]);
    const [url, options] = global.fetch.mock.calls[1];
    expect(url).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect(options.method).toBe('POST');
    expect(options.headers.Authorization).toBe('Bearer groq-fixture-secret');
    expect(JSON.parse(options.body)).toEqual({
      model: 'llama-3.1-8b-instant', messages: [{ role: 'user', content: 'Nachrichtentext' }],
    });
    for (const secret of ['legacy-fixture-secret', 'openai-fixture-secret', 'anthropic-fixture-secret'])
      expect(JSON.stringify(global.fetch.mock.calls)).not.toContain(secret);
    expect(JSON.stringify(console.error.mock.calls)).not.toContain('groq-fixture-secret');
  });

  test('Groq übernimmt keine fremden Keys, wenn GROQ_API_KEY fehlt', async () => {
    process.env.LLM_API_KEY = 'legacy-fixture-secret';
    process.env.OPENAI_API_KEY = 'openai-fixture-secret';
    process.env.ANTHROPIC_API_KEY = 'anthropic-fixture-secret';
    process.env.LLM_PROVIDER = 'groq';
    expect(getProviders().defaultProvider).toBe('groq');
    expect(getProviders().providers.find(p => p.id === 'groq').configured).toBe(false);
    await expect(generateText('Text')).rejects.toMatchObject({ status: 503 });
    await expect(listModels('groq')).rejects.toMatchObject({ status: 503 });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test('Groq unterstützt einen serverseitigen Standardanbieter und ein konfigurierbares Standardmodell', async () => {
    process.env.LLM_PROVIDER = 'groq';
    process.env.GROQ_API_KEY = 'groq-fixture-secret';
    process.env.GROQ_MODEL = 'openai/gpt-oss-20b';
    global.fetch.mockResolvedValue(okResponse('Standard-Zusammenfassung'));
    await expect(generateText('Text')).resolves.toBe('Standard-Zusammenfassung');
    expect(global.fetch.mock.calls[0][0]).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect(JSON.parse(global.fetch.mock.calls[0][1].body).model).toBe('openai/gpt-oss-20b');
  });

  test('Groq lädt den aktuellen Katalog und liefert nur aktive Zusammenfassungsmodelle ohne zusätzliche Metadaten', async () => {
    process.env.GROQ_API_KEY = 'groq-fixture-secret';
    global.fetch.mockResolvedValue({ ok: true, status: 200, json: async () => ({
      apiKey: 'groq-fixture-secret',
      data: [
        { id: 'vendor/new-chat-model', active: true, apiKey: 'groq-fixture-secret' },
        { id: 'llama-3.3-70b-versatile', display_name: 'Llama 3.3', active: true },
        { id: 'vendor/new-chat-model', active: true },
        { id: 'retired-chat-model', active: false },
        ...['whisper-large-v3', 'distil-whisper-large-v3-en', 'playai-tts', 'canopylabs/orpheus-v1-english',
          'llama-guard-3-8b', 'meta-llama/llama-prompt-guard-2-22m', 'openai/gpt-oss-safeguard-20b'].map(id => ({ id, active: true })),
        null, { id: '' }, { id: ['invalid'] },
      ],
    }) });
    await expect(listModels('groq')).resolves.toEqual({
      provider: 'groq', defaultModel: 'llama-3.3-70b-versatile',
      models: [{ id: 'llama-3.3-70b-versatile', name: 'Llama 3.3' }, { id: 'vendor/new-chat-model', name: 'vendor/new-chat-model' }],
    });
  });

  test.each([[[], null], [['vendor/new-chat-model'], 'vendor/new-chat-model']])(
    'Groq erfindet bei fehlendem Standardmodell keinen Katalog: %j', async (ids, expectedDefault) => {
      process.env.GROQ_API_KEY = 'groq-fixture-secret';
      global.fetch.mockResolvedValue(modelsResponse(ids));
      const result = await listModels('groq');
      expect(result.models.map(model => model.id)).toEqual(ids);
      expect(result.defaultModel).toBe(expectedDefault);
    }
  );

  test.each(['unknown-model', 'whisper-large-v3', 'retired-chat-model'])(
    'Groq lehnt das nicht verfügbare Zusammenfassungsmodell %s vor der Generierung ab', async model => {
      process.env.GROQ_API_KEY = 'groq-fixture-secret';
      global.fetch.mockResolvedValue({ ok: true, status: 200, json: async () => ({ data: [
        { id: 'llama-3.3-70b-versatile' }, { id: 'whisper-large-v3' }, { id: 'retired-chat-model', active: false },
      ] }) });
      await expect(generateText('Text', { provider: 'groq', model })).rejects.toMatchObject({ status: 400 });
      expect(global.fetch).toHaveBeenCalledTimes(1);
      expect(global.fetch.mock.calls[0][1].method).toBe('GET');
    }
  );

  test('Groq meldet eine ungültige Modellliste ohne externe Details', async () => {
    process.env.GROQ_API_KEY = 'groq-fixture-secret';
    global.fetch.mockResolvedValue({ ok: true, status: 200, json: async () => ({ error: 'groq-fixture-secret' }) });
    await expect(listModels('groq')).rejects.toEqual({ status: 503, message: 'KI-Dienst lieferte eine ungültige Modellliste' });
    expect(JSON.stringify(console.error.mock.calls)).not.toContain('groq-fixture-secret');
  });
});
