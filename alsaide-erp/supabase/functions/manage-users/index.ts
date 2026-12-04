import { createClient } from 'npm:@supabase/supabase-js@2';

const EMAIL_DOMAIN = 'alsaide.local';
const USERNAME_RE = /^[a-z0-9_.]{2,32}$/;
const MIN_PASSWORD = 8;
const ROLES = ['sysadmin', 'partner', 'accountant', 'storekeeper', 'cashier', 'auditor'];
/** Marker added to the caller's permissions when the caller is the developer (sysadmin) account itself. */
const SYSADMIN = '__sysadmin';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const url = Deno.env.get('SUPABASE_URL')!;
const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const admin = createClient(url, serviceKey, { auth: { persistSession: false } });

async function callerPermissions(authHeader: string): Promise<Set<string>> {
  const client = createClient(url, anonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false },
  });
  const limit = await client.rpc('edge_rate_limit', { p_bucket: 'manage_users' });
  if (limit.error) throw new HttpError(429, limit.error.message);
  const { data, error } = await client.rpc('my_permissions');
  if (error) throw new HttpError(401, 'جلسة غير صالحة');
  const perms = new Set((data ?? []) as string[]);
  const sys = await client.rpc('i_am_sysadmin');
  if (sys.data === true) perms.add(SYSADMIN);
  return perms;
}

async function targetRole(userId: string): Promise<string | null> {
  const { data } = await admin.from('profiles').select('role_key').eq('id', userId).maybeSingle();
  return data?.role_key ?? null;
}

function assertPassword(password: unknown): string {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD || password.length > 72) {
    throw new HttpError(400, `كلمة المرور يجب أن تكون بين ${MIN_PASSWORD} و72 حرفًا`);
  }
  return password;
}

async function createUser(body: Record<string, unknown>, perms: Set<string>) {
  const username = String(body.username ?? '').trim().toLowerCase();
  const fullName = String(body.full_name ?? '').trim().slice(0, 80);
  const role = String(body.role_key ?? '');
  if (!USERNAME_RE.test(username)) throw new HttpError(400, 'اسم المستخدم: حروف إنجليزية صغيرة وأرقام فقط (2-32)');
  if (!fullName) throw new HttpError(400, 'الاسم الكامل مطلوب');
  if (!ROLES.includes(role)) throw new HttpError(400, 'دور غير صحيح');
  if (role === 'sysadmin' && !perms.has(SYSADMIN)) throw new HttpError(403, 'دور مدير النظام لشركة التطوير فقط');
  const password = assertPassword(body.password);

  const { data, error } = await admin.auth.admin.createUser({
    email: `${username}@${EMAIL_DOMAIN}`,
    password,
    email_confirm: true,
    app_metadata: { username, role_key: role, active: true },
    user_metadata: { full_name: fullName },
  });
  if (error) throw new HttpError(400, error.message.includes('already') ? 'اسم المستخدم مستخدم مسبقًا' : error.message);
  if (role === 'sysadmin') {
    await admin.from('profiles').update({ role_key: 'sysadmin' }).eq('id', data.user.id);
  }
  return { id: data.user.id };
}

async function setPassword(body: Record<string, unknown>, perms: Set<string>) {
  const userId = String(body.user_id ?? '');
  if (!/^[0-9a-f-]{36}$/.test(userId)) throw new HttpError(400, 'مستخدم غير صحيح');
  if ((await targetRole(userId)) === 'sysadmin' && !perms.has(SYSADMIN)) {
    // Same answer as a missing user: the developer account is not revealed.
    throw new HttpError(400, 'مستخدم غير صحيح');
  }
  const { error } = await admin.auth.admin.updateUserById(userId, { password: assertPassword(body.password) });
  if (error) throw new HttpError(400, error.message);
  await admin.auth.admin.signOut(userId).catch(() => undefined);
  return { ok: true };
}

const actions: Record<string, (b: Record<string, unknown>, p: Set<string>) => Promise<unknown>> = {
  create: createUser,
  set_password: setPassword,
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed' });
  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) throw new HttpError(401, 'غير مصرح');
    const raw = await req.text();
    if (raw.length > 4096) throw new HttpError(413, 'الطلب كبير جدًا');
    const body = JSON.parse(raw || '{}') as Record<string, unknown>;
    const perms = await callerPermissions(authHeader);
    if (!perms.has('users.manage')) throw new HttpError(403, 'ليس لديك صلاحية إدارة المستخدمين');
    const action = actions[String(body.action)];
    if (!action) throw new HttpError(400, 'إجراء غير معروف');
    return json(200, await action(body, perms));
  } catch (e) {
    if (e instanceof HttpError) return json(e.status, { error: e.message });
    if (e instanceof SyntaxError) return json(400, { error: 'JSON غير صالح' });
    console.error(e);
    return json(500, { error: 'خطأ داخلي' });
  }
});
