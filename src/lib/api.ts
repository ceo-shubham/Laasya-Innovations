export interface User {
  id: string;
  loginId: string;
  email: string;
  role: 'owner' | 'teacher' | 'student' | 'parent';
  name: string;
  phone: string;
  linkedStudentId: string | null;
  mustChangePassword?: boolean;
}

export interface LinkedChild {
  id: string;
  name: string;
  rollNo: string;
}

export interface InstituteSettings {
  name: string;
  tagline: string;
  address: string;
  phone: string;
  website: string;
  hours: string;
  upi_id: string;
  brand_color: string;
  logo_data_url: string | null;
  campus_lat?: number;
  campus_lng?: number;
  geofence_radius_m?: number;
  whatsapp_connected: number;
  whatsapp_number?: string;
  active_plan: string;
  billing_cycle: string;
  admin_email?: string;
  resend_api_key?: string;
  has_resend_api_key?: boolean;
  resend_api_key_masked?: string;
  resend_from_email?: string;
  b2_configured?: boolean;
  b2_bucket_name?: string;
  live_registration_enabled?: number;
  live_registration_expires_at?: string | null;
}

export interface LiveRegistrationState {
  enabled: boolean;
  isOpen: boolean;
  expiresAt: string | null;
  daysRemaining: number;
}

export const COURSES_LIST = [
  'MS Office',
  'C-Language',
  'Python',
  'Power BI',
  'MySQL',
  'NumPy',
  'Pandas',
  'Matplotlib',
] as const;

const TOKEN_KEY = 'laasya_auth_token';

export function setAuthToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export function getAuthToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export async function apiFetch<T = unknown>(url: string, options?: RequestInit): Promise<T> {
  const token = getAuthToken();
  const isFormData = typeof FormData !== 'undefined' && options?.body instanceof FormData;
  const headers: Record<string, string> = {
    ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...((options?.headers as Record<string, string>) || {}),
  };

  const res = await fetch(url, {
    credentials: 'include',
    ...options,
    headers,
  });

  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }

  if (!res.ok) {
    if (res.status === 401) {
      setAuthToken(null);
    }
    const errObj = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
    const msg = (errObj.error as string) || `Request failed (${res.status})`;
    const err = new Error(msg) as Error & { status?: number; payload?: unknown };
    err.status = res.status;
    err.payload = data;
    throw err;
  }

  return data as T;
}

export function formatINR(amount: number): string {
  return 'Rs. ' + Number(amount || 0).toLocaleString('en-IN');
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '-';
  const d = new Date(iso.length === 10 ? iso + 'T00:00:00' : iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function localTodayISO(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function applyBrandTheme(color: string | undefined | null): void {
  const valid = color && /^#[0-9a-fA-F]{6}$/.test(color) ? color : '#1E3A5F';
  document.documentElement.style.setProperty('--brand-primary', valid);
  document.documentElement.style.setProperty('--brand-primary-soft', `${valid}14`);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', valid);
  }
}
