import api from './api';

const STORAGE_KEY = 'newscenter_llm_selection';

// Store only the public selection. Credentials never enter the frontend.
export function getLlmSelection() {
  try {
    const selection = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (typeof selection?.provider !== 'string' || !selection.provider ||
        typeof selection?.model !== 'string' || !selection.model) return null;
    return { provider: selection.provider, model: selection.model };
  } catch { return null; }
}

export function setLlmSelection({ provider, model }) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ provider, model }));
}

export async function getLlmProviders() {
  return (await api.get('/llm/providers')).data;
}

export async function getLlmModels(provider) {
  return (await api.get('/llm/models', { params: { provider } })).data;
}
