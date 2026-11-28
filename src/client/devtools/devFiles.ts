/** A dev server route of named JSON files (`server/devtools/jsonFiles.ts`, same origin). */
async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init)
  const body: { error?: string } | undefined = await response.json().catch((): undefined => undefined)
  if (!response.ok) throw new Error(body?.error ?? `${response.status} ${response.statusText}`)
  return body as T
}

export interface FilesApi<T> {
  /** The saved files' names, alphabetically. */
  list(): Promise<string[]>
  load(name: string): Promise<T>
  /** Save under a name (replacing the file of that name); resolves to it as saved (sanitized). */
  save(name: string, value: T): Promise<T>
}

export const filesApi = <T>(route: string): FilesApi<T> => ({
  list: () => request<string[]>(route),
  load: name => request<T>(`${route}/${encodeURIComponent(name)}`),
  save: (name, value) => request<T>(`${route}/${encodeURIComponent(name)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(value),
  }),
})
