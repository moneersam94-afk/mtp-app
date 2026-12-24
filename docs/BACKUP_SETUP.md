# إعداد النسخ الاحتياطي واختبار الاستعادة (المهمة 1.20)

خطوات ينفذها المالك بنفسه. لا يُكتب أي مفتاح أو كلمة سر في ملف داخل المستودع، ولا يُرسل في محادثة. المستودع عام، وسجلات GitHub Actions عامة، لذلك لا تطبع الأدوات أي بيانات أو أرقام.

## كيف يعمل

- **كل يوم 02:17 UTC** (`.github/workflows/backup.yml`): نسخة من قاعدة البيانات (الأدوار والبنية والبيانات) ومن كل ملفات Supabase Storage (إثباتات الصفقات، وثائق KYC، الصور، مرفقات الدعم) في ملف واحد مشفّر بـ age، يُرفع إلى تخزين خارجي عند مزوّد آخر (Backblaze B2 في الخطة). أول نسخة في كل شهر تُحفظ أيضًا في `monthly/` لمدة أطول.
- **الثالث من كل شهر** (`.github/workflows/restore-test.yml`): يُنزّل أحدث نسخة، ويفك تشفيرها بمفتاح الاختبار، ويستعيدها في Supabase محلي مؤقت لا يحمل شيئًا من المستودع، ثم يتحقق: كل جدول يحمل نفس عدد الصفوف التي في النسخة، وفحوص الدفتر والتجريبي والبيت والكازينو التجريبي سليمة، وسلسلة سجل التدقيق غير مكسورة، والملفات موجودة. ويفشل أيضًا إذا كانت أحدث نسخة أقدم من 36 ساعة.
- **عند كل تعديل على أدوات النسخ** يجري اختبار ذاتي كامل على بيانات تجريبية بمفاتيح مؤقتة، بلا أي سر.
- **التشفير لمفتاحين:** مفتاحك الورقي (للطوارئ)، ومفتاح اختبار مستقل محفوظ سرًّا في GitHub (قرارك في 2026-12-22). أي منهما يفك أي نسخة.
- كل شيء متوقف حتى تضبط المتغير `BACKUP_ENABLED` على `true` في الخطوة 6.

## 1. المفتاحان (على جهازك)

ثبّت age:

```powershell
winget install --id FiloSottile.age
```

**مفتاحك أنت** (يفك كل النسخ، لا يوضع على أي خادم):

```powershell
age-keygen -o owner-backup.key
```

السطر `# public key: age1...` هو المفتاح العام، وتحتاجه في الخطوة 5. السطر `AGE-SECRET-KEY-...` هو السر: اطبعه أو اكتبه على ورق، واحفظ نسختين في مكانين آمنين بعيدًا عن ورقة عبارة المحفظة، ونسخة على ذاكرة USB غير متصلة. ثم احذف الملف من الجهاز.

**مفتاح الاختبار** (يوضع في GitHub فقط):

```powershell
age-keygen -o restore-test.key
```

انسخ المفتاح العام منه أيضًا. محتوى الملف كله يلصق في السر `RESTORE_TEST_AGE_KEY` في الخطوة 5، ثم احذف الملف.

تنبيه: من يصل إلى أسرار GitHub يستطيع فك النسخ بمفتاح الاختبار. لذلك: تحقق بخطوتين على حساب GitHub إلزامي، ولا يُضاف أي متعاون بصلاحية إدارة.

## 2. التخزين الخارجي (Backblaze B2)

يحتاج موافقتك على الحساب والتكلفة (حوالي $6.95 لكل TB شهريًا).

1. **Buckets → Create a Bucket:** خاص (Private)، وفعّل **Object Lock** عند الإنشاء (لا يمكن تفعيله لاحقًا). Default retention: وضع Governance مدة 30 يومًا. بهذا لا يستطيع أحد حذف نسخة قبل 30 يومًا، حتى لو سُرق مفتاح.
2. **Lifecycle Settings** (Custom): `daily/` تُحذف بعد 35 يومًا، و`monthly/` بعد 400 يوم.
3. **Application Keys → Add a New Application Key** مرتين، كل واحد مقيد بهذا الـ bucket فقط:
   - مفتاح الكتابة: Type of Access = **Write Only**. يذهب إلى `BACKUP_WRITE_KEY_ID` و`BACKUP_WRITE_KEY`.
   - مفتاح القراءة: Type of Access = **Read Only**. يذهب إلى `BACKUP_READ_KEY_ID` و`BACKUP_READ_KEY`.
4. من صفحة الـ bucket انسخ **Endpoint** (مثل `https://s3.eu-central-003.backblazeb2.com`). المنطقة هي الجزء بعد `s3.` (مثل `eu-central-003`).

## 3. Supabase

1. **Connect → Session pooler**: انسخ رابط الاتصال وضع فيه كلمة سر قاعدة البيانات. هذا هو `BACKUP_DB_URL` (الـ pooler لأن خوادم GitHub لا تصل للاتصال المباشر عبر IPv6).
2. **Project Settings → Storage → S3 Connection**: فعّله إن لم يكن مفعّلًا، وانسخ **Endpoint** و**Region**، ثم **New access key**. هذا المفتاح يقرأ ويكتب كل الملفات متجاوزًا RLS، فلا يوضع إلا في سر GitHub.

## 4. GitHub: البيئة `backups`

**Settings → Environments → New environment** باسم `backups`. في **Deployment branches and tags** اختر **Selected branches** وأضف `main` فقط. بهذا لا تُعطى الأسرار لأي فرع آخر.

## 5. الأسرار والمتغيرات

في البيئة `backups` → **Environment secrets** (تلصقها أنت):

| الاسم | القيمة |
|---|---|
| `BACKUP_DB_URL` | رابط Session pooler من الخطوة 3 |
| `STORAGE_S3_ACCESS_KEY_ID` و`STORAGE_S3_SECRET_ACCESS_KEY` | مفتاح Storage من الخطوة 3 |
| `BACKUP_WRITE_KEY_ID` و`BACKUP_WRITE_KEY` | مفتاح الكتابة في B2 |
| `BACKUP_READ_KEY_ID` و`BACKUP_READ_KEY` | مفتاح القراءة في B2 |
| `RESTORE_TEST_AGE_KEY` | محتوى `restore-test.key` كاملًا |
| `BACKUP_HEARTBEAT_URL` (اختياري) | رابط نبضة يومية في Better Stack، مهلة ساعتين |
| `RESTORE_TEST_HEARTBEAT_URL` (اختياري) | رابط نبضة شهرية |

في البيئة `backups` → **Environment variables** (ليست سرية):

| الاسم | القيمة |
|---|---|
| `BACKUP_AGE_RECIPIENTS` | المفتاحان العامان `age1...` بينهما مسافة |
| `BACKUP_BUCKET` | اسم الـ bucket |
| `BACKUP_S3_ENDPOINT` و`BACKUP_S3_REGION` | من الخطوة 2 |
| `STORAGE_S3_ENDPOINT` و`STORAGE_S3_REGION` | من الخطوة 3 |
| `SUPABASE_URL` | رابط المشروع `https://<ref>.supabase.co` |
| `SUPABASE_PUBLISHABLE_KEY` | المفتاح العام `sb_publishable_...` (Settings → API Keys). يقرأ به اختبار الاستعادة إصدارَي Auth وStorage في Supabase المستضاف ليشغّل القاعدة المؤقتة عليهما |

## 6. التشغيل

1. **Settings → Secrets and variables → Actions → Variables** (على مستوى المستودع، لا البيئة، لأن GitHub يقرأه قبل فتح البيئة): `BACKUP_ENABLED` = `true`.
2. **Actions → Backup → Run workflow**. يجب أن ينجح، وفي B2 يظهر ملف في `daily/`.
3. **Actions → Restore test → Run workflow**. يجب أن ينجح خلال دقائق.
4. **تجربة يدوية مرة واحدة على جهازك** بمفتاحك الورقي، لتتأكد أنه يفك فعلًا (نزّل الملف من B2 أولًا):

   ```powershell
   age -d -i owner-backup.key -o backup.tar.gz 2026-12-23T021700Z.tar.gz.age
   ```

   إذا ظهر الملف `backup.tar.gz` فالمفتاح سليم. احذف الملفين بعدها.

## تنبيهات

- **فشل أي تشغيل** يصل بريدًا من GitHub، وانقطاع النبضة يصل تنبيهًا من Better Stack.
- **GitHub يوقف الجداول الزمنية** في المستودع الذي لا نشاط فيه 60 يومًا. النبضة تكشف ذلك. أعد تفعيلها من صفحة الـ workflow.
- **قبل الإطلاق:** نشغّلها أولًا على staging للتجربة، ثم نستبدل القيم بقيم الإنتاج. والاستعادة الكاملة كتجربة على staging مطلوبة في قائمة ما قبل الإطلاق (`docs/RUNBOOK.md`، "الاستعادة من نسخة").
- **ما لا تحمله النسخة:** أسرار Vault وأسرار Edge Functions وسجل الترحيلات وسجل تشغيل المهام المجدولة. المهام نفسها محفوظة في `cron.sql` داخل النسخة. خطوات الاستعادة في `docs/RUNBOOK.md` تعيدها.
- **تحديث Supabase CLI:** إذا فشل اختبار الاستعادة بخطأ `column ... does not exist` في جدول من `auth` أو `storage`، فالخدمة المستضافة أحدث من نسخة CLI. حدّث `supabase` في `package.json`.
