# BUILD_PLAN.md — King4Trade consolidated build plan

Put this file at `docs/BUILD_PLAN.md`.

**This is a reference plan, not a fixed contract.** The owner decides the final order, scope and details. Before each task, confirm it with the owner and ask about anything unclear or missing (see CLAUDE.md §0). Propose changes to this plan when you see a better path, but don't apply them without approval.

A task is done when its acceptance criteria pass, its tests are green and the owner approves it. Tick `[x]` when done.

## الخطة الحالية الموحّدة — 2026-12-21

هذا القسم هو نقطة الاستلام الحالية لكلود وCodex. جُمعت فيه قرارات المالك من ذاكرة Claude (`owner-working-rules.md`, `project-progress.md` حتى 2026-12-12)، ووثائق المشروع وسجل [HANDOFF.md](../HANDOFF.md)، والفروع المدمجة وحالة جلسات Codex الأخيرة. التفاصيل الأصلية ومعايير قبول المهام محفوظة في الأقسام التالية. ترتيب المراحل الأصلي أصبح مرجعًا مرنًا بموجب قرار المالك في 2026-12-06؛ يُختار ترتيب التنفيذ معه حسب الاعتماديات وآخر حالة. تاريخ المراجعة لا يعني أن جميع الخدمات أُعيد اختبارها في هذا اليوم.

### الحالة المرجعية

- `origin/main` و`origin/staging` عند `1cd4655` وقت المراجعة؛ يحتويان عمل Claude المدمج، والإشعارات وPasskeys وCloudflare وWeb3. الموقع الحالي `https://king4trade.com` هو staging ويستخدم `mtp-staging`. ملف الخطة المحلي كان متأخرًا عن هذا المرجع، لذلك جُمعت المعلومات من المرجع البعيد دون تعديل كود أو فروع أو نشر.
- **مكتملة** تعني وجود التنفيذ والقبول المسجل أو التحقق السابق، **منفذة جزئيًا** تعني وجود تنفيذ أساسي مع جزء أو قبول غير مكتمل، **متبقية** تعني عدم العثور على تنفيذ للمتطلب أو أنه لا يزال مؤجلًا. تفعيل خدمة على staging يختلف عن السماح باستخدام الأموال الحقيقية في الإنتاج.

### قرارات المنتج المعتمدة

- الهوية هي King4Trade، بالألوان King Indigo وCrown Gold والوضعين الفاتح والداكن مع مفتاح للتبديل، RTL عربي وLTR إنجليزي، والخطوط الحالية محفوظة. تطبيق الهاتف والويب PWA، مع مساحتي Real وDemo، كأس للتحديات بجوار الإشعارات، وقسم للكازينو. أُلغي مشروع إعادة التصميم الإضافي الذي بدأه Codex بتاريخ 2026-12-18 بناءً على قرار المالك. تُستكمل الواجهة الحالية وفق دليل [APPLE.md](design/APPLE.md) والقرارات الخاصة بكل شاشة.
- الإيداع ذاتي الحفظ، بعناوين BEP20 ثابتة وفريدة للمستخدمين، ومراقب مصدرَي RPC لـ USDT الرسمي. الجمع إلى خزنة المالك والسحب عبر أداة المالك المحلية؛ المفاتيح وعبارة الاسترداد خارج الخادم. ربط Web3 يضيف قراءة الرصيد وتسجيل الدخول وتحويلًا يوافق عليه المستخدم لكل إيداع، مع رسوم منصة صفرية للسحب إلى المحفظة المرتبطة الموثقة فقط. هذه هي النسخة النهائية التي وافق عليها المالك؛ تُحفظ الإجراءات المالية الحالية.
- التداول المُدار ينقل نتائج التداول الفعلية ربحًا وخسارة مع دفتر مزدوج القيد. التداول الشخصي الحقيقي (5b) منفصل في منطق المحرك. المالك هو الطرف المقابل، مع قواعد ومخاطر معلنة، واحتياطي خاص بالبيت ومراقبة الملاءة وحدود التعرض. الوثيقة العربية [counterparty-trading.md](rules/counterparty-trading.md) هي المرجع المفصل للقرارات المعتمدة، وتشمل مصدرَي أسعار، BTC/USDT وETH/USDT أولًا، هامشًا معزولًا، حدود الخسارة، التسويات والتصحيحات، وشروط تشغيله. تم بالفعل بناء 5b-1 إلى 5b-6، والتفعيل الحقيقي قرار مستقل للمالك بعد استيفاء شروطه. قرار تمويل الاحتياطي المحاسبي من owner_capital، كما سجله Claude، يبقى خاضعًا للتحقق الفعلي من تغطية الاحتياطي وفصل الالتزامات في المطابقة العامة.
- الفريق من جيلين فقط؛ حصص الإحالة من رسوم الأرباح الفعلية للمنصة، والرتب حسب الأعضاء النشطين. شاشة الفريق وأدوات المشاركة والعدادات موجودة، والمحركات المتغيرة للمستويات والرتب تحتاج إكمالًا.
- التحديات بمحرر مرن للأدمن، وجوائز من الميزانية الشهرية الممولة من المالك، مع حجز الميزانية وKYC للجوائز المعلقة ومدة 14 يومًا، ونسخ الدورات المتكررة كمسودة للمراجعة. قواعد المكافأة على الإيداع أو رأس المال ليست جزءًا من هذا القرار. المكافآت اليدوية الجديدة طلب مستقل من المالك، وتفاصيلها مؤجلة للنقاش قبل التنفيذ.
- Demo يدعم رصيدًا افتراضيًا يعاد ضبطه بطلب المستخدم وفق فترة الإعداد، وصفقات مُدارة معكوسة، وتجربة التداول الشخصي والمحاكاة والمسابقات. نتائج Demo منفصلة عن الأموال الحقيقية. المسابقات ولوحات أبطال الفريق والأكاديمية شهرية، والجوائز تخضع للمراجعة والميزانية ومكافحة إساءة الاستخدام.
- الأكاديمية تعتمد المسارات والدروس والملخص والتقدم والاختبارات والشهادات الموثقة علنًا بموافقة المستخدم على اسم الشهادة، والمهام التطبيقية في Demo. يبقى محتوى الإطلاق والميزات اللاحقة غير الموجودة في الكود بحاجة إلى استكمال أو قرار تأجيل.
- الكازينو قرار المالك المؤرخ 2026-12-07، وأعاد تأكيد رغبته ببنائه قبل الإطلاق. المطلوب الموثق ألعاب أصلية، محرك خادمي، نتائج قابلة للتحقق (provably fair)، دفتر حسابات ومحفظة بيت، وأدوات لعب مسؤول. وضع الأموال الحقيقية وراء مفتاح مستقل حتى اعتماد متطلبات الترخيص والنطاق الجغرافي والعمر والحدود التي يحددها المالك مع مستشاره. قائمة الألعاب وجدول ميزة البيت والقواعد المالية تحتاج موافقة قبل كتابة الكود.
- الدعم وفق اتفاق 10c: هدف الرد 24 ساعة، تذاكر مع ردود ومرفقات خاصة وردود جاهزة بالعربية والإنجليزية، وعودة فتح التذكرة عند رد المستخدم. الإغلاق النهائي للحساب مهمة منفصلة.
- طريقة العمل الأحدث: جلسة مستقلة لكل مهمة، اختبارات مستهدفة أثناء التطوير، CI شامل عند جاهزية المهمة، وقراءة ملخصات الأخطاء بدل السجلات الطويلة والاستعلام المتكرر. الحفاظ على الفحوص المالية والأمنية والتوثيق في HANDOFF شرط إتمام؛ لا يُسقط اختبار لازم لتقليل التوكنز.

### خريطة الحالة الحالية

| المجال | الحالة | الدليل أو المتبقي |
| --- | --- | --- |
| القاعدة والدفتر وRLS والأدوار، 0.1 و0.3–0.5 و1.2 | مكتملة على staging | مخطط دفتر مزدوج القيد، سجل التدقيق، فحوص قاعدة البيانات المستمرة؛ مراجعة أمنية مستقلة وبيئة الإنتاج قبل الإطلاق. |
| محفظة BEP20 والإيداع والسحب اليدوي وKYC، 1.3–1.4 و1.8–1.9 | منفذة ومختبرة | توفر إعدادات التشغيل والخزنة ومخزون العناوين وKYC، اختبارات الجولة المغلقة بأموال اختبار ثم الجولة المقيدة في الإنتاج وفق الخطة. |
| الصفقات المُدارة، 1.5–1.7 | منفذة ومختبرة | ربطها بمحرك مستويات الاستثمار الفعلي، صفحة النتائج العامة والمطابقة العامة وتطبيق إعدادات التشغيل. |
| الحسابات والأجهزة وكلمات المرور وTOTP، 1.9b–1.9e | منفذة؛ قبول Google مستمر | ترحيلات `subscribers`, `devices`, `passwords` وشاشات الإدارة والأمان. CAPTCHA متصل. اختبار Google الحقيقي ومراجعة فحص كلمات المرور المسرّبة وإدارة جلسات الأجهزة ضمن المتبقي المتصل بالإطلاق. |
| Passkeys، 1.9f | مكتملة ومفعلة على staging | CI واختبار تسجيل الدخول والإلغاء على النطاق الفعلي بمحاكي WebAuthn، مع اختبار مفاتيح الأجهزة الحقيقية في الجولة المغلقة. |
| Google Sign-In | مفعّل؛ نجح اختبار المالك فعليًا | تم ربط Google Cloud/Supabase/Vercel وظهر الزر باللغتين ونجحت الحالات المحاكية. أكد المالك أن تجربة الدخول عبر Google نجحت في 2026-12-21؛ يتبقى نشر العلامة التجارية لدى Google بعد صفحات الخصوصية والشروط. |
| Web3، 1.9g | الكود مدمج والدخول مفعّل على staging؛ إصلاح مسار اتصال الجوال جارٍ، والإيداع المباشر معطّل | نجح التسجيل وتأكيد البريد وربط المحفظة وإعادة الدخول ومنع إعادة التوقيع وعرض الرصيد الحقيقي في الاختبار السابق. نجحت تحويلات وأرصدة اختبارية محليًا دون حركة mainnet. أبلغ المالك في 2026-12-21 عن تحميل طويل وعودة من Trust Wallet دون متابعة التسجيل بعد الموافقة. يلزم تشخيص واستئناف اتصال الجوال والتوقيع، واختبار MetaMask أيضًا، وتعليق إعادة الاتصال بجلسة WalletConnect قديمة في Chrome، والقبول قبل تفعيل الإيداع المباشر. |
| الإشعارات، 1.10a–c | مكتملة ومفعّلة على staging | إشعارات داخلية وبريد Resend وPush، ساعات الهدوء والملخص اليومي، وإرسال الأحداث الجديدة. البريد SPF/DKIM/DMARC ناجح وMail Tester 9.5/10؛ مراقبة سمعة النطاق وتقارير DMARC، وقبول Push على iPhone فعلي ضمن الجولة المغلقة. |
| Cloudflare والدومين | مكتملة على staging | Proxy مفعّل، TLS وإخفاء ترويسات Vercel وبيانات IP/الدولة الموثوقة على الخادم، تحقق نشر موثق في PR #7 و#8. |
| النتائج العامة، 1.11 | متبقية | صفحة `/real/results` لا تزال ComingSoon؛ بناء النتائج العامة الفعلية (الربح والخسارة والإثبات والخصوصية). |
| لوحة الأداء والمطابقة العامة، 1.12 | متبقية | `/admin` يحيل حاليًا إلى إدارة الصفقات، ومطابقة 5b خاصة بالبيت؛ بناء لوحة KPIs ومطابقة دفتر المنصة مع الأرصدة الخارجية، وتنبيه الاختلافات واختبارها. |
| الهبوط والثقة والسياسات، 1.13 و1.19 | متبقية | صفحة عامة ثنائية اللغة، سجل النتائج، شرح النموذجين، المخاطر والرسوم والأسئلة، وضع الانتظار/الإحالات، ثم الخصوصية والشروط والتواصل مع إساءة الاستخدام. |
| إدارة المخاطر وAML، 1.14–1.15 | جزئية | إعدادات التداول والبيت والكشف عن الأجهزة والإيداعات المعلقة وKYC موجودة. استكمال تحكم عام بتعرض المنصة والطوارئ والمراجعة اليدوية للإيداعات المشبوهة ومصدر الأموال وحالات التعليق والتحرير، وفق القواعد التي يقرها المالك. |
| الدعم، 1.16 | منفذ وموافق عليه | صفحات المستخدم وصندوق الإدارة والردود الجاهزة والمرفقات والإشعارات من 10c؛ إضافة مسار نزاع 5b الخاص عند استكمال تداول المستخدم الحقيقي. |
| إغلاق الحساب، 1.17 | جزئي | صفحة شروط الإغلاق وتذكرة للدعم موجودتان، لكن معالجة الإغلاق وأنونمة البيانات والاحتفاظ بالسجلات وإبطال الجلسات كنظام إداري فعلي متبقية. |
| دليل iOS، 1.18 | منفذ؛ تحقق جهاز فعلي متبقٍ | دليل عربي وإنجليزي ضمن إعدادات Push، اختبار WebKit ناجح. |
| الاستمرارية والنسخ الاحتياطي، 1.20–1.21 | متبقية | النسخ المستقل لقاعدة البيانات والتخزين الخاص، تجربة استعادة، مفاتيح أمان الأدمن والاسترداد وإجراءات الإغلاق الطارئ. Passkeys للمستخدم لا تغطي كامل 1.21. |
| مستويات الاستثمار، 2.1 و2.6 | محرك متبقٍ؛ واجهة موجودة | `private.user_level` تعيد bronze حاليًا وجدول المستويات للعرض؛ حساب المتوسط والتدرج والتخفيض والرسوم والحدود وحصة الصفقات الأسبوعية وربطها بجميع المسارات من جانب الخادم. |
| الإحالات ورتب الفريق، 2.2–2.4 | جزئية | ربط المُحيل وشجرة الجيلين والمشاركة وحساب النشطين وحصص رسوم الربح موجودة، بينما رتبة الفريق ديناميكيًا وإكمال المكافأة الترحيبية والعكس والضوابط وربط القواعد المالية والمحاكاة تحتاج قبولًا وتحققًا؛ بعض أدوات funnel/landing تتبع صفحة الهبوط. |
| Demo، 2.5 و3.1 | منفذ وموافق عليه | الرصيد والمحاكاة والتداول الشخصي الافتراضي والأوامر والمحرك والرسوم الافتراضية. تعبئة إعدادات الأسواق وإجراء اختبارات تشغيل قبل الإطلاق. |
| التحديات والمسابقات واللوحات، 3.2 و3.4 | منفذة وموافق عليها | محرر مرن، جوائز، ميزانية وحجز، مراجعة ولوحات شهرية؛ ضبط القيم والميزانية الممولة ومحتوى أول تحدّ ومسابقات قبل الإطلاق. |
| الأكاديمية، 3.3 | جزئية متقدمة | الدروس والاختبارات وبنوك الأسئلة والشهادات العامة والمهام التطبيقية، متبقي محتوى الإطلاق، الملاحظات والنقاش المُدار والمصطلحات والجلسات الحية إذا بقيت ضمن نطاق الإطلاق. |
| التحليلات، 2.7 | متبقية | مسار التسجيل وتجربة Demo والإيداع والصفقة الأولى وإحصاءات الإدارة، دون تخزين بيانات غير لازمة. |
| التداول الشخصي الحقيقي، 5b | المحرك ولوحة البيت منفذان؛ واجهة العميل والتفعيل متبقيان | الترحيلات من `20270110100000_house_foundation` إلى `20270115100000_house_admin`، وواجهة `/real/trading` تعرض السوق وتذكرة مقفلة. استكمال 5b-7 و5b-8 والتحقق من الأسعار والملاءة والإعدادات قبل أي تفعيل. |
| الكازينو، 5c | متبقٍ | الصفحتان `/real/casino` و`/demo/casino` تمهيديتان فقط، لا يوجد محرك ألعاب أو دفتر كازينو أو لوحة إدارة. |
| المكافآت اليدوية، 2.8 | قرار منتج متبقٍ | المالك طلبها ثم أجّل تفاصيلها؛ تحديد أنواع المكافأة والمصدر الممول وقيود الإتاحة والسحب والاسترداد والتدقيق قبل التنفيذ. |
| بيئة الإنتاج والإطلاق | متبقية | مشروع Supabase إنتاج مستقل، إصدار Vercel مناسب، إدارة أسرار، موافقات المالك، الجولة المغلقة، مطابقة فعلية وتدقيق ومحتوى وشروط. |

### ترتيب التنفيذ المقترح قبل الإطلاق

هذا ترتيب عمل للمراجعة مع المالك؛ لا يغيّر قرارات المنتجات أو القيم المعتمدة.

1. **قبول الخدمات الحالية (Web3 وiPhone Push).** Google نجح لدى المالك؛ إصلاح التحميل الطويل والعودة من Trust Wallet إلى التسجيل، وإنهاء اختبارات الجوال الفعلي وإعادة اتصال Web3 وتفعيل إيداعه بعد الإقرار، وتجربة Push بعد تثبيت PWA على iPhone. تدقيق إعادة إرسال Resend إلى صندوق عادي بعد بناء سمعة النطاق.
2. **2.1 ثم 2.2–2.6 — المستويات والإحالات ورتب الفريق.** ربط الشاشات القائمة بالحساب الديناميكي، الحصص الأسبوعية والرسوم والحدود والتدرج، تفعيل المكافآت الموافق عليها من ميزانية المنصة وحصص الرسوم، وتحقق SQL متزامن لكل المسارات المالية. تحديد قواعد المكافآت اليدوية 2.8 مع المالك.
3. **1.12 — لوحة الإدارة والمطابقة المالية العامة.** مؤشرات عمليات المنصة ومراكز الأموال والديون المستحقة للمستخدمين، ومطابقة دخل وتوزيعات وسحوبات وإيداعات ورصيد حفظ/تداول/دفع واحتياطي البيت عبر سجل يومي. اختبار فرق مقصود وخطأ مصدر خارجي، وتنبيه مسؤول الحسابات.
4. **1.11 — النتائج العامة.** نشر كل نتيجة صفقة مُدارة مكتملة، الرابحة والخاسرة، والإثبات ومراجعات التصحيح، مع الفصل عن الأداء الافتراضي وعدم كشف معلومات المستخدم.
5. **1.14 و1.15 و5b-7/5b-8 — حماية الأموال والتداول الشخصي الحقيقي.** استكمال مخاطر المنصة وAML ومصدر الأموال، وبناء شاشة المستخدم المرتبطة بمحرك البيت وشروط الأهلية والإفصاح والطلبات والمراكز وسجل النزاع. تثبيت إعدادات المالك واستكمال اختبارات الأسعار وحدود الخسارة والتصحيح والملاءة. يبقى إطلاق الأموال في 5b خاضعًا لقرار المالك وشروطه الموثقة.
6. **5c — الكازينو قبل الإطلاق وفق قرار المالك.** الاتفاق أولًا على الألعاب الأصلية ونموذج البيت والقواعد والحدود وقيمة ميزة البيت والجوائز والبلدان والفئة العمرية وشروط الترخيص. ثم بناء المساحة التجريبية، ومحرك الخادم وقابلية التحقق وسجل اللعبة والدفتر منفصلًا، ولوحة إدارة وضوابط اللعب المسؤول، واختبار العشوائية والمحاسبة. الإعداد والتفعيل الحقيقيان خطوة قبول مستقلة.
7. **إكمال تجربة المستخدم والإدارة (1.13، 1.17، 1.19، 2.7، 3.3).** صفحة الهبوط والثقة والسياسات، إغلاق الحساب، التحليلات والمحتوى الأول للأكاديمية والتحديات، وحسم ميزات الأكاديمية المتبقية مع المالك. مراجعة الإتاحة والترجمة والموبايل ضمن الهوية الحالية.
8. **0.2 و1.20 و1.21 — بيئة الإنتاج والتشغيل.** بيئة منفصلة وأسرار خاصة بها، إقفال مفاتيح الأمان والاسترداد، نسخ احتياطية مشفرة تشمل Supabase Storage، تجربة الاستعادة، دليل عمليات الحوادث، صلاحيات الموظفين والموافقة على شروط الخدمات والنطاقات. استكمال القيم والإعدادات المالية التي يحددها المالك.
9. **قبول الإطلاق.** تدقيق أمني مستقل، قبول قانوني ووثائق، إعداد ألعاب/تداول بحسب نطاق الترخيص والقواعد المقررة، جولة staging بلا مال حقيقي، ثم الجولة المقيدة في الإنتاج بعد الموافقات. سبعة أيام مطابقة بلا فرق وإتمام قائمة Pre-launch checklist قبل فتح الموقع للجمهور.

### قرارات مؤجلة أو تحتاج سؤال المالك

- قواعد المكافآت اليدوية 2.8، وحدود وقيم التداول والميزانية والاحتياطي حسب الإعدادات، وموافقات الخدمات والقواعد القانونية وبلدان التشغيل؛ لا تُختار قيم مالية بالمبادرة من المبرمج.
- قائمة ألعاب الكازينو وجدول house edge، إعدادات العمر والحدود والاستبعاد والمسار الحقيقي. قواعد 5b الكاملة في وثيقتها؛ تعبئة الإعدادات وتشغيلها بقرار منفصل.
- ميزات المرحلة الرابعة اختيارات توسع مؤجلة للمالك: Telegram، كشوف شهرية بالبريد، أتمتة السحب، KYC آلي، مزود معادن/FX/مؤشرات، والتحويل الداخلي بين المستخدمين. يظل قرار إضافتها قبل الإطلاق للمالك. كذلك اعتماد نطاق ميزات الأكاديمية اللاحقة وجلساتها الحية.

---

## Phase 0 — Foundations

- [x] **0.1 Repo & tooling.** Next.js (TS strict), Tailwind, shadcn/ui, ESLint/Prettier, Vitest, Playwright, decimal library.
  - Accept: `pnpm dev`, `pnpm test`, `pnpm e2e` run clean.
- [ ] **0.2 Environments.** Supabase projects for staging and prod (plus local), Vercel project, `.env.example` listing every variable.
  - Accept: staging deploys from `main`, prod deploys from tagged releases.
- [x] **0.3 i18n & layout shell.** next-intl with `ar` (RTL, default) and `en`. Demo/Real space switcher with persistent color and badge. Bottom nav on mobile, sidebar on desktop.
  - Accept: every route renders in both locales with a correct direction.
- [x] **0.4 Apple-style design system.** The owner's Apple guidelines are in `docs/design/APPLE.md`. Propose tokens (type scale, spacing, radii, light/dark colors, motion, Demo/Real accents) and get approval. Implement them as a Tailwind theme plus shadcn/ui overrides. Build a `/design` preview page showing every component in ar/en and light/dark.
  - Accept: the owner approves the preview page. No hard-coded colors or sizes outside the tokens.
- [x] **0.5 Settings & roles.** `settings` table holding every configurable value from CLAUDE.md §4. `roles`/`permissions` with an `owner` role. `audit_log` (append-only).
  - Accept: changing a setting writes an audit row. Direct UPDATE/DELETE on `audit_log` fails.

## Phase 1 — Core money loop (real space)

- [x] **1.1 Auth foundation.** Email OTP, Google Identity Services on the platform domain (Supabase ID token with nonce) and TOTP enrollment. The 30-day referral cookie binds the referrer at first signup. The later 1.9e/f/g tasks expand the accepted sign-in methods and verification rules.
  - Accept: e2e signup via each method with `?ref=` stores the correct `referrer_id`. The referrer cannot be changed afterwards.
  - The Google provider is enabled on staging. The owner confirmed successful real Google sign-in on 2026-12-21. Branding review remains under 1.9e and 1.19.
- [x] **1.2 Ledger core.** Tables `ledger_accounts`, `ledger_transactions`, `ledger_entries`, and a `post_transaction()` function that enforces zero-sum. Balance views.
  - Accept: invariant tests pass. An unbalanced post is rejected.
- [x] **1.3 Deposits (self-custody).** A permanent BEP20 address per user from a pool the owner's local wallet tool derives from the seed on the owner's computer and imports (addresses only; no key or seed reaches the server). A chain watcher (Edge Function on a schedule) credits official-USDT transfers from finalized blocks seen by two RPC providers, through the provider-neutral deposit core. Amounts under the minimum (a setting; 1 USDT by the owner's decision of 2026-12-24, and 0 means no minimum), an unknown address or deposits not open yet are held for the admin. A local wallet tool generates address pools and sweeps deposits to the owner's vault.
  - Accept: a repeated event credits once. A fake USDT contract is ignored. A transfer seen by one provider only, or not yet finalized, is not credited. A sub-minimum amount is held. The tool refuses a contract that does not match.
- [x] **1.4 Wallet UI.** Total plus four balances (available, in trades, pending withdrawal, pending rewards), stats, filterable history, CSV/PDF statement.
  - Accept: displayed numbers equal the ledger for seeded scenarios.
- [x] **1.5 Managed trades — admin.** Create a trade (instrument, code, window, cap, per-user min/max, stop-loss and max-loss %, auto-participation allowed). Edit the cap or stop-loss with notifications. Close the code early. Cancel with refund.
  - Accept: every action is audited and participants are notified.
- [x] **1.6 Managed trades — user.** Trade card showing cap, time left and stop-loss. Join by code. Auto-participation settings. Effective cap = min(level, remaining, per-user max, available). Rate-limited code entry.
  - Accept: joining after expiry fails. Simultaneous joins never exceed the cap (concurrency test).
- [x] **1.7 Close & distribute.** Result in USD or %, distribution preview, TOTP confirm. Pro-rata P/L, fee snapshot (level vs welcome), referral split (Phase 2 shares default to 0 until enabled), platform revenue. Corrections as new transactions. (Owner, 2026-12-04: the result is entered as a percent only, with up to 4 decimals; the proof is optional and can be attached later.)
  - Accept: the numeric examples from the spec reproduce exactly. A loss trade charges no fee. Invariants hold.
- [x] **1.8 Withdrawals (manual send).** Request (TOTP + email confirm, min 5, 4% fee shown with net), cancel while pending, admin queue, approve/reject, CSV export for the local wallet tool, which sends the batch and returns TxIDs to import, mark sent. Address change flow with freeze and admin approval. Daily amount/count limits, blocked addresses, global/per-user pause.
  - Accept: full e2e flow. Limits enforced server-side. Fee booked to revenue.
  - Addition in 1.9g: zero platform fee only to the currently verified linked Web3 address when it matches the separately approved withdrawal address; other destinations use the ordinary configured fee. KYC, 2FA, email, reviews, freezes and accounting remain part of the same flow.
  - Split by the owner (2026-12-04) into two parts, each approved separately:
    - [x] **1.8a Subscriber side.** Address request (TOTP + email code, first address and every change approved by the admin, 48-hour freeze after a change), withdrawal request with fee and net fixed at request, email confirmation, cancel until approval, daily amount and count limits (UTC day), request rate limit, blocked addresses, global and per-user pause, KYC gate (closed for everyone until 1.9). Approved 2026-12-05.
    - [x] **1.8b Admin side.** Withdrawal queue, approve/reject, address review screen, CSV export for the local wallet tool, batch send, TxID import verified on chain, mark sent with the fee booked to revenue, admin controls for pauses and the blocked list. Approved 2026-12-05.
- [x] **1.9 KYC (manual).** Upload ID and selfie to a private bucket. Admin review screen. States: unverified → in review → approved/rejected with a reason. Approved 2026-12-05.
  - Accept: withdrawal is blocked unless approved. Only the admin role can read documents.
- [x] **1.9c Username and profile picture.** Added by the owner on 2026-12-05. A unique username chosen before anything else after the first sign-in (existing accounts are asked at their next sign-in): lowercase Latin letters, digits, `_` and `.`, 3–20 characters, starting with a letter, no `..` and no `.` at the end, a reserved list (admin, support, help, owner, root, system, staff, team, official, security, abuse, api, www, demo, real, and any name containing admin, support or official). One change per period (setting `profile.username_change_period`, 30 days; the first choice is not counted). A name once held stays its holder's for good. Profile picture: JPG, PNG or WebP up to 5 MB, cut to a centred 512 px square and drawn again in the browser (hidden data such as EXIF removed), kept under a random name in the user's folder of a public bucket. Approved 2026-12-05.
  - Accept: the database enforces the form, the reserved list, uniqueness and the change period; every choice and change is recorded; a user can write only their own folder; admin removal of a picture comes with 1.9b.
- [x] **1.9b Subscribers (admin).** Added by the owner on 2026-12-04. Search by username, name, email, referral code or deposit address. Full profile: account details, the four balances and history from the ledger, trades, deposits, withdrawals, referrer and referees, 2FA and KYC status, abuse flags. KYC documents open only through short-lived signed links, and every opening is audited. Temporary suspension with a reason and a fresh 2FA code: it stops new trades and does not hold funds unless decided separately. Future staff roles see only what their permissions allow.
  - Accept: every document view and suspension is in the audit log. A user without the permission cannot open the list or a profile.
- [x] **1.9d Shared devices (abuse flags).** Added by the owner on 2026-12-05. In-house signals only: an httpOnly random device-id cookie kept 2 years, a light browser fingerprint computed in the app, and the IP address and country. Recorded at sign-in and at most once a day per device. The full IP is kept 12 months (the final period comes from the owner's lawyer). Flags, with thresholds in settings: a device used by 2 or more accounts; an account on more than 5 devices in 30 days; a referrer and their referee on the same device; many accounts on one network (a weak signal, shown as such). The subscriber profile (1.9b) shows the devices, the accounts sharing each one and the flags. The admin marks a flag reviewed with a reason. Flags never block anything on their own. Device collection is described in the privacy policy before launch. Later, a small task: a "my devices" list for the user and "sign out other devices".
  - Accept: the signals are written only by the server; a user cannot read another account's devices; every review is in the audit log; the thresholds come from settings.
- [ ] **1.9e Password and sign-in methods.** Added by the owner on 2026-12-05. Signing up by email needs a password (at least 12 characters, not a common one) and a 6-digit code sent to the email; later sign-ins use the password, with the email code as an alternative, and the code no longer creates accounts. Google sign-up creates the account; a password is optional later, with a reminder. Email accounts made before this set a password once at their next sign-in. A Sign-in and security page: set, change (current password and an email code) and reset (email code) the password; link Google with the same email only, unlink it while another method remains; the authenticator app; sign out other devices. After 5 wrong passwords in 15 minutes the email code is required. Every change sends a security notice that cannot be muted. Changing the email and a device list are later tasks; CAPTCHA and the leaked-password check come before launch.
  - Accept: no email account exists without a password and a confirmed email; withdrawals still need the authenticator app however the person signed in; Google links only to the same email.
  - Status: core password/security work merged by Claude, Turnstile configured on King4Trade. Hosted Google OAuth client and application button are enabled and the owner confirmed real sign-in success on 2026-12-21. The pre-launch leaked-password/security acceptance and Google branding remain to be checked. New sign-in methods 1.9f and 1.9g use their own acceptance criteria. Owner also reported slow loading on sign-up, password sign-in and Passkeys on 2026-12-21. All three use the same `sendable = ready && captcha !== null` gate; buttons display a spinner while Turnstile is pending. HTTP page checks returned 200 in approximately 0.41s and 0.97s respectively; client hydration and CAPTCHA readiness/expiry/retry need separate measurement and improved state handling while retaining security validation.
  - 2026-12-21, aligned with the consolidated plan. The owner confirmed Google sign-in on staging. Password, registration, email codes and Passkeys now distinguish hydration and Turnstile readiness from an active submission, with bounded waits, actionable errors and single-use token renewal. Verify device timings during the closed round. Google branding and the pre-launch leaked-password check remain separate.
- [x] **1.9f Passkeys.** Added by the owner on 2026-12-05. Sign in with a passkey (Supabase passkeys, experimental: kept in one module, versions pinned, never the only way in). Register, rename and delete from the Sign-in and security page; a security notice for each. Turned on outside local only once the final domain is fixed, as passkeys are bound to it.
  - Accept: a confirmed account can register, list, rename and revoke passkeys in both languages; a revoked key cannot sign in; existing sign-in methods and required TOTP still work; every real credential change emits one locked security notice. Local CI uses a virtual WebAuthn authenticator. Hosted activation requires the approved RP ID `king4trade.com` and exact origin `https://king4trade.com`, a deployed notification migration and successful CI. Setup: [PASSKEYS_SETUP.md](PASSKEYS_SETUP.md).
  - Completed and enabled on staging 2026-12-19 with owner approval, merged at `126220c`. [Main CI](https://github.com/moneersam94-afk/mtp-app/actions/runs/50480186313) passed 2542 database and 552 browser tests, including the Arabic/English WebAuthn and TOTP lifecycle. Hosted registration, rename, persistence, revocation, both notification locales, and all three Resend deliveries were verified. Hosted password and passkey sign-in on `https://king4trade.com` also passed in Chrome with a virtual WebAuthn authenticator and live Turnstile; Supabase confirmed a new AAL1 session, updated last-use timestamp and signature counter. The revoked key was rejected on the hosted site. Both test accounts were closed and verified to have no real funds, ledger entries, roles, active sessions or remaining passkeys.
- [ ] **1.9g Web3 Wallet Integration (owner-approved 2026-12-20).** SIWE sign-in and registration with one verified BSC wallet, email confirmation on initial registration, existing MFA and account setup, safe linking/replacement/removal, official USDT and BNB balances, user-authorized direct deposits through the existing deposit address and finalized chain watcher, and zero platform withdrawal fee only to the currently approved matching verified wallet.
  - Merged in PR #9; security fix PR #10 at `1cd4655`; database fee is snapshotted at request and pending withdrawals are preserved. WalletConnect configured and hosted registration, verified sign-in, replay rejection and live read-only balances tested on 2026-12-21. Local transfer tests used synthetic funds only. `WEB3_ENABLED=true`, `WEB3_DIRECT_DEPOSIT_ENABLED=false` on staging as last recorded. Remaining: actual MetaMask and Trust Wallet device acceptance, investigation of old WalletConnect session reconnect in Chrome, direct-deposit activation after acceptance and the closed-round financial check. No new blanket wallet authorization or custom custody contract is part of the approved feature.
  - Owner feedback 2026-12-21 (physical iPhone): prolonged loading as soon as the Web3 sign-up option opens, before choosing a wallet; the Trust Wallet app opened and the owner approved, but browser registration did not resume on return. The owner is unsure whether a separate message-signing prompt appeared. The current UI marks every wallet button busy while the Turnstile token is pending, with no distinct loading, retry or error state for verification. Diagnose the CAPTCHA readiness/expiry, WalletConnect provider initialization, pairing, message-signing and app-return lifecycle; provide clear progress and retry for each step. Keep the nonce, CAPTCHA and explicit user signing requirements intact.
  - 2026-12-21, `codex/auth-resume`. The owner reported slow readiness and an incomplete return from Trust Wallet on iPhone. Pairing now runs independently of CAPTCHA. A fresh signing-only WalletConnect session leads to an explicit SIWE request with a return-to-wallet action. The challenge still requires a fresh action-bound CAPTCHA. Browser simulations cover app return, cancellation, renewal and signing. Remaining acceptance includes Trust Wallet and MetaMask on devices, reconnect after a stale session, and a separate decision on direct deposits. Keep 1.9g open.
  - 2026-12-22, status reconciliation (newer fact wins over the "does not resume" feedback above): the owner accepted Web3/auth sign-in on a physical iPhone on 2026-12-21, and the fix merged in #11 at `2de7c73`. 1.9g stays open for MetaMask device acceptance, reconnect after a stale WalletConnect session, and the direct-deposit decision.
- [x] **1.10 Notifications v1.** Outbox table written in the same transaction as each event, a worker sending in-app (Realtime), email (Resend) and web push. Bilingual templates. Preferences with security and money locked on.
  - Accept: a deposit, trade close and withdrawal each produce one notification per enabled channel, with no duplicates.
  - [x] **1.10a Engine, in-app center and preferences.** Split by the owner on 2026-12-05. In-app delivery is written in the database from the outbox, in the same transaction. A bell with a live unread count (Realtime) and a center page with a category filter and mark as read. Texts live in the messages files, in the language saved on the account. New events: deposit credited, held and released, and a new trade with its code to everyone. Preferences by category and channel, with security and money locked on; email and push were added in 1.10b/c. Admin alerts go to the admin's own center. At most 30 notifications per user per hour (setting; security and money are never limited). Read notifications are deleted after 12 months (setting).
    - Accept: each event reaches the center once; a muted category stops arriving; locked categories cannot be muted; a user reads and marks only their own.
  - [x] **1.10b Email (Resend).** Needs the sending domain with SPF, DKIM and DMARC. Sends the email channel from the outbox, including the confirmation codes.
  - [x] **1.10c Web push (VAPID).** Push subscriptions, the install guide for iPhone, quiet hours and a daily digest.
    - Owner decisions (2026-12-19): security, money and participants’ locked trade updates bypass quiet hours. The daily email digest is optional at a locally chosen time; urgent email follows its own preferences. Lock-screen push uses generic bilingual copy without account details.
- [ ] **1.11 Public results page.** Every closed trade with its result (profits and losses) and attached proof.
- [ ] **1.12 Admin dashboard & reconciliation.** KPIs. A daily UTC job comparing ledger totals to admin-entered external balances. Alerts on mismatch, new withdrawal, pending deposit, or admin login from a new device.
  - Accept: an injected mismatch raises an alert.

- [ ] **1.13 Landing page (bilingual, Apple style).** Sections: hero (value proposition and two CTAs: "Try free with demo" and "Create account"); how it works in 3 steps; live track record pulled from the public results page (wins and losses, with a risk disclaimer); the two spaces (Demo & Learn, Real); features (managed trades, demo, academy, challenges, team & referral, levels); security and transparency; FAQ; footer with legal links (placeholders until the legal documents exist) and a language switch.
  - Personalized referral variant: `/r/{code}` shows "{name} invites you", stores the referral cookie, then continues to signup.
  - Waitlist mode (a setting): before public launch, CTAs collect email signups (with a referral link given immediately) instead of opening full registration.
  - SEO: metadata, Open Graph images and hreflang for ar/en. Fast load (static where possible), Core Web Vitals in the green.
  - Compliance copy: no guaranteed-profit or fixed-return claims anywhere. All marketing copy is approved by the owner.
  - Accept: the owner approves the copy and design in both languages, on mobile and desktop. The referral cookie survives landing → signup (email and Google).

- [ ] **1.14 Risk controls.** Exposure limits, kill switch, maintenance mode, safe mode.
  - Accept: the kill switch blocks new joins and auto-participation within one request. Withdrawals keep working in maintenance and safe mode.
- [ ] **1.15 AML deposit review.** Threshold-based review state, source-of-funds request, frozen deposits for flagged wallets (screening provider plugged in later).
- [x] **1.16 Support tickets.** User tickets with categories and attachments, admin inbox, canned replies (ar/en), trade-result dispute flow, notifications.
  - Completed the approved 10c core: support user pages, staff inbox, private attachments and canned replies. The personal-trading 5b dispute workflow is a follow-up in 5b-8.
- [ ] **1.17 Account closure.** Request flow, preconditions, anonymization job, retained financial records.
- [ ] **1.18 iOS install guide.** Detect iOS Safari, illustrated Add-to-Home-Screen guide, email fallback for notifications.
  - Implemented under 1.10c; hosted acceptance of actual system notifications on a physical iPhone remains under the closed-round test.
- [ ] **1.19 Trust pages & abuse contact.** About, How it works, Fees, Risks, legal placeholders, `abuse@` routing.
- [ ] **1.20 Backups & restore drill.** Encrypted daily off-site `pg_dump`, monthly automated restore test, alert on failure.
- [ ] **1.21 Admin access continuity.** WebAuthn keys (two), recovery codes, documented lockout procedure.

**Phase 1 exit:** closed test round 1 on staging (sandbox) passes end to end in both languages, on mobile and desktop.

## Personal trading with the house as counterparty

- [x] **5b-1 to 5b-6** — House ledger, dual-source market and execution engine, limits and administration, merged through migration 20270115100000. The [Arabic rules](rules/counterparty-trading.md) govern.
- [ ] **5b-7** — Subscriber implementation on `/real/trading`, public published disclosure on `/trading-rules`, KYC and configured quiz and country/age checks, acknowledgement, market and pending tickets, isolated margin and wallet history, partial closes and protective levels. Acceptance requires the closed bilingual test round and owner approval. Execution uses the house engine only. The browser chart is indicative.
- [ ] **5b-8** — Personal disputes link the subscriber's own position to support and existing restricted evidence and audited corrections. Owner decision on 2026-12-21 applies the solvency test to every opening, including exposure-reducing fills. Remaining operational acceptance, disclosure and quiz content, configuration, price-source reachability, external reserve backing and approval are tracked in [the setup checklist](HOUSE_TRADING_SETUP.md). No real-money activation is part of this delivery.

## Phase 2 — Growth

- [ ] **2.1 Investment levels.** 7-day UTC average job, immediate upgrade, 14-day grace downgrade with notice, level-based fee, cap and **weekly trade quota** (5/8/12/20/unlimited, Monday 00:00 UTC reset, cancelled trade refunds the slot, auto-participation pauses at zero, admin quota-exempt flag). Quota UI on trade cards, plus the upgrade nudge.
  - Accept: concurrency test — a user can't exceed the quota with parallel joins. Upgrading mid-week raises the quota immediately.
- [ ] **2.2 Referral rewards.** Gen-1 and gen-2 shares from the actual fee, by referrer rank. Welcome fee (10% for 30 days). Joining reward 5 USDT (KYC + first real trade ≥ 50 USDT), held 7 days. Flags for linked accounts. Admin reversal.
  - Accept: the spec examples (130 → 19.5 / 6.5 / 104) reproduce. Payouts never exceed 35% of the fee.
- [ ] **2.3 Team ranks.** Active-member computation, immediate upgrade, 1-month grace downgrade.
- [ ] **2.4 Team dashboard & share tools.** Funnel, two-generation tree (no balances shown), progress, nudge list, link/code/QR, one-tap share, personal landing page.
- [x] **2.5 Demo space.** Virtual balance with a user-requested reset at most once per configured reset period (approved step 9a); historical periods are retained and open mirrored participations carry over. Mirrored managed trades (same code and window, real %, 15% fee). "If it were real" summary. Demo-code fallback from the real space when the user has no balance.
- [ ] **2.6 Levels & ranks page.** Both badges side by side, with progress bars.
  - The approved redesign step 10b displays the rules, level table and a rank card linking to Team; progress bars and a deposit CTA were removed by the owner's approved design. The dynamic values depend on 2.1 and 2.3.
- [ ] **2.7 In-house analytics.** Event table and the admin funnel (visit → signup → demo trade → deposit → real trade).
- [ ] **2.8 Manual rewards (owner request, 2026-12-20).** An admin reward action linked to the ledger and funded marketing budget, with reason, audit, idempotency and a user notification. Exact reward types, availability, withdrawal conditions and funding workflow await the owner's decision. This is a separate task from Web3.

## Phase 3 — Engagement

- [x] **3.1 Personal demo trading (crypto first).** Binance WS feed, chart (Lightweight Charts), market/limit/stop orders, SL/TP, partial close, leverage and margin, auto-close, simulated spread, server-side matching worker, performance stats.
- [x] **3.2 Flexible challenges.** Admin builder (fields from CLAUDE.md §4), task templates with event-driven progress, auto-payout from the marketing budget, pending for unverified users, budget guard, auto-close, reports.
- [ ] **3.3 Academy.** Paths/courses/units/lessons (bilingual), quizzes with a question bank, certificates with a public verify page, progress, notes, moderated Q&A, unlock rules. Video host decided at this step (pluggable player).
  - Approved steps 8a/8b and 9d-1 are merged: a pluggable video-by-link player, lesson/course/path progress, quiz banks, certificates and public verification, and practical demo tasks. The original 8c notes/Q&A/live/glossary scope and launch content still need completion or an explicit deferral.
- [x] **3.4 Competitions & leaderboards.** Monthly demo competition, referral champions (new active members), academy champions. Fixed prizes with admin review before payout.

## Phase 4 — Automation & scale (on owner approval)

- [ ] 4.1 Telegram bot channel in the notification engine.
- [ ] 4.2 Monthly statements by email.
- [ ] 4.3 Faster withdrawals: review whether any part of sending can be automated without a key on a server.
- [ ] 4.4 Automated KYC provider (Didit recommended) behind the existing KYC interface.
- [ ] 4.5 Metals/FX/indices price provider; enable the remaining 12 demo instruments.
- [ ] 4.6 Transfers between users by username (off-chain, inside the ledger). Requested by the owner on 2026-12-05 and deferred; its rules (limits, fees, KYC, abuse checks) are decided before it is built.

## Additional product scope agreed during the Claude redesign

The owner approved these outside the original phase numbering. The present plan tracks the functional scope independently from the redesign work.

- [x] **5b-1 — House foundation.** Separate accounts and reserve, settings and state gates for personal real trading.
- [x] **5b-2 — Market price verification.** Two independent agreed price feeds, outage monitoring and alerts.
- [x] **5b-3 — Position execution foundations.** Eligibility, acknowledgements, market open/close, ledger settlement.
- [x] **5b-4 — House engine.** Pending orders, SL/TP, margin calls and stop-outs on the server.
- [x] **5b-5 — House financial controls.** Solvency, exposure caps, reduce-only, kill switch and separate reserve/surplus controls.
- [x] **5b-6 — House admin.** Positions, settings, correction and ledger-side reconciliation. The six parts were merged; their code and tests are in migrations `20270110100000`–`20270115100000` and `supabase/tests/house_*.test.sql`. The real-money activation remains gated.
- [ ] **5b-7 — Customer-facing real personal trading.** Connect `/real/trading` to the house engine; eligibility, disclosure, real positions, orders, close/partial close, SL/TP, margin and history. Use the approved [Arabic rules](rules/counterparty-trading.md) and [setup](HOUSE_TRADING_SETUP.md). Accept: test the complete lifecycle with controlled, non-user test funds; settings and overrides apply server-side; no cross-contamination with managed or demo accounts; live money activation is a separate owner decision.
- [ ] **5b-8 — Disputes and operational acceptance.** Add the distinct personal-trading dispute path to the completed support system, review result and correction audit, verify source availability and fund the actual reserve. Verify operating settings, disclosures and approvals with the owner before the real switch.
- [ ] **5c — Casino (owner-approved concept, 2026-12-07; requested before launch).** Dedicated games experience with real and demo modes, original games, server-side outcomes, verifiable fairness, distinct financial accounting, admin controls, and responsible-play rules. Phase acceptance: first approve game rules, house-edge table, limits and regulatory requirements with the owner; validate the demo and accounting under tests; the real-money gate stays closed until the agreed licensing, geographic, age and operational prerequisites are met and the owner authorizes activation. Both current casino routes are placeholders. No game-specific limits or commercial settings have been chosen in this audit.

---

## Pre-launch checklist

- [ ] Closed round 1 (staging, sandbox): the owner and the specialist team run every scenario in both languages, on mobile and desktop.
- [ ] Closed round 2 (prod, small real amounts): deposit, profit trade, loss trade, two-generation referral, challenge, withdrawal.
- [ ] 7 consecutive days of daily reconciliation with zero difference.
- [ ] Independent security review done (RLS, webhook signature, RPC permissions, rate limits).
- [ ] Legal documents ready: terms, privacy policy, risk disclosure.
- [ ] Launch content: first academy path, results history, FAQ, first challenge.
- [ ] `docs/RUNBOOK.md` written and rehearsed: provider freeze, domain issue, RPC provider outage, lost or leaked seed, wrong trade result, account takeover, reconciliation mismatch, admin lockout, restore from backup.
- [ ] Recovery drill done on staging: restore from the off-site backup and redeploy within the 4-hour target.
- [ ] Company registered, and provider accounts held in its name. Written confirmation from each provider (Vercel, Supabase, Resend, Cloudflare, the RPC providers) that the business model is accepted.
- [ ] Domain locked against transfer, privacy on, multi-year renewal. Backup domain at a different registrar. Common look-alike domains registered.
- [ ] Security keys on every provider account. Admin-accounts email on a separate domain. Recovery codes stored offline.
- [ ] SPF, DKIM and DMARC passing. Status page live on a separate provider. Telegram channel and exportable mailing list ready.
- [ ] Backup payment provider account approved.
