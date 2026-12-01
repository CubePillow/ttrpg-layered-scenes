/** Where the picture models run: the Kaggle GPU session, or this computer (backend/local_models.py). */
export type ModelMode = 'kaggle' | 'local'

export type ModelModeState = {
  mode: ModelMode
  local: { modelsDir: string; drawModel: boolean; gpu: string | null; vramGb: number | null; loaded: string[] }
}

async function request(method: 'GET' | 'POST', body?: { mode: ModelMode }) {
  const response = await fetch('/api/models/mode', {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  if (!response.ok) throw new Error(`The model mode could not be read (${response.status})`)
  const state: ModelModeState = await response.json()
  return state
}

export const getModelMode = () => request('GET')
export const setModelMode = (mode: ModelMode) => request('POST', { mode })
