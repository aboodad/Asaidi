function required(name: string, value: string | undefined): string {
  if (!value) throw new Error(`متغير البيئة ${name} غير مضبوط`);
  return value;
}

export const env = {
  supabaseUrl: required('VITE_SUPABASE_URL', import.meta.env.VITE_SUPABASE_URL),
  supabaseKey: required('VITE_SUPABASE_PUBLISHABLE_KEY', import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY),
  loginDomain: import.meta.env.VITE_LOGIN_DOMAIN ?? 'alsaide.local',
} as const;
