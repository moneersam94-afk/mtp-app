# إعداد تسجيل الدخول (المهمة 1.1)

خطوات ينفذها المالك بنفسه، لأنها تخص حساباته ومفاتيحه. لا يُكتب أي سر في المستودع ولا يُرسل في المحادثة.

Supabase لا ينقل إعدادات تسجيل الدخول من `supabase/config.toml` إلى المشاريع المستضافة؛ يطبّق الـ migrations فقط. لذلك تُضبط هذه القيم يدوياً في لوحة كل مشروع (staging الآن، وproduction لاحقاً). `config.toml` يحمل نفس القيم للنسخة المحلية وCI.

## 1. لوحة Supabase لمشروع mtp-staging

**Authentication → Sign In / Providers → Email**

- Email: مفعّل.
- Confirm email: يبقى مفعّلاً.
- Email OTP Expiration: `600` ثانية (10 دقائق، معتمد).
- Email OTP Length: `6`.

**Authentication → Emails → Templates**

في القالبين **Confirm signup** و**Magic Link**:

- Subject: `رمز الدخول | Sign-in code`
- Body: محتوى الملف `supabase/templates/sign-in-code.html` كما هو.

القالبان يحملان الرمز `{{ .Token }}` ولا يحملان رابطاً. الحساب الجديد يستلم الأول، والقديم يستلم الثاني.

**Authentication → Rate Limits**

- الفاصل بين رمزين لنفس البريد: `60` ثانية (معتمد).
- باقي الحدود: تبقى على قيم Supabase الافتراضية حتى نتفق على ترجمة «5 محاولات كل 15 دقيقة». Supabase يعدّ المحاولات لكل عنوان IP كل 5 دقائق، لا لكل حساب.

**Authentication → Multi-Factor**

- TOTP (App Authenticator): مفعّل للتسجيل والتحقق.
- Maximum number of factors: `2` (هاتف وجهاز احتياطي، معتمد).

**Authentication → URL Configuration**

- Site URL: `http://localhost:3000` حتى يوجد النطاق.

## 2. مفتاح Google (مجاني)

1. افتح [Google Cloud Console](https://console.cloud.google.com/) بحسابك، وأنشئ مشروعاً باسم مؤقت.
2. **Google Auth Platform → Branding**: اسم التطبيق مؤقت (لا شعار ولا اسم نهائي حتى يتقرر). نوع الجمهور **External**. الحالة **Testing**، وأضف بريدك في **Test users**.
3. **Clients → Create client → Web application**:
   - Authorized JavaScript origins: `http://localhost:3000` و`http://localhost`.
   - Authorized redirect URIs: اتركها فارغة. الدخول لا يغادر الموقع، فلا تحويل.
4. انسخ **Client ID**. هو عام بطبيعته ويظهر لكل زائر.
5. **Client secret** سرّي: لا تشاركه، ولا تكتبه في أي ملف.
6. في Supabase: **Authentication → Sign In / Providers → Google**، فعّله والصق Client ID والسر بنفسك. يبقى **Skip nonce check** مطفأً.

عند شراء النطاق نضيف عنوانه إلى Authorized JavaScript origins، وننشر صفحة الخصوصية والشروط قبل نشر اسم التطبيق وشعاره في Google.

## 3. تشغيل التطبيق على حاسوبك مع staging

أنشئ الملف `.env.local` (لا يُرفع إلى GitHub):

```
APP_ENV=local
NEXT_PUBLIC_SUPABASE_URL=https://xelwgkzxtifgjttfuglg.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<المفتاح العام من Project Settings → API Keys، يبدأ بـ sb_publishable_>
NEXT_PUBLIC_GOOGLE_CLIENT_ID=<Client ID من الخطوة 2>
```

ثم:

```powershell
pnpm build
```

```powershell
pnpm start --hostname localhost --port 3000
```

افتح `http://localhost:3000`.

بريد Supabase المجاني يرسل الرموز فقط لأعضاء فريق المؤسسة في Supabase، وبعدد قليل في الساعة. يكفي للتجربة ببريدك، لا لمختبرين من الخارج. Resend يأتي مع النطاق.

## 4. تعيينك مالكاً (مرة واحدة)

1. ادخل ببريدك من `http://localhost:3000`.
2. من **الحساب ← الإعدادات** فعّل التحقق الثنائي بتطبيق المصادقة. يُفضّل إضافة جهاز احتياطي.
3. في Supabase افتح **SQL Editor** ونفّذ، بعد وضع بريدك مكان `YOUR_EMAIL`:

```sql
select private.bootstrap_owner(
  (select id from auth.users where email = 'YOUR_EMAIL'),
  'Platform owner, set after task 1.1'
);
```

4. تحقق:

```sql
select user_id, role_key, granted_at from public.user_roles;
```

الأمر يرفض التنفيذ مرة ثانية. أي مالك آخر يُضاف لاحقاً من لوحة الأدمن. التعيين يُكتب في سجل التدقيق.
