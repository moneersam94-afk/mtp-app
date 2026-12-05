# إعداد مفتاح توقيع إشارات الأجهزة (المهمة 1.9d)

الخادم يوقّع ما رآه من المتصفح (معرّف الجهاز، البصمة، عنوان IP، الدولة) بمفتاح سرّي، وقاعدة البيانات لا تسجّل إلا ما يحمل توقيعاً صحيحاً. لذلك يجب أن يكون **المفتاح نفسه** في مكانين لكل بيئة:

| المكان | الاسم |
|---|---|
| Vercel (متغيّر بيئة) | `DEVICE_SIGNING_SECRET` |
| Supabase Vault | `device_signing_key` |

- مفتاح **مختلف** لكل بيئة (staging وproduction). لا تستعمل مفتاحاً واحداً لهما.
- من دون المفتاح لا يُسجَّل أي شيء، ولا يتعطل شيء آخر: الدخول والصفحات تعمل كالمعتاد.
- لا يُحفظ المفتاح في الملفات ولا في git ولا في المحادثات.

## 1. أنشئ المفتاح على جهازك

في PowerShell (مولّد أرقام عشوائية آمن):

```powershell
$b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); -join ($b | ForEach-Object { $_.ToString('x2') })
```

الناتج 64 خانة (0-9 وa-f). انسخه لتضعه في الخطوتين التاليتين.

## 2. ضعه في Supabase Vault

في مشروع البيئة على Supabase: **SQL Editor**، ثم شغّل (بعد وضع المفتاح مكان النص):

```sql
select vault.create_secret('ضع-المفتاح-هنا', 'device_signing_key');
```

أو من الواجهة: **Project Settings ← Vault ← Add new secret** بالاسم `device_signing_key`.

## 3. ضعه في Vercel

**Project ← Settings ← Environment Variables**:
- الاسم: `DEVICE_SIGNING_SECRET`
- القيمة: المفتاح نفسه
- البيئة: البيئة المطابقة فقط (Preview لـ staging، Production للإنتاج)، وفعّل **Sensitive**.

ثم أعد النشر. التطبيق يرفض البدء على staging أو production إذا كان المتغيّر ناقصاً أو غير صالح، فلن يُنسى.

## تغيير المفتاح (أو إذا تسرّب)

1. أنشئ مفتاحاً جديداً (الخطوة 1).
2. حدّثه في Vault:
   ```sql
   select vault.update_secret(
     (select id from vault.decrypted_secrets where name = 'device_signing_key'),
     'ضع-المفتاح-الجديد-هنا');
   ```
3. حدّثه في Vercel وأعد النشر.

بين الخطوتين 2 و3 تُرفض بعض الإشارات لدقائق، ولا ضرر في ذلك.

**ما يستطيعه من يحصل على المفتاح:** أن يسجّل عنواناً أو دولة غير صحيحة، لكن لحسابه هو فقط، لأن قاعدة البيانات تربط كل إشارة بجلسة الحساب الذي أرسلها. لا يصل بالمفتاح إلى أي مال أو بيانات. ومع ذلك غيّره فوراً إن تسرّب.
