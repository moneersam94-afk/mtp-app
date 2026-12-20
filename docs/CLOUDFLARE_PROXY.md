# Cloudflare أمام Vercel

يستخدم `king4trade.com` و`www.king4trade.com` استضافة Vercel. تمرير الويب عبر Cloudflare يجعل DNS وHTTP العامّين يشيران إلى Cloudflare ويحجب بعض ترويسات Vercel. قد تظل الاستضافة قابلة للاكتشاف من تاريخ DNS وعناوين Vercel القديمة وغيرها من الإشارات.

## بيانات مكافحة إساءة الاستخدام

يدعم Vercel وضع Verified Proxy Lite مع Cloudflare تلقائيًا، لكنه لا يضمن تمرير عنوان الزائر وموقعه إلى التطبيق. لذلك تضيف Cloudflare ثلاث ترويسات إلى طلبات HTTPS للنطاقين، وتستبدل أي قيم أرسلها الزائر:

| الترويسة | القيمة |
| --- | --- |
| `x-k4t-edge-proof` | سر عشوائي (32 بايت، 64 خانة hex صغيرة) |
| `x-k4t-edge-address` | التعبير `to_string(ip.src)` |
| `x-k4t-edge-country` | التعبير `ip.src.country` |

يُحفظ السر نفسه في متغير Vercel الخاص بالخادم `CLOUDFLARE_PROXY_SECRET` من النوع Sensitive، في البيئة المعنية فقط. بيئة staging في المشروع الحالي تستخدم هدف Production في Vercel. لا يُحفظ السر في Git ولا يُطبع في سجلات الأدوات. يستعمل `src/lib/request-network.ts` مقارنة ثابتة الزمن، ويتحقق من عنوان IPv4/IPv6 ومن شكل رمز الدولة، ويستهلك الترويسات الخاصة قبل تمرير الطلب داخل Next.js. يستعمل `src/proxy.ts` القيم للتحقق من الأجهزة ويوقعها بالمفتاح المستقل `DEVICE_SIGNING_SECRET` الموجود سابقًا في Vercel وSupabase Vault.

عند غياب إثبات Cloudflare أو عدم مطابقته، يستخدم الخادم ترويسات Vercel المولدة من المنصة (`x-real-ip` و`x-vercel-ip-country`) في بيئة Vercel، ما يحافظ على الاتصال المباشر والرجوع إلى DNS-only. محليًا لا تُوثق بيانات الشبكة القادمة من العميل. إثبات مطابق مع بيانات ناقصة أو غير صالحة ينتج قيمًا مجهولة لتلك الحقول، دون استبدالها بعنوان Cloudflare. يجب التحقيق في أي خلل في قاعدة الإثبات عقب التفعيل لضمان عدم تسجيل عناوين نقاط Cloudflare على أنها عناوين مشتركين.

## ترتيب الإعداد والتفعيل

1. تأكد أن النطاقين مرتبطان بمشروع Vercel وأن شهادتي TLS المقدمتين من الأصل صالحتان باستخدام اسم النطاق في Host وSNI. لا تغيّر عناوين الأصل أو الربط.
2. اضبط المتغير الخاص بـ Vercel، وانشر الكود من خلال CI ثم فرع `staging`. تحقق من حالة READY للمراجعة التي تتضمن التحقق من الإثبات.
3. في Cloudflare اضبط SSL/TLS على **Full (strict)** وتأكد من صلاحية Universal SSL. اترك Always Use HTTPS غير مفعّل بحيث تبقى طلبات `http://<domain>/.well-known/acme-challenge/*` قابلة للتمرير إلى Vercel؛ لا تضف تحويلات أو تحديات على مسارات التحقق أو التخزين المؤقت لـ `https://<domain>/.well-known/vercel/*`.
4. أضف القواعد الثلاث في المنطقة `king4trade.com` باستخدام التعبير `http.host in {"king4trade.com" "www.king4trade.com"}`. قيد قاعدة الطلب أيضًا بـ `ssl` حتى لا يُرسل الإثبات في طلب HTTP إلى الأصل. عملية الترويسات هي `set` (تستبدل القيمة بالكامل).

   | المرحلة | الإجراء |
   | --- | --- |
   | `http_request_cache_settings` | `set_cache_settings` مع `cache: false` لجميع المسارات، بما فيها الملفات الثابتة |
   | `http_request_late_transform` | `rewrite` مع الترويسات الثلاث المبيّنة أعلاه |
   | `http_response_headers_transform` | `rewrite` مع `remove` لـ `x-vercel-id`, `x-vercel-cache`, `x-vercel-deployment-url`, `x-vercel-error`, `x-vercel-acme-ips`, `x-powered-by` والترويسات الخاصة الثلاث |

   Cloudflare يحدد `Server` بنفسه؛ لا تضف تغييرًا لهذه الترويسة. حافظ على ترويسات الأمان و`Cache-Control` و`Location` و`Set-Cookie`.

5. فعّل Proxied للسجلين A للنطاق الأساسي فقط (`216.198.79.1` و`64.29.17.1`) وسجل CNAME لـ `www` فقط (`9e8dfa79c7c477c1.vercel-dns-017.com`). احتفظ بالمحتوى نفسه وكل سجلات البريد بما فيها `rsend` في وضع DNS-only.
6. تحقق من DNS العام ومن HTTPS للنطاق الأساسي، وتحويل www إلى النطاق الأساسي، وHTTP والتحقق من الشهادات. افحص غياب ترويسات Vercel والإثبات ووجود `Server: cloudflare` و`CF-Ray` وحالة ذاكرة مؤقتة غير HIT، وترويسات الأمان كما كانت. اختبر الدخول وTurnstile ومفاتيح المرور على النطاق المعتاد، وقارن IP والدولة المسجلين لحساب اختبار مع اتصال الزائر الفعلي، بما في ذلك طلب يحمل ترويسات مزيفة.

## التراجع وتغيير السر

عند توقف الخدمة أو عدم صحة البيانات، أعد السجلين A وسجل CNAME المحددين إلى DNS-only فورًا. بذلك يختفي أثر قواعد Cloudflare عن حركة الموقع ويعود Vercel إلى استقبال اتصالات الزوار مباشرة. تحقق مجددًا من HTTPS وتسجيل بيانات الجهاز. يمكن إبقاء TLS الصارم والقواعد والمتغير الخاص استعدادًا لاستئناف التفعيل. إذا احتجت إلى إلغاء الإعداد نهائيًا، احذف القواعد الثلاث وحدها ثم احذف المتغير وأعد النشر. لا تغيّر مفتاح توقيع الأجهزة ولا بيانات البريد.

عند الاشتباه في تسرب إثبات Cloudflare، ارجع إلى DNS-only أولًا ثم أنشئ قيمة جديدة مستقلة، حدّث المتغير وقاعدة الطلب وأعد نشر Vercel وتحقق من توافقهما قبل إعادة التفعيل.

## مراجع

- [Vercel Reverse Proxy](https://vercel.com/docs/security/reverse-proxy)
- [Vercel request headers](https://vercel.com/docs/headers/request-headers)
- [Cloudflare request header transforms](https://developers.cloudflare.com/rules/transform/request-header-modification/)
- [Cloudflare response header transforms](https://developers.cloudflare.com/rules/transform/response-header-modification/)
- [Cloudflare Full (strict)](https://developers.cloudflare.com/ssl/origin-configuration/ssl-modes/full-strict/)
