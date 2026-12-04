interface ErrorLike {
  message?: string;
  code?: string;
  status?: number;
}

const KNOWN: Array<[test: (e: ErrorLike) => boolean, message: string]> = [
  [(e) => e.message?.includes('RATE_LIMITED') ?? false, 'عدد الطلبات كبير، انتظر قليلًا ثم حاول مجددًا'],
  [(e) => e.status === 429, 'عدد الطلبات كبير، انتظر قليلًا ثم حاول مجددًا'],
  [(e) => e.message === 'Invalid login credentials', 'اسم المستخدم أو كلمة المرور غير صحيحة'],
  [(e) => /failed to fetch|load failed|networkerror/i.test(e.message ?? ''), 'تعذر الاتصال بالخادم، تحقق من الإنترنت'],
  [(e) => e.code === '42501' && !(e.message ?? '').match(/[؀-ۿ]/), 'ليس لديك صلاحية لهذا الإجراء'],
  [(e) => e.code === '23505', 'القيمة مستخدمة مسبقًا (مكررة)'],
];

/** Converts any thrown value into a short Arabic message safe to show the user. */
export function toMessage(error: unknown): string {
  const e = (error ?? {}) as ErrorLike;
  const known = KNOWN.find(([test]) => test(e));
  if (known) return known[1];
  const msg = e.message ?? '';
  return /[؀-ۿ]/.test(msg) ? msg.replace(/^RATE_LIMITED:\s*/, '') : 'حدث خطأ غير متوقع';
}
