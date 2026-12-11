export type Role = 'administracion' | 'recepcion' | 'gerencia' | 'auxiliar';
export type Staff = { id: string; email: string; display_name: string; role: Role };

const base = import.meta.env.VITE_API_BASE || (import.meta.env.PROD
  ? 'https://api.srv1298580.hstgr.cloud/api'
  : '/api');

export async function request<T>(token: string | null, path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (options.body && !(options.body instanceof FormData)) headers.set('Content-Type', 'application/json');
  const response = await fetch(`${base}${path}`, { ...options, headers });
  if (!response.ok) {
    const detail = await response.json().catch(() => ({})) as {error?:string};
    throw new Error(detail.error || `Error ${response.status}`);
  }
  return response.json() as Promise<T>;
}

export function client(token: string) {
  return {
    get: <T,>(path: string) => request<T>(token, path),
    post: <T,>(path: string, body: unknown) => request<T>(token, path, { method: 'POST', body: JSON.stringify(body) }),
    put: <T,>(path: string, body: unknown) => request<T>(token, path, { method: 'PUT', body: JSON.stringify(body) }),
    patch: <T,>(path: string, body: unknown) => request<T>(token, path, { method: 'PATCH', body: JSON.stringify(body) }),
    upload: <T,>(path: string, file: File) => {
      const form = new FormData();
      form.append('file', file);
      return request<T>(token, path, { method: 'POST', body: form });
    },
    file: async (path: string) => {
      const response = await fetch(`${base}${path}`, { headers: { Authorization: `Bearer ${token}` } });
      if (!response.ok) throw new Error('No se pudo abrir el resultado');
      return response.blob();
    }
  };
}

export type Api = ReturnType<typeof client>;

