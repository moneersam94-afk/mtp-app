# إعداد مفاتيح المرور (1.9f)

تستخدم King4Trade واجهة Passkeys الأصلية في Supabase Auth، وهي تجريبية. الاعتماد `@supabase/supabase-js` مثبت عند `2.119.1` و`@supabase/ssr` عند `0.12.7` (بما في ذلك Auth SDK في lockfile). كل طلب تجريبي معزول في `src/lib/auth/passkeys.ts`. لا توجد مفاتيح سرية إضافية في التطبيق، ولا نخزن المفتاح الخاص أو البصمة أو رمز الجهاز.

## النطاق وبيئات التشغيل

| البيئة | RP ID | Origin المسموح | تفعيل التطبيق |
| --- | --- | --- | --- |
| محلي وCI مع Supabase محلي | `localhost` | `http://localhost:3000` و`http://localhost:3100` | تلقائي، ويمكن إيقافه بـ`PASSKEYS_ENABLED=false` |
| staging الحالي، على النطاق الرئيسي المعتمد | `king4trade.com` | `https://king4trade.com` | `PASSKEYS_ENABLED=true` بعد اجتياز الفحوصات والإعداد |
| production مستقبلاً | `king4trade.com` | `https://king4trade.com` | بعد نقل الاعتمادات أو إعادة التسجيل وفق خطة ترحيل مستقلة |

وافق المالك في 2026-12-19 على النطاق الرئيسي؛ تحقق موصل Vercel من أن `www.king4trade.com` يعيد التوجيه إلى النطاق الرئيسي (308)، وأن `mtp-app-jade.vercel.app` اسم بديل مؤكد. تبقى طرق الدخول المعتادة متاحة على الاسم البديل ومع Supabase المستضاف أثناء تشغيل الواجهة على localhost. لا يُقبل wildcard ولا `www` كـ Origin لأن التطبيق النهائي يعمل على النطاق الرئيسي.

مفتاح المرور مرتبط بالنطاق وبحساب Auth في مشروع Supabase. تغيير RP ID يبطل الاعتمادات السابقة. عند إنشاء مشروع production جديد يجب التحقق من ترحيل سجلات Auth أو طلب تسجيل جديد من المستخدمين، حتى إذا بقي اسم النطاق نفسه.

## تفعيل staging بعد CI

1. دمج الفرع بعد مراجعة نتائج CI وتنسيق النشر مع 1.10c. تأكد من تطبيق الترحيل `20270118100000_passkeys.sql` على قاعدة staging. يضيف ثلاثة أحداث أمنية مقفلة وtrigger على `auth.webauthn_credentials`، ولا يعيد إشعار الاعتمادات السابقة.
2. أعد نشر عامل `notification-email` من المراجعة المدمجة، لأن Edge Function تحزم كتالوج الأحداث وملفات ترجمتها وقت النشر. تحقق من العامل قبل السماح بإنشاء أي مفاتيح. إذا كان 1.10c قد دُمج، حافظ على نسخته وإعداداته عند نشر العمال.
3. في مشروع Supabase `mtp-staging` افتح Authentication → Passkeys. اضبط Relying Party Display Name = `King4Trade`، وRP ID = `king4trade.com`، وRP Origins = `https://king4trade.com`. فعّل Passkey authentication. اترك TOTP وTurnstile والإعدادات الأخرى الحالية مفعّلة.
4. اضبط `PASSKEYS_ENABLED=true` في بيئة Vercel التي تخدم `king4trade.com` ثم انشر البناء الموافق. لا يكفي ضبط أحد الجانبين فقط. راجع إعدادات Vercel وSupabase الحالية قبل التنفيذ، ولا تطبّق المتغير على أي نسخة غير مخصصة لهذا المشروع.
5. تحقق على النطاق الأساسي بحساب اختبار مصرح به، وسجّل مفتاحًا ثم غيّر اسمه. سجّل الخروج وادخل بالمفتاح، وأكمل TOTP إذا كان مشمولًا في الحساب. احذف المفتاح، وتأكد من فشل استخدامه بعد ذلك ومن استمرار كلمة المرور والرمز أو Google. تحقق من الرسائل الثلاث في مركز الإشعارات وصندوق الصادر والبريد وفق العامل الحالي.
6. تحقق من عدم ظهور زر Passkeys على `mtp-app-jade.vercel.app` ومن أن التحويل على `www` يعمل كما قبل.

لتعطيل الميزة عند خلل في SDK، استخدم `PASSKEYS_ENABLED=false` وانشر البناء، وعطّل Passkey authentication في إعدادات Auth. تبقى طرق الدخول الأخرى، ويمكن إعادة التفعيل بنفس RP ID.

## الضمانات الأمنية ومسارات الجلسة

- Supabase Auth يصدر التحديات ويتحقق من توقيع WebAuthn ومن RP ID وOrigin؛ Turnstile ينتقل من نموذج الدخول إلى طلب التحدي. تسجيل الدخول المنشئ للجلسة يدخل عبر نفس عميل Supabase SSR ومسار إحالة المستخدم واستكمال بيانات الحساب.
- Passkeys طريقة دخول أولى (AAL1). إذا كان للمستخدم TOTP مؤكد، تطلب البنية الحالية الخطوة الثانية وتحمي الصفحات حتى AAL2. السحب وتغيير عنوانه والإدارة تستمر وفق شروط TOTP الموجودة. Supabase Auth الحديث يفرض مستوى الجلسة عند تسجيل مفتاح أو حذفه لمن لديه عامل ثانٍ.
- لا توجد واجهة لإنشاء حساب باستخدام مفتاح المرور وحده. تسجيل مفتاح يتطلب حساب Auth قائمًا ومؤكدًا، وتظل طريقة الدخول الأصلية متاحة. حماية إزالة Google الوحيدة تبقى سارية.
- الترحيل يرسل الأحداث `security.passkey_registered`, `security.passkey_renamed`, `security.passkey_deleted` في معاملة تغيير الاعتماد نفسه، بما في ذلك الاستدعاءات المباشرة إلى API. لا يولد تسجيل الدخول أو تحديث عداد التوقيع إشعار تغيير، ولا تحتوي الرسالة على اسم المفتاح أو بيانات الاعتماد. يسلّم عامل البريد الحالي النص من ملفات الترجمة.

## المراجع الرسمية

- [Supabase Passkey authentication](https://supabase.com/docs/guides/auth/passkeys)
- [JavaScript Auth Passkey API](https://supabase.com/docs/reference/javascript/auth-passkey)
- [Supabase Auth changelog](https://github.com/supabase/auth/blob/master/CHANGELOG.md)
- [W3C Web Authentication](https://www.w3.org/TR/webauthn-3/)
