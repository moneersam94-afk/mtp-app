# إعداد بيئة الإنتاج

خطوات ينفذها المالك بنفسه في اللوحات، بالترتيب، بإرشاد Claude خطوة خطوة. الخطة المعتمدة (2026-12-22، "اعتمد الكل") في ملف خطة بيئة الإنتاج في مجلد ملاحظات الجلسات.

## القواعد

- **لا شيء يُدفع ولا حساب يُنشأ إلا بموافقة المالك بندًا بندًا.** البنود التي تكلّف مالًا معلَّمة بـ 💲 في هذا الملف.
- **كل قيمة في الإنتاج جديدة.** لا يُنسخ من staging أي سر أو مفتاح أو رمز أو عبارة.
- **المالك يلصق الأسرار بنفسه** في اللوحات. لا تُكتب في المستودع ولا في المحادثة ولا في سجلات GitHub Actions.
- `service_role` لا يغادر Supabase: لا يوضع في Vercel ولا في GitHub.
- لا يُربط موصل Claude بقاعدة الإنتاج (Q11). المالك يشغّل استعلامات القراءة ويشارك النتيجة.
- الترحيلات تُكتب دائمًا متوافقة مع الكود السابق (إضافة أولًا ثم إزالة في إصدار لاحق)، لأن Supabase وVercel ينشران من نفس الفرع في وقت واحد، فقد يعمل الكود الجديد دقائق على القاعدة القديمة أو العكس.

## البيئات

| البيئة | النطاق | قاعدة البيانات | فرع النشر | المال |
|---|---|---|---|---|
| local / CI | localhost | Supabase محلي | — | لا |
| staging | الآن `king4trade.com`، وبعد الانتقال `staging.king4trade.com` | `mtp-staging` | `staging` (يحرّكه CI بعد كل دمج في `main`) | لا مال حقيقي أبدًا |
| production | قبل الانتقال عنوان مخفي، وبعده `king4trade.com` و`www` | `mtp-prod` (جديد) | `production` (يحرّكه الإصدار اليدوي فقط) | نعم، بعد بوابات المال |

## الترتيب

| الخطوة | ما يحدث | التكلفة |
|---|---|---|
| 1 | الحسابات ومفاتيح الأمان (يتولاها المالك) | حسب اختياره |
| 2 | قواعد الفروع والوسوم في GitHub | مجاني |
| 3 | Vercel Pro ونقل المشروع وبيئة staging | 💲 $20 شهريًا |
| 4 | مشروع Supabase للإنتاج وإعداد الدخول | 💲 $25 شهريًا، ثم حوالي $130 من أول مال حقيقي |
| 5 | مفاتيح الأطراف الثالثة للإنتاج | 💲 Resend Pro $20 شهريًا؛ الباقي مجاني |
| 6 | الأسرار في Vercel وأسرار الدوال وVault | مجاني |
| 7 | أول إصدار `v0.1.0` وتعيين المالك والفحوص | مجاني |
| 8 | النسخ الاحتياطي (`docs/BACKUP_SETUP.md`) | 💲 حوالي $0 بحجمنا الحالي |
| 9 | المراقبة وصفحة الحالة | 💲 نطاق منفصل لصفحة الحالة (سنوي) |
| 10 | الانتقال إلى النطاق الرئيسي وCloudflare Access | مجاني |

بعدها بوابات المال وقبول الإطلاق (القسمان 3.9 و3.10 في الخطة). لا يُفتح أي مال حقيقي قبلهما.

---

## 1. الحسابات ومفاتيح الأمان

القرار (Q10): حسابات الإنتاج باسم الشركة، أو ببريد مخصص للمنصة على نطاق منفصل، من البداية.

قرار المالك (2026-12-23): أمان الحسابات (مدير كلمات المرور، ومفاتيح الأمان أو التحقق الثنائي) يتولاه المالك بنفسه. البنود أدناه مرجع فقط، ولا تُطرح عليه مرة أخرى.

1. بريد إداري للحسابات على نطاق غير `king4trade.com`، حتى لا يُغلق الوصول إليها إذا تعطّل النطاق.
2. مدير كلمات مرور. كل حساب بكلمة مرور فريدة.
3. 💲 مفتاحا أمان (أساسي واحتياطي). يُسجَّلان على كل حساب يدعمها، وإلا تطبيق تحقق:
   GitHub، Supabase، Vercel، Cloudflare، Namecheap، Resend، Google، Reown، مزوّدا RPC، Backblaze، Better Stack.
4. قائمة تأكيد: لكل حساب اسمه، وبريده، ونوع التحقق الثنائي، ومكان رموز الاسترداد.

## 2. قواعد GitHub

**Settings → Rules → Rulesets → New branch ruleset**

| الاسم | الفروع | القواعد |
|---|---|---|
| `main` | `main` | Restrict deletions؛ Block force pushes؛ Require a pull request before merging؛ Require status checks to pass: `Format, lint, types, unit tests, build` و`End-to-end tests` و`Database tests` و`Leaked secrets` |
| `deploy-branches` | `staging`، `production` | Restrict deletions؛ Block force pushes |

**New tag ruleset**

| الاسم | الوسوم | القواعد |
|---|---|---|
| `release-tags` | `v*` | Restrict deletions؛ Restrict updates؛ Block force pushes |

يبقى الوسم ثابتًا بعد إنشائه، فما يُختبر على staging هو نفسه ما يُنشر.

منع الدفع اليدوي إلى `staging` و`production` (السماح لـ GitHub Actions وحده) نفحص إمكانه في لوحة GitHub عند هذه الخطوة. إن لم يمكن، تكفي القاعدتان أعلاه، لأن الإصدار نفسه يرفض أي مشغّل غير المالك.

## 3. Vercel 💲

القرار (Q5): فريق Pro واحد، ومشروع واحد. الإنتاج على فرع `production`، وstaging بيئة مخصصة.

الترتيب مهم: لو تغيّر فرع الإنتاج قبل نقل النطاق إلى بيئة staging، لصار `king4trade.com` يعرض نشر الإنتاج الفارغ.

1. 💲 أنشئ فريقًا باسم الشركة على خطة Pro، وانقل المشروع `mtp-app` إليه: **Project → Settings → General → Transfer**.
2. **Settings → Environments → Create Environment**: الاسم `staging`، يتبع الفرع `staging`. انسخ إليه متغيرات staging الحالية كما هي.
3. انقل النطاقين `king4trade.com` و`www.king4trade.com` إلى بيئة `staging`. افتح الموقع وتأكد أنه يعمل كما قبل.
4. **Settings → Git → Production Branch**: `production`.
5. متغيرات بيئة **Production** (الجدول في القسم 6): كلها جديدة، والسرية منها من نوع **Sensitive**.
6. Deployment Protection: يبقى على الإعداد الحالي.

`vercel.json` يسمح أصلًا بالنشر من `staging` و`production` فقط.

## 4. Supabase للإنتاج 💲

القرار (Q3): نبدأ بـ Pro وحجم Micro ($25). ننتقل إلى Small مع الاستعادة لأي لحظة خلال 7 أيام (حوالي $130) قبل أول مال حقيقي.

**المشروع**

1. 💲 مؤسسة جديدة باسم الشركة على خطة Pro. مشروع `mtp-prod` في **Frankfurt (eu-central-1)**.
2. كلمة مرور القاعدة: طويلة وعشوائية، في مدير كلماتك فقط.
3. **Database → Settings → SSL**: Enforce SSL.

**ربط GitHub (Q4: لا سر قاعدة في GitHub)**

**Project Settings → Integrations → GitHub**: اربط المستودع، وProduction branch: `production`، وDeploy to production: مفعّل، ومجلد Supabase: `supabase`. هكذا يطبّق Supabase الترحيلات وينشر دوال Edge كلما تحرّك فرع `production`، كما يفعل staging مع فرع `staging`.

**الدخول**: نفس خطوات `docs/AUTH_SETUP.md` (الأقسام 1 و2 و5) بقيم الإنتاج، مع الفروق:

| الإعداد | الإنتاج |
|---|---|
| Site URL وRedirect URLs | العنوان المخفي الآن، و`https://king4trade.com` عند الانتقال |
| Prevent use of leaked passwords | **مفعّل** (متاح في Pro) |
| SMTP | Resend بمفتاح SMTP خاص بالإنتاج ونطاق الإنتاج |
| Captcha | سر أداة Turnstile الخاصة بالإنتاج |
| Google | عميل OAuth خاص بالإنتاج (القسم 5) |
| Passkeys | مطفأة حتى الانتقال، ثم `docs/PASSKEYS_SETUP.md` على `king4trade.com` |

**تنبيهات الأمان**: **Advisors → Security** بلا أخطاء. التحذيرات المتوقعة من التصميم مذكورة في الخطة (القسم 1، البند 4).

## 5. مفاتيح الأطراف الثالثة للإنتاج

| الطرف | ما يُنشأ | التكلفة |
|---|---|---|
| Turnstile | أداة جديدة `king4trade-prod` بنطاق الإنتاج فقط. أداة staging تُعدَّل عند الانتقال إلى النطاق الفرعي | مجاني |
| Google | مشروع Google Cloud وعميل OAuth منفصلان للإنتاج، ونشر الاسم والشعار بعد صفحتي الخصوصية والشروط | مجاني |
| Resend (Q9) | 💲 خطة Pro. نطاقان: الإنتاج وstaging. مفتاح إرسال مقيد بنطاق الإنتاج، ومفتاح SMTP منفصل للدخول | $20 شهريًا |
| VAPID | زوج جديد على جهازك (`docs/NOTIFICATION_PUSH_SETUP.md`) | مجاني |
| RPC | مفتاحان للإنتاج عند مزوّدين مستقلين، منفصلان عن staging | مجاني بالحصص الحالية |
| Reown | مشروع للإنتاج | مجاني |

## 6. الأسرار والمتغيرات

الأسماء نفسها في كل بيئة، والقيم مختلفة. كل سر تولّده على جهازك أو تنسخه من لوحة المزوّد، ثم تلصقه بنفسك.

**Vercel (بيئة Production)**

| المتغير | القيمة | سري |
|---|---|---|
| `APP_ENV` | `production` | لا |
| `NEXT_PUBLIC_SUPABASE_URL` | عنوان `mtp-prod` | لا |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | يبدأ بـ `sb_publishable_` | لا |
| `GOOGLE_CLIENT_ID` | عميل الإنتاج | لا |
| `TURNSTILE_SITE_KEY` | أداة `king4trade-prod` | لا |
| `DEVICE_SIGNING_SECRET` | جديد (`docs/DEVICE_SIGNALS_SETUP.md`) | نعم |
| `CLOUDFLARE_PROXY_SECRET` | جديد (`docs/CLOUDFLARE_PROXY.md`) | نعم |
| `VAPID_PUBLIC_KEY` | من الزوج الجديد | لا |
| `PASSKEYS_ENABLED` | `false` حتى الانتقال | لا |
| `WEB3_ENABLED` | `false` حتى تقرر | لا |
| `WEB3_DIRECT_DEPOSIT_ENABLED` | `false` | لا |
| `WALLETCONNECT_PROJECT_ID` | مشروع Reown للإنتاج، عند تفعيل Web3 | لا |

التطبيق يرفض البدء إذا نقص متغير مطلوب أو كان بصيغة خاطئة، ولا يطبع القيمة.

**أسرار دوال Edge** (**Edge Functions → Secrets**)

`BSC_RPC_PRIMARY` · `BSC_RPC_SECONDARY` · `CHAIN_WATCHER_TOKEN` · `DEMO_MARKET_TOKEN` · `HOUSE_MARKET_TOKEN` · `NOTIFICATION_EMAIL_TOKEN` · `NOTIFICATION_EMAIL_FROM` · `NOTIFICATION_SITE_URL` · `RESEND_API_KEY` · `NOTIFICATION_PUSH_TOKEN` · `VAPID_PUBLIC_KEY` · `VAPID_PRIVATE_KEY` · `VAPID_SUBJECT` · `WEB3_ALLOWED_ORIGINS` · `WEB3_TURNSTILE_SECRET`

**Vault** (**SQL Editor**، كما في كل دليل)

`device_signing_key` · `chain_watcher_url` و`chain_watcher_token` · `demo_market_url` و`demo_market_token` · `house_market_url` و`house_market_token` · `notification_email_url` و`notification_email_token` · `notification_push_url` و`notification_push_token`

خطوات كل زوج في دليله: `DEVICE_SIGNALS_SETUP.md`، `WALLET_SETUP.md` (القسم 3)، `DEMO_TRADING_SETUP.md`، `HOUSE_TRADING_SETUP.md`، `NOTIFICATION_EMAIL_SETUP.md`، `NOTIFICATION_PUSH_SETUP.md`.
مراقب الشبكة على الإنتاج يبقى بلا أسرار Vault حتى بوابات المال، فلا يعمل.

**GitHub** (**Settings → Secrets and variables → Actions → Variables**)

| المتغير | القيمة | متى |
|---|---|---|
| `PRODUCTION_ENABLED` | `true` | بعد الخطوات 3 إلى 6 |

لا سر للإنتاج في GitHub غير أسرار النسخ الاحتياطي (`docs/BACKUP_SETUP.md`).

## 7. أول إصدار

1. اختر مراجعة على `main` نجحت على staging، وضع عليها الوسم `v0.1.0`:

   ```powershell
   git tag v0.1.0 <commit>
   ```

   ```powershell
   git push origin v0.1.0
   ```

2. **Actions → Release to production → Run workflow** من `main`. اكتب الوسم في الخانتين.
   يرفض الإصدار إذا لم تكن أنت المشغّل، أو كان `PRODUCTION_ENABLED` غير مضبوط، أو لم يكن الوسم على `main` و`staging`، أو لم ينجح CI عليه.
3. بعد نجاحه يتحرك فرع `production`، فيبدأ Supabase وVercel النشر. تابع:
   - Supabase: **Project → Branches** أو سجل التكامل: نجاح تطبيق الترحيلات ونشر الدوال.
   - Vercel: نشر Production ناجح.
   - إن فشل الترحيل: لا تعِد الإصدار. يُصلَح في `main` بترحيل جديد ووسم جديد. وإن ظهر عطل بعد نشر Vercel: **Instant Rollback** للنشر السابق.
4. تعيين المالك: `docs/AUTH_SETUP.md` القسم 4 على قاعدة الإنتاج، بعد تفعيل TOTP.
5. فحوص القراءة التي تشغّلها في **SQL Editor** وتشارك نتيجتها:

   ```sql
   select count(*) from supabase_migrations.schema_migrations;
   select jobname, schedule, active from cron.job order by jobname;
   ```

   المتوقع: عدد الترحيلات يساوي ملفات `supabase/migrations`، و16 مهمة مجدولة. وفي **Edge Functions** ثماني دوال، كل منها ترد 401 بلا رمز.

6. فحص الصحة: `https://<عنوان الإنتاج>/api/health` يرد `{"status":"ok"}`.

الإصدارات التالية بنفس الطريقة: وسم جديد أكبر (`v0.1.1`، `v0.2.0`) على مراجعة مرّت على staging.

## 8. النسخ الاحتياطي

`docs/BACKUP_SETUP.md` بقيم الإنتاج: رابط قاعدة `mtp-prod`، ومفتاح Storage الخاص بها، وحاوية B2 للإنتاج منفصلة عن staging. مفتاحا age يُستعملان للبيئتين أو يُولَّد زوج للإنتاج، بقرارك عند الخطوة.

## 9. المراقبة

- مراقبة خارجية (Better Stack، Q8): الصفحة الرئيسية، وصفحة الدخول، و`/api/health`، ونبضة النسخ الاحتياطي.
- نبضات مراقب الشبكة والعمال: كود لم يُبنَ بعد (الجزء P9 في الخطة).
- 💲 صفحة الحالة على نطاق منفصل عند مسجّل غير Namecheap.

## 10. الانتقال (Q1 وQ2)

عند جاهزية الإنتاج للجولة المغلقة الثانية، بإرشاد خطوة بخطوة:

1. staging إلى `staging.king4trade.com`: سجل DNS في Cloudflare، ونطاق بيئة staging في Vercel، وروابط Supabase Auth لـ staging، وأداة Turnstile لـ staging، وأصول Google لعميل staging، و`WEB3_ALLOWED_ORIGINS` و`NOTIFICATION_SITE_URL` لـ staging. مفاتيح المرور التجريبية على staging تبطل.
2. `king4trade.com` و`www` إلى بيئة Production في Vercel، وروابط Supabase Auth للإنتاج، وPasskeys على `king4trade.com` (`docs/PASSKEYS_SETUP.md`).
3. Cloudflare Access أمام الإنتاج: يدخل بريد المدعوين فقط.
4. قائمة الفحوص في `docs/CLOUDFLARE_PROXY.md` على البيئتين.

## التحقق النهائي

- [ ] قواعد GitHub الثلاث مفعلة.
- [ ] staging يعمل كما قبل بعد نقل Vercel.
- [ ] الإصدار يرفض قبل `PRODUCTION_ENABLED`، وينجح بعده.
- [ ] الترحيلات كلها، و16 مهمة مجدولة، و8 دوال على `mtp-prod`.
- [ ] تنبيهات الأمان في Supabase بلا أخطاء.
- [ ] `/api/health` يرد `ok` ومراقَب.
- [ ] أول نسخة احتياطية للإنتاج، واختبار استعادة ناجح.
- [ ] لا مفتاح حقيقي مفعل: التداول الشخصي، والإيداع المباشر، والمراقب بلا أسرار حتى بوابات المال.
