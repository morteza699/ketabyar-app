/* ═══════════════════════════════════════════════════════════════
   کتاب‌یار — منطق کامل آفلاین‌اول
   طراح و برنامه‌نویس: مرتضی زیار
   • همهٔ داده‌ها در IndexedDB (BookReaderDB) — بدون هیچ سرور/ابر
   • بدون هیچ CDN یا کلید API ثابت؛ هوش مصنوعی اختیاری با کلید شخصی (localStorage)
   ═══════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  const APP_NAME = 'کتاب‌یار';
  const DB_NAME = 'BookReaderDB';
  const DB_VERSION = 1;
  const LS_BYOK = 'bookReader.byok';
  const SAMPLE_ID = 'sample-calm-1';
  const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

  const DEFAULT_PDF_ENHANCE = { contrast: 1.25, brightness: 1, deyellow: true, smartdark: false };
  const PDF_ZOOM_MIN = 0.5;
  const PDF_ZOOM_MAX = 2.5;
  const PDF_ZOOM_STEP = 0.25;
  const PDF_ZOOM_DEFAULT = 1;
  const PDF_CANVAS_MAX_DIM = 4096;       // سقف بُعد canvas برای iOS Safari
  const PDF_CANVAS_MAX_AREA = 12000000;  // سقف مساحت پیکسل canvas (~۱۲ مگاپیکسل)
  const DEFAULT_SETTINGS = {
    theme: 'light',
    font: 'vazir',
    fontSize: 18,
    lineHeight: 1.9,
    width: 680,
    dir: 'rtl',
    dailyGoal: 20,
    seedDone: false,
    pdfEnhance: Object.assign({}, DEFAULT_PDF_ENHANCE),
  };

  const FORMAT_LABELS = { pdf: 'PDF', epub: 'EPUB', txt: 'متن', md: 'متن', sample: 'نمونه' };
  const AI_MODE_LABELS = { simple: 'ساده توضیح بده', example: 'مثال بزن', grammar: 'ترجمه + گرامر' };
  const AI_PRESETS = {
    none: { endpoint: '', model: '' },
    openai: { endpoint: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
    openrouter: { endpoint: 'https://openrouter.ai/api/v1', model: 'openai/gpt-4o-mini' },
    gemini: { endpoint: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-2.5-flash' },
    custom: { endpoint: '', model: '' },
  };
  const AI_PROVIDER_LABELS = {
    none: 'بدون سرویس',
    openai: 'OpenAI',
    openrouter: 'OpenRouter',
    gemini: 'Google Gemini',
    custom: 'سرویس سازگار با OpenAI',
  };
  const THEME_COLORS = { light: '#9A5B25', sepia: '#96551F', dark: '#1D1917', oled: '#000000' };
  const PDF_MOJIBAKE_NOTICE = 'لایهٔ متنی این PDF رمزگذاری قدیمی یا نامعتبر دارد؛ برای خواندن بی‌دردسر با ظاهر اصلی و فیلترهای بهبود باز شد.';

  /* ─────────────── ابزارهای کوچک ─────────────── */
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  function faNum(v) {
    return String(v).replace(/[0-9]/g, (d) => FA_DIGITS[+d]);
  }
  function faNumStr(v) {
    return faNum(String(v)).replace(/\./g, '٫');
  }
  const nf1 = (() => { try { return new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 1 }); } catch (e) { return null; } })();
  function fmtAmount(n) {
    if (nf1) { try { return nf1.format(n); } catch (e) {} }
    return faNumStr(n);
  }
  function formatBytes(bytes) {
    const b = Math.max(0, Number(bytes) || 0);
    if (b < 1024) return faNum(Math.round(b)) + ' بایت';
    if (b < 1024 * 1024) return fmtAmount(Math.round(b / 1024)) + ' کیلوبایت';
    return fmtAmount(b / (1024 * 1024)) + ' مگابایت';
  }
  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }
  const escapeAttr = escapeHtml;

  function uid(prefix) {
    return (prefix || 'id') + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  }
  function debounce(fn, ms) {
    let t = null;
    return function (...args) {
      clearTimeout(t);
      t = setTimeout(() => fn.apply(this, args), ms);
    };
  }
  function clamp(n, a, b) { return Math.max(a, Math.min(b, n)); }
  function todayKey() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function faDate(ts) {
    try { return new Intl.DateTimeFormat('fa-IR', { year: 'numeric', month: 'long', day: 'numeric' }).format(new Date(ts)); }
    catch (e) { return ''; }
  }
  function faDateTime(ts) {
    try { return new Intl.DateTimeFormat('fa-IR', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(ts)); }
    catch (e) { return ''; }
  }
  function sanitizeFilename(name) {
    return String(name || 'book').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 60) || 'book';
  }
  function titleFromFilename(name) {
    return String(name || '').replace(/\.[^.]+$/, '').replace(/[_\-]+/g, ' ').replace(/\s+/g, ' ').trim() || 'کتاب بدون نام';
  }
  function detectLanguage(text) {
    const s = String(text || '').slice(0, 4000);
    const fa = (s.match(/[\u0600-\u06FF]/g) || []).length;
    const la = (s.match(/[A-Za-z]/g) || []).length;
    return fa >= la ? 'fa' : 'en';
  }
  function unitLabel(book) {
    return book && book.format === 'pdf' ? 'صفحه' : 'فصل';
  }
  function applyReaderUnitLabels(book) {
    const isPdf = !!(book && book.format === 'pdf');
    const prevLabel = isPdf ? 'صفحهٔ قبلی' : 'فصل قبلی';
    const nextLabel = isPdf ? 'صفحهٔ بعدی' : 'فصل بعدی';
    const nav = $('#chapter-nav');
    if (nav) nav.setAttribute('aria-label', isPdf ? 'پیمایش صفحه‌ها' : 'پیمایش فصل‌ها');
    [['#btn-prev-chapter', prevLabel], ['#btn-next-chapter', nextLabel]].forEach(([sel, label]) => {
      const btn = $(sel);
      if (!btn) return;
      const span = btn.querySelector('span');
      if (span) span.textContent = label;
      btn.setAttribute('aria-label', label);
    });
    [['#dock-prev', prevLabel], ['#dock-next', nextLabel]].forEach(([sel, label]) => {
      const btn = $(sel);
      if (!btn) return;
      btn.setAttribute('aria-label', label);
      btn.title = label;
    });
  }
  function pickPalette(seed) {
    let h = 0;
    const s = String(seed || '');
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return h % 7;
  }
  function downloadFile(name, content, mime) {
    const blob = content instanceof Blob ? content : new Blob([content], { type: mime || 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { try { a.remove(); URL.revokeObjectURL(url); } catch (e) {} }, 1500);
  }

  function toast(message, type, ms) {
    const box = $('#toasts');
    if (!box) return;
    const el = document.createElement('div');
    el.className = 'toast' + (type ? ' ' + type : '');
    el.textContent = message;
    box.appendChild(el);
    while (box.children.length > 3) box.firstElementChild.remove();
    setTimeout(() => {
      el.classList.add('out');
      setTimeout(() => el.remove(), 340);
    }, ms || 3200);
  }

  /* ─────────────── لایهٔ IndexedDB ─────────────── */
  let dbPromise = null;
  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('books')) db.createObjectStore('books', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('files')) db.createObjectStore('files', { keyPath: 'bookId' });
        if (!db.objectStoreNames.contains('chapters')) db.createObjectStore('chapters', { keyPath: 'bookId' });
        if (!db.objectStoreNames.contains('bookmarks')) {
          const s = db.createObjectStore('bookmarks', { keyPath: 'id' });
          s.createIndex('by_book', 'bookId');
        }
        if (!db.objectStoreNames.contains('highlights')) {
          const s = db.createObjectStore('highlights', { keyPath: 'id' });
          s.createIndex('by_book', 'bookId');
        }
        if (!db.objectStoreNames.contains('aiQueue')) {
          const s = db.createObjectStore('aiQueue', { keyPath: 'id' });
          s.createIndex('by_book', 'bookId');
        }
        if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings', { keyPath: 'key' });
        if (!db.objectStoreNames.contains('readingLog')) db.createObjectStore('readingLog', { keyPath: 'date' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }
  function reqToPromise(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  async function dbGetAll(store) {
    const db = await openDB();
    return reqToPromise(db.transaction(store, 'readonly').objectStore(store).getAll());
  }
  async function dbGet(store, key) {
    const db = await openDB();
    return reqToPromise(db.transaction(store, 'readonly').objectStore(store).get(key));
  }
  async function dbPut(store, value) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const t = db.transaction(store, 'readwrite');
      t.objectStore(store).put(value);
      t.oncomplete = () => resolve(true);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error || new Error('transaction aborted'));
    });
  }
  async function dbDelete(store, key) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const t = db.transaction(store, 'readwrite');
      t.objectStore(store).delete(key);
      t.oncomplete = () => resolve(true);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error || new Error('transaction aborted'));
    });
  }
  async function deleteBookEverywhere(bookId) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const t = db.transaction(['books', 'files', 'chapters', 'bookmarks', 'highlights', 'aiQueue'], 'readwrite');
      t.objectStore('books').delete(bookId);
      t.objectStore('files').delete(bookId);
      t.objectStore('chapters').delete(bookId);
      ['bookmarks', 'highlights', 'aiQueue'].forEach((store) => {
        const req = t.objectStore(store).index('by_book').openCursor(IDBKeyRange.only(bookId));
        req.onsuccess = () => {
          const cur = req.result;
          if (cur) { cur.delete(); cur.continue(); }
        };
      });
      t.oncomplete = () => resolve(true);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error || new Error('transaction aborted'));
    });
  }

  async function computeStorageUsage() {
    const [files, chapters, books, bookmarks, highlights, aiQueue, settings, readingLog] = await Promise.all([
      dbGetAll('files'), dbGetAll('chapters'), dbGetAll('books'), dbGetAll('bookmarks'),
      dbGetAll('highlights'), dbGetAll('aiQueue'), dbGetAll('settings'), dbGetAll('readingLog'),
    ]);
    const sizeOf = (v) => new Blob([JSON.stringify(v)]).size;
    let total = 0;
    for (const f of files) total += f && f.blob && typeof f.blob.size === 'number' ? f.blob.size : 0;
    for (const c of chapters) total += sizeOf(c.list || []);
    total += sizeOf(books) + sizeOf(bookmarks) + sizeOf(highlights) + sizeOf(aiQueue) + sizeOf(settings) + sizeOf(readingLog);
    return total;
  }

  /* ─────────────── وضعیت برنامه ─────────────── */
  const state = {
    books: [],
    bookmarks: [],
    highlights: [],
    aiQueue: [],
    readingLog: {},
    settings: Object.assign({}, DEFAULT_SETTINGS, { pdfEnhance: Object.assign({}, DEFAULT_PDF_ENHANCE) }),
    byok: { provider: 'none', endpoint: '', model: '', key: '' },
    filter: 'all',
    searchQuery: '',
    currentBook: null,
    chapters: [],
    chapterOffsets: [],
    chapterIndex: 0,
    currentOffset: 0,
    currentPage: 1,
    viewMode: 'reflow',
    pdfDoc: null,
    pdfDocBookId: null,
    pdfObserver: null,
    pdfEnhance: Object.assign({}, DEFAULT_PDF_ENHANCE),
    pdfZoom: PDF_ZOOM_DEFAULT,
    pdfRenderToken: 0,
    drawerTab: 'toc',
    inBookSearch: '',
    searchResults: [],
    searchFlash: null,
    pendingSelection: null,
    pendingHlId: null,
    selectionShownAt: 0,
    readingTimer: null,
    readingSecondsPending: 0,
    lastActivity: Date.now(),
    reflowResolve: null,
    confirmResolve: null,
    aiSheetCtx: null,
    aiLastAnswer: null,
    tts: { speaking: false, queue: [], idx: 0 },
    saveTimer: null,
  };

  /* ─────────────── کتاب نمونهٔ داخلی ─────────────── */
  const SAMPLE_BOOK = {
    id: SAMPLE_ID,
    title: 'سکوت میان سطرها',
    author: 'کتاب نمونهٔ کتاب‌یار',
    chapters: [
      {
        title: 'فصل اول — باران و پنجره',
        blocks: [
          { t: 'p', text: 'باران از بعدازظهر شروع شده بود؛ همان باران آرام پاییزی که پنجره‌ها را مه‌آلود می‌کند و خیابان را بوی خاک خیس می‌دهد. مریم چراغ مطالعهٔ کوچکش را روشن کرد، فنجان چای را کنار دستش گذاشت و کتاب کهنه‌ای را که دیروز از قفسهٔ اتاق زیرشیروانی پیدا کرده بود، باز کرد.' },
          { t: 'p', text: 'جلد کتاب کاهی بود و بوی کاغذ کهنه می‌داد؛ همان بویی که آدم را به سال‌های دور می‌برد، به کتابخانهٔ مدرسه و به تابستان‌های بی‌عجله.' },
          { t: 'quote', text: '«آدم‌ها برای فرار از هیاهو کتاب نمی‌خوانند؛ برای پیدا کردن خودشان می‌خوانند.»' },
          { t: 'p', text: 'مریم لبخند زد. این جملهٔ ساده، مثل کلیدی کوچک، قفلی قدیمی را در ذهنش باز کرد. تلفنش را کنار گذاشت، نوتیفیکیشن‌ها را خاموش کرد و برای اولین بار بعد از ماه‌ها، بیست دقیقهٔ تمام فقط خواند.' },
          { t: 'p', text: 'هیچ‌کس از او چیزی نخواست. هیچ صفحه‌ای منتظر جوابش نبود. فقط کاغذ بود و کلمه‌ها و صدای باران روی شیشه.' },
          { t: 'p', text: 'وقتی سرش را بلند کرد، چراغ‌های خیابان روشن شده بود و باران بند آمده بود. حس کرد چیزی در سینه‌اش سبک شده است؛ انگار آدم‌ها و کتاب‌ها هر دو منتظر همین سکوت کوچک بودند.' },
        ],
      },
      {
        title: 'فصل دوم — کتاب‌فروشی سر کوچه',
        blocks: [
          { t: 'p', text: 'صبح روز بعد، مریم راهش را کج کرد و سراغ کتاب‌فروشی کوچک سر کوچه رفت؛ همان مغازه‌ای که ویترینش همیشه پر از کتاب‌های کهنه و جلدهای رنگ‌ورو بود و بوی کاغذ از در نیمه‌بازش بیرون می‌زد.' },
          { t: 'p', text: 'پیرمرد پشت پیشخوان، عینکش را بالا زد و پرسید: «دنبال چه می‌گردی؟» مریم گفت: «نمی‌دانم. فقط دنبال کتابی‌ام که دلم را آرام کند.» پیرمرد خندید: «این سخت‌ترین سفارش دنیاست.» بعد به قفسهٔ کنار پنجره اشاره کرد و گفت: «آن‌جا کتاب‌هایی هستند که کمتر کسی سراغشان می‌رود؛ اما هر کدامشان یک دوست مهربان‌اند.»' },
          { t: 'p', text: 'مریم میان قفسه‌ها راه افتاد. انگشتش روی عطف کتاب‌ها کشیده می‌شد و چشمش دنبال اسمی آشنا می‌گشت. بالاخره کتاب کوچک سبزرنگی را برداشت؛ جلدش ساده بود و فقط یک برگ رویش نقاشی شده بود.' },
          { t: 'quote', text: '«کتاب‌ها هیچ‌وقت فرار نمی‌کنند. صبور منتظر می‌مانند و هر وقت آماده باشی، همان صفحه‌ای را باز می‌کنند که باید.»' },
          { t: 'p', text: 'مریم کتاب را خرید و با بسته‌ای کوچک از مغازه بیرون آمد. حس عجیبی داشت؛ مثل کسی که بعد از مدت‌ها به خانه برگشته است.' },
          { t: 'p', text: 'آن روز فهمید خواندن فقط عبور از کلمه‌ها نیست؛ گفت‌وگویی است آرام با کسی که سال‌ها پیش از ما به همین سؤال‌ها فکر کرده است.' },
        ],
      },
      {
        title: 'فصل سوم — آرامش میان سطرها',
        blocks: [
          { t: 'p', text: 'از آن روز به بعد، خواندن بخشی از روز مریم شد؛ نه کاری که باید انجام دهد، بلکه دیداری که دلش می‌خواست. صبح‌ها چند صفحه با چای، و شب‌ها چند سطر با صدای باران.' },
          { t: 'p', text: 'او فهمید آرامش جایی دور از این دنیا نیست؛ میان سطرهای یک کتاب خوب پنهان است، درست همان‌جا که هیچ صدای دیگری راه ندارد. آن‌جا نه خبری هست، نه پیامی، نه عجله‌ای؛ فقط کاغذ است و نور و کلمه‌ها.' },
          { t: 'p', text: 'معمولاً هر شب پیش از خواب، کتابش را باز می‌کرد و از خودش می‌پرسید: «امروز کدام جمله را دوست داشتم؟» گاهی جمله‌ای را زیرش خط می‌کشید و گاهی کنارش یادداشت کوچکی می‌نوشت؛ یادداشت‌هایی که کم‌کم دفتری شد از آرامش‌های خودش.' },
          { t: 'p', text: 'مریم یاد گرفت لازم نیست همهٔ کتاب‌ها را تمام کند. بعضی کتاب‌ها را باید آهسته خواند، بعضی را می‌شود کنار گذاشت، و بعضی را باید سال‌ها بعد دوباره باز کرد؛ چون خودِ آدم عوض شده است.' },
          { t: 'quote', text: '«آرامش همین‌جاست؛ میان سطرها، درست پشت همین کاغذهای کهنه.»' },
          { t: 'p', text: 'و هر وقت که روزها شلوغ می‌شد و ذهنش جا نمی‌شد، همین کتاب کوچک سبزرنگ را باز می‌کرد؛ چند سطر می‌خواند، نفس عمیقی می‌کشید و می‌گفت: «خب، حالا ادامه می‌دهیم.»' },
        ],
      },
    ],
  };

  /* ─────────────── تنظیمات و BYOK ─────────────── */
  function loadByok() {
    try {
      const raw = localStorage.getItem(LS_BYOK);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          state.byok = Object.assign({ provider: 'none', endpoint: '', model: '', key: '' }, parsed);
        }
      }
    } catch (e) { /* localStorage inaccessible */ }
  }
  function saveByok() {
    try { localStorage.setItem(LS_BYOK, JSON.stringify(state.byok)); } catch (e) {}
  }
  function aiConfigured() {
    const b = state.byok;
    return !!(b && b.provider && b.provider !== 'none' && String(b.key || '').trim() && String(b.endpoint || '').trim() && String(b.model || '').trim());
  }
  function aiProviderLabel() { return AI_PROVIDER_LABELS[state.byok.provider] || state.byok.provider || 'هوش مصنوعی'; }

  function applySettings() {
    const theme = state.settings.theme || 'light';
    document.documentElement.dataset.theme = theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', THEME_COLORS[theme] || '#9A5B25');
    const fontMap = {
      vazir: "'Vazirmatn', system-ui, -apple-system, 'Segoe UI', Tahoma, sans-serif",
      sans: "system-ui, -apple-system, 'Segoe UI', Tahoma, Arial, sans-serif",
      serif: "Georgia, 'Times New Roman', 'Noto Naskh Arabic', 'Vazirmatn', serif",
    };
    const rc = $('#reader-content');
    if (rc) {
      rc.style.setProperty('--reader-size', (Number(state.settings.fontSize) || 18) + 'px');
      rc.style.setProperty('--reader-lh', String(Number(state.settings.lineHeight) || 1.9));
      rc.style.setProperty('--reader-width', (Number(state.settings.width) || 680) + 'px');
      rc.style.setProperty('--reader-font', fontMap[state.settings.font] || fontMap.vazir);
      rc.dir = state.settings.dir === 'ltr' ? 'ltr' : 'rtl';
    }
    syncPrefsUI();
  }

  function syncPrefsUI() {
    const s = state.settings;
    $$('[data-theme-pick]').forEach((b) => b.classList.toggle('is-active', b.dataset.themePick === s.theme));
    $$('[data-font-pick]').forEach((b) => b.classList.toggle('is-active', b.dataset.fontPick === s.font));
    $$('[data-dir-pick]').forEach((b) => b.classList.toggle('is-active', b.dataset.dirPick === (s.dir === 'ltr' ? 'ltr' : 'rtl')));
    const setRange = (id, val) => { const el = document.getElementById(id); if (el) el.value = String(val); };
    const setOut = (id, txt) => { const el = document.getElementById(id); if (el) el.textContent = txt; };
    setRange('pref-font-size', s.fontSize); setOut('pref-font-size-val', faNum(s.fontSize) + 'px');
    setRange('pref-line-height', s.lineHeight); setOut('pref-line-height-val', faNumStr(Number(s.lineHeight).toFixed(2).replace(/0+$/, '').replace(/\.$/, '')));
    setRange('pref-width', s.width); setOut('pref-width-val', faNum(s.width) + 'px');
    setRange('pref-goal', s.dailyGoal); setOut('pref-goal-val', faNum(s.dailyGoal) + ' دقیقه');
    applyPdfEnhanceUI();
  }

  function saveSetting(key, value, opts) {
    state.settings[key] = value;
    if (!opts || opts.apply !== false) applySettings();
    if (opts && opts.debounced) return;
    dbPut('settings', { key: key, value: value }).catch(() => {});
  }
  const persistSettingDebounced = debounce((key, value) => { dbPut('settings', { key: key, value: value }).catch(() => {}); }, 220);

  async function loadSettingsFromDB() {
    try {
      const rows = await dbGetAll('settings');
      const loaded = {};
      rows.forEach((r) => { loaded[r.key] = r.value; });
      state.settings = Object.assign({}, DEFAULT_SETTINGS, loaded);
      state.settings.pdfEnhance = Object.assign({}, DEFAULT_PDF_ENHANCE, loaded.pdfEnhance || {});
      state.pdfEnhance = Object.assign({}, state.settings.pdfEnhance);
    } catch (e) {
      console.warn('settings load failed', e);
    }
  }

  /* ─────────────── بارگذاری وضعیت ─────────────── */
  async function reloadAllState() {
    const [books, bookmarks, highlights, aiQueue, settingsRows, readingLogRows] = await Promise.all([
      dbGetAll('books'), dbGetAll('bookmarks'), dbGetAll('highlights'),
      dbGetAll('aiQueue'), dbGetAll('settings'), dbGetAll('readingLog'),
    ]);
    state.books = books.sort((a, b) => (b.lastOpenedAt || 0) - (a.lastOpenedAt || 0) || (b.createdAt || 0) - (a.createdAt || 0));
    state.bookmarks = bookmarks;
    state.highlights = highlights;
    state.aiQueue = aiQueue;
    const loaded = {};
    settingsRows.forEach((r) => { loaded[r.key] = r.value; });
    state.settings = Object.assign({}, DEFAULT_SETTINGS, loaded);
    state.settings.pdfEnhance = Object.assign({}, DEFAULT_PDF_ENHANCE, loaded.pdfEnhance || {});
    state.readingLog = {};
    readingLogRows.forEach((r) => { state.readingLog[r.date] = r; });
    state.pdfEnhance = Object.assign({}, DEFAULT_PDF_ENHANCE, state.settings.pdfEnhance || {});
    applySettings();
    updateQueueBadges();
  }

  async function seedSampleIfNeeded() {
    if (state.settings.seedDone) return;
    const existing = await dbGet('books', SAMPLE_ID);
    if (!existing) await createSampleBookRecord(false);
    await dbPut('settings', { key: 'seedDone', value: true });
    state.settings.seedDone = true;
  }

  async function createSampleBookRecord(showToast) {
    const now = Date.now();
    const chapters = SAMPLE_BOOK.chapters.map((c) => ({
      title: c.title,
      blocks: c.blocks.map((b) => ({ t: b.t, text: b.text })),
    }));
    const totalChars = chapters.reduce((n, c) => n + c.blocks.reduce((m, b) => m + b.text.length, 0), 0);
    const book = {
      id: SAMPLE_ID,
      title: SAMPLE_BOOK.title,
      author: SAMPLE_BOOK.author,
      format: 'sample',
      source: 'sample',
      sourceUrl: null,
      fileName: null,
      mime: 'text/plain',
      size: new Blob([JSON.stringify(chapters)]).size,
      palette: 'sample',
      isSample: true,
      createdAt: now,
      updatedAt: now,
      lastOpenedAt: 0,
      viewMode: 'reflow',
      hasReflow: true,
      pdfPages: 0,
      pdfHasText: false,
      language: 'fa',
      totalChars: totalChars,
      chapterCount: chapters.length,
      progress: 0,
      lastChapter: 0,
      lastOffset: 0,
      lastPage: 1,
      finished: false,
    };
    await dbPut('books', book);
    await dbPut('chapters', { bookId: SAMPLE_ID, list: chapters });
    const idx = state.books.findIndex((b) => b.id === SAMPLE_ID);
    if (idx >= 0) state.books[idx] = book; else state.books.push(book);
    if (showToast) {
      toast('کتاب نمونه دوباره به کتابخانه اضافه شد ✓', 'success');
      renderLibrary();
      await updateStorageDisplay();
    }
    return book;
  }

  /* ═══════════════ تجزیه‌گرهای کتاب ═══════════════ */
  function cleanInline(s) {
    return String(s || '')
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/\*([^*]+)\*/g, '$1')
      .replace(/__([^_]+)__/g, '$1')
      .replace(/_([^_]+)_/g, '$1')
      .replace(/~~([^~]+)~~/g, '$1')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function parseMarkdownDoc(text, fallbackTitle) {
    const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
    const firstNonEmpty = lines.findIndex((l) => l.trim() !== '');
    const firstH1 = lines.findIndex((l) => /^#\s+/.test(l));
    const h2Lines = lines.filter((l) => /^##\s+/.test(l));
    let docTitle = '';
    let chapterLevel = 1;
    if (firstH1 >= 0 && firstH1 === firstNonEmpty && h2Lines.length > 0) {
      docTitle = cleanInline(lines[firstH1].replace(/^#\s+/, '').replace(/\s*#*\s*$/, ''));
      chapterLevel = 2;
    }
    const chapters = [];
    let cur = null;
    let para = [];
    let inCode = false;
    let codeLines = [];
    const startChapter = (title) => {
      cur = { title: title || fallbackTitle || 'متن کامل', blocks: [] };
      chapters.push(cur);
    };
    const addBlock = (b) => {
      if (!b.text || !String(b.text).trim()) return;
      if (!cur) startChapter(docTitle || fallbackTitle || 'متن کامل');
      cur.blocks.push(b);
    };
    const flushPara = () => {
      if (!para.length) return;
      const t = cleanInline(para.join(' '));
      para = [];
      if (t) addBlock({ t: 'p', text: t });
    };
    for (let i = 0; i < lines.length; i++) {
      if (i === firstH1 && docTitle) continue;
      const raw = lines[i];
      const line = raw.replace(/\s+$/, '');
      if (line.trim().startsWith('```')) {
        flushPara();
        if (inCode) { addBlock({ t: 'pre', text: codeLines.join('\n') }); codeLines = []; inCode = false; }
        else inCode = true;
        continue;
      }
      if (inCode) { codeLines.push(raw); continue; }
      const chapterRe = chapterLevel === 2 ? /^##\s+(.+?)\s*#*$/ : /^#\s+(.+?)\s*#*$/;
      const chapterMatch = line.match(chapterRe);
      if (chapterMatch) { flushPara(); startChapter(cleanInline(chapterMatch[1])); continue; }
      const subHeading = chapterLevel === 2 ? line.match(/^###\s+(.+?)\s*#*$/) : line.match(/^##\s+(.+?)\s*#*$/);
      if (subHeading) { flushPara(); addBlock({ t: 'h', text: cleanInline(subHeading[1]) }); continue; }
      const sub3 = chapterLevel === 2 ? line.match(/^####+\s+(.+?)\s*#*$/) : line.match(/^###+\s+(.+?)\s*#*$/);
      if (sub3) { flushPara(); addBlock({ t: 'h3', text: cleanInline(sub3[1]) }); continue; }
      const q = line.match(/^>\s?(.*)$/);
      if (q) { flushPara(); addBlock({ t: 'quote', text: cleanInline(q[1]) }); continue; }
      const li = line.match(/^\s*[-*+]\s+(.+)$/) || line.match(/^\s*\d+[.)]\s+(.+)$/);
      if (li) { flushPara(); addBlock({ t: 'li', text: cleanInline(li[1]) }); continue; }
      if (line.trim() === '') { flushPara(); continue; }
      if (/^(-{3,}|\*{3,}|_{3,})$/.test(line.trim())) { flushPara(); continue; }
      para.push(line.trim());
    }
    flushPara();
    if (inCode && codeLines.length) addBlock({ t: 'pre', text: codeLines.join('\n') });
    const clean = chapters.filter((c) => c.blocks.length > 0);
    if (!clean.length) {
      const paras = String(text).split(/\n\s*\n/).map((p) => p.replace(/\s+/g, ' ').trim()).filter(Boolean);
      return { title: docTitle, chapters: [{ title: docTitle || fallbackTitle || 'متن کامل', blocks: paras.length ? paras.map((t) => ({ t: 'p', text: t })) : [{ t: 'p', text: String(text).trim() || '—' }] }] };
    }
    return { title: docTitle, chapters: clean };
  }

  function parseTxt(text, fallbackTitle) {
    const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
    const chapterRe = /^(?:فصل|بخش|پرده|باب|Chapter|Part)(?:\s|$|[—\-:])[^\n]{0,60}$/i;
    const isHeading = (t) => t && t.length <= 60 && chapterRe.test(t) && !/[.!؟?]$/.test(t);
    const hasChapters = lines.some((l) => isHeading(l.trim()));
    if (!hasChapters) {
      const paras = String(text).split(/\n\s*\n/).map((p) => p.replace(/\s+/g, ' ').trim()).filter(Boolean);
      const blocks = (paras.length ? paras : [String(text).trim()]).filter(Boolean).map((t) => ({ t: 'p', text: t }));
      return [{ title: 'متن کامل', blocks: blocks.length ? blocks : [{ t: 'p', text: '—' }] }];
    }
    const chapters = [];
    let cur = null;
    let para = [];
    const ensureCur = () => { if (!cur) { cur = { title: 'آغاز کتاب', blocks: [] }; chapters.push(cur); } return cur; };
    const flush = () => {
      if (!para.length) return;
      const t = para.join(' ').replace(/\s+/g, ' ').trim();
      para = [];
      if (t) ensureCur().blocks.push({ t: 'p', text: t });
    };
    for (const raw of lines) {
      const t = raw.trim();
      if (isHeading(t)) { flush(); cur = { title: t, blocks: [] }; chapters.push(cur); continue; }
      if (!t) { flush(); continue; }
      para.push(t);
    }
    flush();
    const clean = chapters.filter((c) => c.blocks.length > 0);
    return clean.length ? clean : [{ title: 'متن کامل', blocks: [{ t: 'p', text: String(text).trim() || '—' }] }];
  }

  function decodeTextBuffer(buf) {
    let t = new TextDecoder('utf-8', { fatal: false }).decode(buf);
    const bad = (t.match(/\uFFFD/g) || []).length;
    if (bad > 3 && bad / Math.max(1, t.length) > 0.004) {
      try {
        const alt = new TextDecoder('windows-1256').decode(buf);
        if ((alt.match(/\uFFFD/g) || []).length < bad) t = alt;
      } catch (e) {}
    }
    return t.replace(/^\uFEFF/, '');
  }

  function normalizeZipPath(p) {
    const parts = [];
    String(p || '').split('/').forEach((seg) => {
      if (!seg || seg === '.') return;
      if (seg === '..') parts.pop(); else parts.push(seg);
    });
    return parts.join('/');
  }

  async function parseEpub(blob) {
    if (typeof JSZip === 'undefined') throw new Error('کتابخانهٔ JSZip بارگذاری نشد');
    const zip = await JSZip.loadAsync(blob);
    const findFile = (path) => {
      const clean = String(path || '').replace(/^\.?\//, '');
      if (zip.file(clean)) return zip.file(clean);
      const lower = clean.toLowerCase();
      const key = Object.keys(zip.files).find((k) => k.toLowerCase() === lower);
      return key ? zip.file(key) : null;
    };
    const container = findFile('META-INF/container.xml');
    let opfPath = null;
    if (container) {
      const xml = await container.async('string');
      const doc = new DOMParser().parseFromString(xml, 'application/xml');
      const rf = doc.getElementsByTagName('rootfile')[0] || doc.getElementsByTagNameNS('*', 'rootfile')[0];
      if (rf) opfPath = rf.getAttribute('full-path');
    }
    if (!opfPath) {
      const k = Object.keys(zip.files).find((k) => k.toLowerCase().endsWith('.opf'));
      if (k) opfPath = k;
    }
    if (!opfPath) throw new Error('ساختار فایل EPUB پیدا نشد');
    const opfFile = findFile(opfPath);
    if (!opfFile) throw new Error('فایل OPF در EPUB پیدا نشد');
    const opf = new DOMParser().parseFromString(await opfFile.async('string'), 'application/xml');
    const byTag = (name) => Array.from(opf.getElementsByTagNameNS('*', name));
    const metaTitle = ((byTag('title')[0] && byTag('title')[0].textContent) || '').trim();
    const metaAuthor = ((byTag('creator')[0] && byTag('creator')[0].textContent) || '').trim();
    const baseDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';
    const manifest = {};
    byTag('item').forEach((item) => {
      manifest[item.getAttribute('id')] = {
        href: item.getAttribute('href') || '',
        mediaType: item.getAttribute('media-type') || '',
        properties: item.getAttribute('properties') || '',
      };
    });
    const spine = byTag('itemref').map((ir) => manifest[ir.getAttribute('idref')]).filter(Boolean);
    const chapters = [];
    for (let i = 0; i < spine.length; i++) {
      const item = spine[i];
      if (!/html|xml/i.test(item.mediaType) && !/\.x?html?$/i.test(item.href)) continue;
      let href = item.href.split('#')[0];
      try { href = decodeURIComponent(href); } catch (e) {}
      const file = findFile(normalizeZipPath(baseDir + href)) || findFile(href);
      if (!file) continue;
      const html = await file.async('string');
      const doc = new DOMParser().parseFromString(html, 'text/html');
      doc.querySelectorAll('script,style,nav,svg').forEach((n) => n.remove());
      const blocks = [];
      let heading = '';
      const body = doc.body || doc.documentElement;
      if (!body) continue;
      const pushText = (tag, text) => {
        const t = String(text || '').replace(/\s+/g, ' ').trim();
        if (t) blocks.push({ t: tag, text: t });
      };
      const walk = (node) => {
        Array.from(node.childNodes).forEach((child) => {
          if (child.nodeType === 3) {
            pushText('p', child.textContent);
            return;
          }
          if (child.nodeType !== 1) return;
          const tag = child.tagName.toLowerCase();
          if (['script', 'style', 'nav', 'svg', 'figure'].includes(tag)) return;
          if (/^h[1-6]$/.test(tag)) {
            const t = child.textContent.replace(/\s+/g, ' ').trim();
            if (t) {
              if (!heading) heading = t;
              const lvl = parseInt(tag.slice(1), 10);
              blocks.push({ t: lvl <= 2 ? 'h' : 'h3', text: t });
            }
            return;
          }
          if (tag === 'p') { pushText('p', child.textContent); return; }
          if (tag === 'blockquote') { pushText('quote', child.textContent); return; }
          if (tag === 'li') { pushText('li', child.textContent); return; }
          if (tag === 'pre') { const t = child.textContent.replace(/\s+$/, ''); if (t.trim()) blocks.push({ t: 'pre', text: t }); return; }
          if (tag === 'img') return;
          if (['span', 'a', 'em', 'strong', 'i', 'b', 'small'].includes(tag)) { pushText('p', child.textContent); return; }
          // div, section, article, ul, ol, table, body-ish containers → recurse
          walk(child);
        });
      };
      walk(body);
      const chapterTitle = heading || ((doc.title || '').trim()) || ('فصل ' + faNum(i + 1));
      if (blocks.length) chapters.push({ title: chapterTitle, blocks });
    }
    if (!chapters.length) throw new Error('هیچ متنی در این EPUB پیدا نشد');
    return { title: metaTitle, author: metaAuthor, chapters };
  }

  /* ─────────────── PDF با pdf.js محلی ─────────────── */
  function configurePdfJs() {
    if (window.pdfjsLib && window.pdfjsLib.GlobalWorkerOptions) {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = './vendor/pdf.worker.min.js';
    }
  }

  /* ─────────────── دروازهٔ کیفیت لایهٔ متنی PDF (تشخیص Mojibake) ─────────────── */
  const PDF_QUALITY_PERSIAN = '\u0621-\u064A\u067E\u0686\u0698\u06AF\u06A9\u06CC\u064B-\u065F';
  const PDF_QUALITY_RE = {
    persian: new RegExp('[' + PDF_QUALITY_PERSIAN + ']', 'g'),
    latin: /[A-Za-z]/g,
    digits: /[0-9\u06F0-\u06F9\u0660-\u0669]/g,
    garbage: /['"\\|{}<>_=*+$^~`]/g,
    punctuation: /[,.;:!?()\-]/g,
    letter: new RegExp('[A-Za-z' + PDF_QUALITY_PERSIAN + ']'),
    hardSym: /[\\|{}<>_=*+$^~`]/,
    quote: /['"]/,
    contraction: new RegExp('^[A-Za-z' + PDF_QUALITY_PERSIAN + ']+(?:[\'\u2019][A-Za-z' + PDF_QUALITY_PERSIAN + ']+)+$'),
    boundaryTrimStart: /^["'()\[\].,;:!?\u00AB\u00BB\u201C\u201D\u2018\u2019]+/,
    boundaryTrimEnd: /["'()\[\].,;:!?\u00AB\u00BB\u201C\u201D\u2018\u2019]+$/,
  };

  function isMixedPdfToken(tok) {
    const t = String(tok || '');
    if (!t || !PDF_QUALITY_RE.letter.test(t)) return false;
    if (PDF_QUALITY_RE.hardSym.test(t)) return true;
    if (PDF_QUALITY_RE.quote.test(t)) {
      const core = t.replace(PDF_QUALITY_RE.boundaryTrimStart, '').replace(PDF_QUALITY_RE.boundaryTrimEnd, '');
      if (PDF_QUALITY_RE.contraction.test(core)) return false;
      if (!PDF_QUALITY_RE.quote.test(core)) {
        const letters = core.match(new RegExp('[' + PDF_QUALITY_PERSIAN + 'A-Za-z]', 'g')) || [];
        if (letters.length >= 2) return false;
        if (core === 'I' || core === 'a' || core === 'A') return false;
        return true;
      }
      return true;
    }
    return false;
  }

  function assessPdfTextQuality(sampleText) {
    const raw = typeof sampleText === 'string' ? sampleText : '';
    const nonWs = raw.replace(/\s+/g, '');
    const total = nonWs.length;
    const tokens = raw.trim() ? raw.trim().split(/\s+/).filter(Boolean) : [];
    const stats = {
      totalChars: total,
      totalTokens: tokens.length,
      persianLetters: 0,
      latinLetters: 0,
      digits: 0,
      garbageSymbols: 0,
      punctuation: 0,
      shortTokens: 0,
      mixedAlphaSymTokens: 0,
      persianRatio: 0,
      latinRatio: 0,
      letterRatio: 0,
      garbageRatio: 0,
      punctuationRatio: 0,
      shortTokenRatio: 0,
      mixedAlphaSymTokenRatio: 0,
    };
    if (!total) return { usable: false, reason: 'empty', stats: stats };

    stats.persianLetters = (nonWs.match(PDF_QUALITY_RE.persian) || []).length;
    stats.latinLetters = (nonWs.match(PDF_QUALITY_RE.latin) || []).length;
    stats.digits = (nonWs.match(PDF_QUALITY_RE.digits) || []).length;
    stats.garbageSymbols = (nonWs.match(PDF_QUALITY_RE.garbage) || []).length;
    stats.punctuation = (nonWs.match(PDF_QUALITY_RE.punctuation) || []).length;
    stats.shortTokens = tokens.filter((t) => t.length <= 2).length;
    stats.mixedAlphaSymTokens = tokens.filter(isMixedPdfToken).length;

    stats.persianRatio = stats.persianLetters / total;
    stats.latinRatio = stats.latinLetters / total;
    stats.letterRatio = (stats.persianLetters + stats.latinLetters) / total;
    stats.garbageRatio = stats.garbageSymbols / total;
    stats.punctuationRatio = stats.punctuation / total;
    stats.shortTokenRatio = tokens.length ? stats.shortTokens / tokens.length : 0;
    stats.mixedAlphaSymTokenRatio = tokens.length ? stats.mixedAlphaSymTokens / tokens.length : 0;

    const isMojibake = (
      stats.garbageRatio >= 0.08 ||
      stats.mixedAlphaSymTokenRatio >= 0.18 ||
      stats.letterRatio < 0.55 ||
      (stats.persianRatio < 0.15 && stats.shortTokenRatio >= 0.45)
    );
    if (isMojibake) return { usable: false, reason: 'mojibake', stats: stats };
    if (stats.letterRatio < 0.55) return { usable: false, reason: 'low_letters', stats: stats };
    return { usable: true, reason: 'ok', stats: stats };
  }

  function samplePdfPagesText(pages, maxPages) {
    const limit = maxPages || 8;
    const parts = [];
    for (const blocks of pages || []) {
      const txt = (blocks || []).map((b) => (b && b.text) || '').join(' ').replace(/\s+/g, ' ').trim();
      if (txt.replace(/\s+/g, '').length) parts.push(txt);
      if (parts.length >= limit) break;
    }
    return parts.join('\n');
  }

  function sampleChaptersText(chapters, maxPages) {
    const limit = maxPages || 8;
    const parts = [];
    for (const ch of chapters || []) {
      const txt = ch && typeof ch.plain === 'string'
        ? ch.plain
        : ((ch && ch.blocks) || []).map((b) => (b && b.text) || '').join(' ');
      const clean = String(txt || '').replace(/\s+/g, ' ').trim();
      if (clean.replace(/\s+/g, '').length) parts.push(clean);
      if (parts.length >= limit) break;
    }
    return parts.join('\n');
  }

  function textItemsToBlocks(items, view) {
    const lines = [];
    let cur = null;
    for (const it of items) {
      if (!it || typeof it.str !== 'string') continue;
      const tr = it.transform || [1, 0, 0, 1, 0, 0];
      const x = tr[4];
      const y = tr[5];
      const h = it.height || Math.abs(tr[3]) || 10;
      if (!cur || Math.abs(y - cur.y) > Math.max(2, h * 0.55)) {
        cur = { y: y, h: h, parts: [] };
        lines.push(cur);
      }
      cur.parts.push({ str: it.str, x: x, w: it.width || 0, h: h });
    }
    lines.sort((a, b) => b.y - a.y);
    const lineTexts = lines.map((line) => {
      let text = '';
      let prev = null;
      for (const p of line.parts) {
        if (prev) {
          const gap = p.x >= prev.x ? (p.x - (prev.x + prev.w)) : (prev.x - (p.x + p.w));
          const threshold = Math.max(1, prev.h * 0.22);
          if (gap > threshold && !/\s$/.test(text) && !/^\s/.test(p.str)) text += ' ';
        }
        text += p.str;
        prev = p;
      }
      return { text: text.replace(/\s+/g, ' ').trim(), y: line.y, h: line.h };
    }).filter((l) => l.text.length > 0);
    const blocks = [];
    const gaps = [];
    for (let i = 1; i < lineTexts.length; i++) gaps.push(Math.max(0, lineTexts[i - 1].y - lineTexts[i].y));
    const sorted = gaps.slice().sort((a, b) => a - b);
    const medGap = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 14;
    const avgH = lineTexts.length ? lineTexts.reduce((n, l) => n + l.h, 0) / lineTexts.length : 10;
    const paraBreak = Math.max(medGap * 1.35, avgH * 1.4, 10);
    let para = [];
    let prevLine = null;
    const flush = () => {
      if (!para.length) return;
      const t = para.join(' ').replace(/\s+/g, ' ').trim();
      para = [];
      if (t) blocks.push({ t: 'p', text: t });
    };
    for (const l of lineTexts) {
      if (prevLine && (prevLine.y - l.y) > paraBreak) flush();
      para.push(l.text);
      prevLine = l;
    }
    flush();
    return blocks;
  }

  async function analyzePdfBlob(blob, onProgress) {
    if (!window.pdfjsLib) throw new Error('کتابخانهٔ pdf.js بارگذاری نشد');
    configurePdfJs();
    const buf = await blob.arrayBuffer();
    const task = window.pdfjsLib.getDocument({ data: buf, isEvalSupported: false });
    const pdf = await task.promise;
    const numPages = pdf.numPages;
    const pages = [];
    let textPages = 0;
    let meta = { info: {} };
    try { meta = await pdf.getMetadata(); } catch (e) {}
    for (let p = 1; p <= numPages; p++) {
      if (onProgress) onProgress(p, numPages);
      const page = await pdf.getPage(p);
      const tc = await page.getTextContent();
      const blocks = textItemsToBlocks(tc.items || [], page.view);
      const chars = blocks.reduce((n, b) => n + b.text.replace(/\s/g, '').length, 0);
      if (chars >= 25) textPages++;
      pages.push(blocks);
      try { page.cleanup(); } catch (e) {}
    }
    try { await pdf.destroy(); } catch (e) {}
    const hasText = textPages >= Math.max(1, Math.ceil(numPages * 0.2));
    const info = (meta && meta.info) || {};
    return {
      numPages: numPages,
      pages: pages,
      textPages: textPages,
      hasText: hasText,
      title: String(info.Title || '').trim(),
      author: String(info.Author || '').trim(),
    };
  }

  /* ─────────────── ذخیرهٔ کتاب جدید ─────────────── */
  async function saveNewBook(meta) {
    const now = Date.now();
    const title = String(meta.title || 'کتاب بدون نام').trim() || 'کتاب بدون نام';
    const chapters = meta.chapters && meta.chapters.length
      ? meta.chapters.map((c, i) => ({
          title: c.title || ('فصل ' + faNum(i + 1)),
          blocks: (c.blocks || []).map((b) => ({ t: b.t || 'p', text: String(b.text || '') })).filter((b) => b.text.length > 0),
        })).filter((c) => c.blocks.length > 0)
      : null;
    const totalChars = chapters ? chapters.reduce((n, c) => n + c.blocks.reduce((m, b) => m + b.text.length, 0), 0) : 0;
    const book = {
      id: uid('bk'),
      title: title,
      author: String(meta.author || '').trim(),
      format: meta.format || 'txt',
      source: meta.source || 'file',
      sourceUrl: meta.sourceUrl || null,
      fileName: meta.fileName || null,
      mime: meta.mime || '',
      size: Number(meta.size) || 0,
      palette: meta.palette != null ? meta.palette : pickPalette(title + '|' + (meta.author || '')),
      isSample: false,
      createdAt: now,
      updatedAt: now,
      lastOpenedAt: 0,
      viewMode: meta.viewMode || 'reflow',
      hasReflow: !!meta.hasReflow,
      pdfPages: Number(meta.pdfPages) || 0,
      pdfHasText: !!meta.pdfHasText,
      textQuality: meta.textQuality || null,
      language: meta.language || 'fa',
      totalChars: totalChars,
      chapterCount: chapters ? chapters.length : 0,
      progress: 0,
      lastChapter: 0,
      lastOffset: 0,
      lastPage: 1,
      finished: false,
    };
    await dbPut('books', book);
    if (meta.blob) {
      await dbPut('files', { bookId: book.id, blob: meta.blob, name: meta.fileName || title, mime: meta.mime || '' });
    }
    if (chapters && chapters.length) {
      await dbPut('chapters', { bookId: book.id, list: chapters });
    }
    state.books.push(book);
    renderLibrary();
    await updateStorageDisplay();
    return book;
  }

  /* ─────────────── ورود فایل‌ها ─────────────── */
  function isPdfMagic(buf) {
    const b = new Uint8Array(buf, 0, Math.min(5, buf.byteLength));
    return b.length >= 5 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2D;
  }

  async function processTextBlob(blob, fileName, fmt) {
    const text = decodeTextBuffer(await blob.arrayBuffer());
    if (!text.trim()) throw new Error('فایل متنی خالی است');
    let chapters;
    let title = titleFromFilename(fileName);
    let author = '';
    if (fmt === 'md') {
      const parsed = parseMarkdownDoc(text, title);
      chapters = parsed.chapters;
      if (parsed.title) title = parsed.title;
    } else {
      chapters = parseTxt(text, title);
    }
    const fullText = chapters.map((c) => c.blocks.map((b) => b.text).join(' ')).join('\n');
    await saveNewBook({
      title: title, author: author, format: fmt, source: 'file', fileName: fileName,
      mime: blob.type || 'text/plain', blob: blob, chapters: chapters, size: blob.size,
      viewMode: 'reflow', hasReflow: true, language: detectLanguage(fullText),
    });
    toast('کتاب «' + title + '» به کتابخانه اضافه شد ✓', 'success');
  }

  async function processEpubBlob(blob, fileName) {
    const parsed = await parseEpub(blob);
    const title = parsed.title || titleFromFilename(fileName);
    const author = parsed.author || '';
    const fullText = parsed.chapters.map((c) => c.blocks.map((b) => b.text).join(' ')).join('\n');
    await saveNewBook({
      title: title, author: author, format: 'epub', source: 'file', fileName: fileName,
      mime: 'application/epub+zip', blob: blob, chapters: parsed.chapters, size: blob.size,
      viewMode: 'reflow', hasReflow: true, language: detectLanguage(fullText),
    });
    toast('کتاب «' + title + '» به کتابخانه اضافه شد ✓', 'success');
  }

  function askReflowConfirm(numPages) {
    return new Promise((resolve) => {
      state.reflowResolve = resolve;
      const el = $('#modal-reflow-text');
      if (el) {
        el.textContent = 'متن این PDF قابل استخراج است (' + faNum(numPages) + ' صفحه). آیا می‌خواهید نسخهٔ بازچینی‌شده با فونت جدید و قابل تغییر تم (روشن/دارک) ساخته شود؟';
      }
      $('#modal-reflow').hidden = false;
    });
  }
  function resolveReflow(choice) {
    $('#modal-reflow').hidden = true;
    const r = state.reflowResolve;
    state.reflowResolve = null;
    if (r) r(choice);
  }

  async function processPdfBlob(opts) {
    const processing = $('#add-processing');
    const ptext = $('#add-processing-text');
    if (processing) processing.hidden = false;
    if (ptext) ptext.textContent = 'در حال بررسی متن PDF…';
    let analysis;
    try {
      analysis = await analyzePdfBlob(opts.blob, (p, total) => {
        if (ptext) ptext.textContent = 'در حال بررسی متن PDF… صفحهٔ ' + faNum(p) + ' از ' + faNum(total);
      });
    } finally {
      if (processing) processing.hidden = true;
    }
    const title = analysis.title || opts.titleFallback || 'PDF بدون نام';
    const author = analysis.author || '';
    const sampleText = samplePdfPagesText(analysis.pages, 8);
    const quality = assessPdfTextQuality(sampleText);
    const base = {
      title: title,
      author: author,
      format: 'pdf',
      source: opts.source || 'file',
      sourceUrl: opts.sourceUrl || null,
      fileName: opts.fileName || (title + '.pdf'),
      mime: 'application/pdf',
      blob: opts.blob,
      size: opts.blob.size,
      pdfPages: analysis.numPages,
      pdfHasText: analysis.hasText,
      textQuality: quality.reason,
    };
    if (analysis.hasText && quality.usable) {
      const choice = await askReflowConfirm(analysis.numPages);
      if (choice === 'yes') {
        const chapters = analysis.pages.map((blocks, i) => {
          const clean = blocks.length
            ? blocks
            : [{ t: 'p', text: 'این صفحه (صفحهٔ ' + faNum(i + 1) + ') متن قابل استخراج ندارد؛ برای دیدن تصویر اصلی به نمای «PDF اصلی» بروید.' }];
          return { title: 'صفحهٔ ' + faNum(i + 1), blocks: clean };
        });
        const fullText = chapters.map((c) => c.blocks.map((b) => b.text).join(' ')).join('\n');
        await saveNewBook(Object.assign({}, base, {
          chapters: chapters, viewMode: 'reflow', hasReflow: true, language: detectLanguage(fullText),
        }));
        toast('کتاب «' + title + '» با نسخهٔ بازچینی‌شده اضافه شد ✓', 'success');
      } else {
        await saveNewBook(Object.assign({}, base, {
          chapters: null, viewMode: 'original', hasReflow: false, language: detectLanguage(sampleText),
        }));
        toast('کتاب «' + title + '» با ظاهر اصلی PDF اضافه شد ✓', 'success');
      }
    } else if (analysis.hasText) {
      // لایهٔ متنی خراب/رمزگذاری قدیمی است؛ هرگز بازچینی گمراه‌کننده پیشنهاد نمی‌شود
      await saveNewBook(Object.assign({}, base, {
        chapters: null, viewMode: 'original', hasReflow: false, language: detectLanguage(sampleText),
      }));
      if (quality.reason === 'mojibake') {
        toast(PDF_MOJIBAKE_NOTICE, '', 6500);
      } else {
        toast('متن قابل استخراج این PDF کیفیت کافی ندارد؛ با ظاهر اصلی و فیلترهای بهبود باز شد ✓', 'success', 5200);
      }
    } else {
      await saveNewBook(Object.assign({}, base, {
        chapters: null, viewMode: 'original', hasReflow: false, language: 'fa',
      }));
      toast('PDF تصویری/اسکن‌شده اضافه شد؛ در نمای اصلی با «بهبود نمایش اسکن‌شده‌ها» باز می‌شود ✓', 'success', 4200);
    }
  }

  async function importOneFile(file) {
    const name = file.name || 'book';
    const ext = (name.split('.').pop() || '').toLowerCase();
    const type = (file.type || '').toLowerCase();
    const buf = await file.arrayBuffer();
    if (file.size === 0) throw new Error('فایل خالی است');
    if (ext === 'pdf' || type === 'application/pdf' || isPdfMagic(buf)) {
      await processPdfBlob({
        blob: new Blob([buf], { type: 'application/pdf' }),
        fileName: name,
        source: 'file',
        titleFallback: titleFromFilename(name),
      });
    } else if (ext === 'epub' || type === 'application/epub+zip') {
      await processEpubBlob(new Blob([buf], { type: 'application/epub+zip' }), name);
    } else if (ext === 'md' || ext === 'markdown' || type.includes('markdown')) {
      await processTextBlob(new Blob([buf], { type: 'text/markdown' }), name, 'md');
    } else if (ext === 'txt' || type.startsWith('text/')) {
      await processTextBlob(new Blob([buf], { type: 'text/plain' }), name, 'txt');
    } else {
      throw new Error('فرمت پشتیبانی‌نشده است (فقط PDF، EPUB، TXT، MD)');
    }
  }

  async function handleFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    const processing = $('#add-processing');
    const ptext = $('#add-processing-text');
    let added = 0;
    for (const file of files) {
      if (processing) processing.hidden = false;
      if (ptext) ptext.textContent = 'در حال پردازش «' + file.name + '»…';
      try {
        await importOneFile(file);
        added++;
      } catch (err) {
        console.error('import error', err);
        toast('«' + file.name + '» اضافه نشد: ' + (err && err.message ? err.message : 'خطای ناشناخته'), 'error', 5200);
      }
      if (processing) processing.hidden = true;
    }
    if (added > 0) {
      closeModal($('#modal-add'));
      renderLibrary();
      await updateStorageDisplay();
    }
  }

  async function handleUrlSubmit(e) {
    if (e) e.preventDefault();
    const input = $('#url-input');
    const errEl = $('#url-error');
    const prog = $('#url-progress');
    const fail = (msg) => { errEl.textContent = msg; errEl.hidden = false; };
    errEl.hidden = true;
    errEl.textContent = '';
    const raw = input.value.trim();
    if (!raw) { fail('لطفاً نشانی اینترنتی فایل PDF را وارد کنید.'); return; }
    let url;
    try { url = new URL(raw); } catch (e2) {
      fail('نشانی معتبر نیست. نشانی کامل را با https:// وارد کنید (مثال: https://example.com/book.pdf).');
      return;
    }
    if (!/^https?:$/.test(url.protocol)) {
      fail('فقط نشانی‌های http یا https پشتیبانی می‌شوند.');
      return;
    }
    const btn = $('#btn-url-add');
    btn.disabled = true;
    prog.hidden = false;
    const fill = $('#url-progress-fill');
    const ptext = $('#url-progress-text');
    fill.style.width = '0%';
    ptext.textContent = 'در حال دریافت از سرور…';
    try {
      const blob = await fetchPdfFromUrl(url.href, (received, total) => {
        if (total > 0) {
          const pct = Math.min(99, Math.round((received / total) * 100));
          fill.style.width = pct + '%';
          ptext.textContent = 'در حال دریافت… ' + faNum(pct) + '٪';
        } else {
          ptext.textContent = 'در حال دریافت… ' + formatBytes(received);
        }
      });
      fill.style.width = '100%';
      ptext.textContent = 'دریافت کامل شد ✓ — در حال ذخیره در دستگاه';
      const baseName = (() => { try { return decodeURIComponent((url.pathname.split('/').pop() || 'book.pdf')); } catch (e3) { return 'book.pdf'; } })();
      const fileName = /\.pdf$/i.test(baseName) ? baseName : 'book.pdf';
      await processPdfBlob({
        blob: blob,
        fileName: fileName,
        source: 'url',
        sourceUrl: url.href,
        titleFallback: titleFromFilename(fileName),
      });
      prog.hidden = true;
      input.value = '';
      closeModal($('#modal-add'));
      renderLibrary();
      await updateStorageDisplay();
    } catch (err) {
      prog.hidden = true;
      const msg = err && err.userMessage ? err.userMessage : ('دریافت فایل ممکن نشد: ' + (err && err.message ? err.message : 'خطای شبکه'));
      fail(msg);
    } finally {
      btn.disabled = false;
    }
  }

  class UserError extends Error {
    constructor(message) { super(message); this.userMessage = message; }
  }

  async function fetchPdfFromUrl(url, onProgress) {
    let res;
    try {
      res = await fetch(url, { method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store', redirect: 'follow' });
    } catch (err) {
      throw new UserError('مرورگر نتوانست فایل را مستقیم از این نشانی دریافت کند. معمولاً سرور مقصد اجازهٔ دانلود مستقیم (CORS) نمی‌دهد یا نشانی در دسترس نیست. لطفاً فایل PDF را در مرورگر باز یا دانلود کنید و از دکمهٔ «انتخاب فایل» همین صفحه آن را اضافه کنید — آن‌وقت کاملاً آفلاین می‌ماند.');
    }
    if (!res.ok) {
      throw new UserError('سرور با خطای ' + faNum(res.status) + ' پاسخ داد و فایلی برنگرداند. نشانی را بررسی کنید یا فایل را دانلود و با «انتخاب فایل» اضافه کنید.');
    }
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (ct.includes('text/html')) {
      throw new UserError('پاسخی که از این نشانی آمد یک صفحهٔ وب (HTML) بود، نه فایل PDF — احتمالاً لینک مستقیم فایل نیست یا نیاز به ورود دارد. لطفاً فایل PDF را دانلود کنید و با «انتخاب فایل» اضافه کنید.');
    }
    const total = parseInt(res.headers.get('content-length') || '0', 10) || 0;
    const chunks = [];
    let received = 0;
    if (res.body && res.body.getReader) {
      const reader = res.body.getReader();
      while (true) {
        const step = await reader.read();
        if (step.done) break;
        const value = step.value;
        chunks.push(value);
        received += value.byteLength || value.length || 0;
        if (onProgress) onProgress(received, total);
        if (received > 250 * 1024 * 1024) {
          try { reader.cancel(); } catch (e) {}
          throw new UserError('فایل بزرگ‌تر از حد مجاز (۲۵۰ مگابایت) است.');
        }
      }
    } else {
      const ab = await res.arrayBuffer();
      const u8 = new Uint8Array(ab);
      chunks.push(u8);
      received = u8.byteLength;
      if (onProgress) onProgress(received, total || received);
    }
    const bytes = new Uint8Array(received);
    let off = 0;
    for (const c of chunks) { bytes.set(c, off); off += c.byteLength; }
    const isPdf = bytes.length >= 5 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2D;
    if (!isPdf) {
      throw new UserError('فایل دریافتی یک PDF معتبر نبود (امضای %PDF پیدا نشد). ممکن است نشانی به صفحهٔ وب یا فایل دیگری اشاره کند؛ فایل را دانلود کنید و با «انتخاب فایل» اضافه کنید.');
    }
    return new Blob([bytes], { type: 'application/pdf' });
  }

  /* ═══════════════ کتابخانه ═══════════════ */
  function matchesFilter(b) {
    switch (state.filter) {
      case 'reading': return !b.finished && (b.progress || 0) > 0.005;
      case 'finished': return !!b.finished;
      case 'pdf': return b.format === 'pdf';
      case 'text': return ['epub', 'txt', 'md', 'sample'].includes(b.format);
      default: return true;
    }
  }
  function matchesSearch(b) {
    const q = (state.searchQuery || '').trim().toLowerCase();
    if (!q) return true;
    return (String(b.title || '') + ' ' + String(b.author || '')).toLowerCase().includes(q);
  }

  function coverHtml(book) {
    const paletteClass = (book.isSample || book.palette === 'sample') ? 'palette-sample' : ('palette-' + ((Number(book.palette) || 0) % 7));
    const formatLabel = book.isSample ? 'نمونه' : (FORMAT_LABELS[book.format] || 'متن');
    const longCls = String(book.title || '').length > 26 ? ' long-title' : '';
    return '<button type="button" class="book-cover ' + paletteClass + longCls + '" data-action="open-book" data-book-id="' + escapeAttr(book.id) + '" aria-label="باز کردن کتاب ' + escapeAttr(book.title) + '">' +
      '<span class="cover-orn">❖</span>' +
      '<span class="cover-format">' + formatLabel + '</span>' +
      '<span class="cover-title">' + escapeHtml(book.title) + '</span>' +
      (book.author ? '<span class="cover-author">' + escapeHtml(book.author) + '</span>' : '') +
      '<span class="cover-orn bottom">◆ ◆ ◆</span>' +
      '</button>';
  }

  function bookCardHtml(book) {
    const pct = Math.round((book.progress || 0) * 100);
    const pctLabel = book.finished ? 'تمام ✓' : (pct > 0 ? faNum(pct) + '٪' : 'جدید');
    const subParts = [];
    if (book.author) subParts.push(book.author);
    if (book.format === 'pdf' && book.pdfPages) subParts.push(faNum(book.pdfPages) + ' صفحه');
    else if (book.chapterCount) subParts.push(faNum(book.chapterCount) + ' فصل');
    return '<article class="book-card" data-book-id="' + escapeAttr(book.id) + '">' +
      coverHtml(book) +
      '<div class="cover-actions">' +
        '<button type="button" class="cover-btn" data-action="delete-book" data-book-id="' + escapeAttr(book.id) + '" aria-label="حذف کتاب ' + escapeAttr(book.title) + '" title="حذف کتاب"><svg class="ic"><use href="#i-trash"/></svg></button>' +
      '</div>' +
      '<div class="book-info">' +
        '<div class="book-title" title="' + escapeAttr(book.title) + '">' + escapeHtml(book.title) + '</div>' +
        '<div class="book-sub">' + escapeHtml(subParts.join(' · ') || 'کتاب شخصی') + '</div>' +
        '<div class="book-progress">' +
          '<div class="bar"><span style="width:' + pct + '%"></span></div>' +
          '<span class="pct ' + (book.finished ? 'done' : '') + '">' + pctLabel + '</span>' +
        '</div>' +
      '</div>' +
      '</article>';
  }

  function estimateRemainingMinutes(book) {
    if (book.totalChars) {
      const remaining = Math.max(0, book.totalChars * (1 - (book.progress || 0)));
      return Math.max(1, Math.round(remaining / 900));
    }
    if (book.format === 'pdf' && book.pdfPages) {
      const pagesLeft = Math.max(1, Math.round(book.pdfPages * (1 - (book.progress || 0))));
      return Math.max(1, Math.round(pagesLeft * 1.5));
    }
    return 1;
  }

  function renderHero(books) {
    const hero = $('#hero-continue');
    if (!books.length) { hero.hidden = true; hero.innerHTML = ''; return; }
    let book = books.filter((b) => (b.lastOpenedAt || 0) > 0 && !b.finished)
      .sort((a, b) => (b.lastOpenedAt || 0) - (a.lastOpenedAt || 0))[0];
    if (!book) book = books.filter((b) => !b.finished && (b.progress || 0) > 0)
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))[0];
    if (!book) book = books.slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))[0];
    const pct = Math.round((book.progress || 0) * 100);
    const isNew = !(book.lastOpenedAt > 0);
    const est = estimateRemainingMinutes(book);
    const eyebrow = isNew ? 'پیشنهاد مطالعه' : (book.finished ? 'دوباره بخوانید' : 'ادامهٔ مطالعه');
    const ctaText = isNew ? 'شروع مطالعه' : (book.finished ? 'دوباره بخوانید' : 'ادامه مطالعه');
    const chips = [];
    if (pct > 0 || book.finished) {
      chips.push('<span class="hero-chip chip-sage">' + (book.finished ? 'تمام‌شده ✓' : faNum(pct) + '٪ خوانده‌شده') + '</span>');
    }
    chips.push('<span class="hero-chip"><svg class="ic"><use href="#i-clock"/></svg>حدود ' + faNum(est) + ' دقیقه' + (pct > 0 && !book.finished ? ' باقی‌مانده' : ' مطالعه') + '</span>');
    if (book.format === 'pdf' && book.pdfPages) {
      chips.push('<span class="hero-chip">' + faNum(book.pdfPages) + ' صفحه</span>');
    } else if (book.chapterCount) {
      chips.push('<span class="hero-chip">' + faNum(book.chapterCount) + ' فصل</span>');
    }
    hero.innerHTML =
      '<div class="hero-cover-wrap">' + coverHtml(book) + '</div>' +
      '<div class="hero-info">' +
        '<div class="hero-eyebrow">' + eyebrow + '</div>' +
        '<h2 class="hero-title">' + escapeHtml(book.title) + '</h2>' +
        (book.author ? '<div class="hero-author">' + escapeHtml(book.author) + '</div>' : '') +
        '<div class="hero-chips">' + chips.join('') + '</div>' +
        '<div class="hero-progress"><div class="bar"><span style="width:' + pct + '%"></span></div><span class="pct">' + faNum(pct) + '٪</span></div>' +
      '</div>' +
      '<div class="hero-cta">' +
        '<button type="button" class="btn btn-primary" data-action="open-book" data-book-id="' + escapeAttr(book.id) + '"><span>' + ctaText + '</span><svg class="ic"><use href="#i-chevron-left"/></svg></button>' +
        '<small>' + (book.isSample ? 'کتاب نمونهٔ داخلی — قابل حذف' : (isNew ? 'تازه به کتابخانه اضافه شده' : 'آخرین کتابی که خواندید')) + '</small>' +
      '</div>';
    hero.hidden = false;
  }

  function renderTodayStat() {
    const rec = state.readingLog[todayKey()];
    const sec = rec ? (rec.seconds || 0) : 0;
    const mins = Math.floor(sec / 60);
    const goal = Number(state.settings.dailyGoal) || 20;
    const el = $('#stat-today-value');
    if (el) { el.textContent = faNum(mins); el.dataset.minutes = String(mins); el.dataset.seconds = String(sec); }
    const goalEl = $('#stat-goal-value');
    if (goalEl) goalEl.textContent = faNum(goal);
    const bar = $('#stat-today-bar');
    if (bar) bar.style.width = Math.min(100, Math.round((sec / 60 / goal) * 100)) + '%';
  }

  function renderLibrary() {
    const total = state.books.length;
    const booksEl = $('#stat-books-value');
    if (booksEl) { booksEl.textContent = faNum(total); booksEl.dataset.count = String(total); }
    renderTodayStat();
    renderHero(state.books);

    const list = state.books.filter(matchesFilter).filter(matchesSearch)
      .sort((a, b) => (b.lastOpenedAt || 0) - (a.lastOpenedAt || 0) || (b.createdAt || 0) - (a.createdAt || 0));
    const grid = $('#books-grid');
    const empty = $('#empty-state');
    const emptyTitle = $('#empty-title');
    const emptyText = $('#empty-text');
    if (total === 0) {
      grid.innerHTML = '';
      grid.hidden = true;
      empty.hidden = false;
      emptyTitle.textContent = 'کتابخانه‌تان خالی است';
      emptyText.textContent = 'اولین کتاب PDF، EPUB یا متنی‌تان را اضافه کنید تا همین‌جا، کاملاً آفلاین و خصوصی بخوانید.';
      empty.querySelector('.btn').hidden = false;
    } else if (list.length === 0) {
      grid.innerHTML = '<div class="grid-empty" style="grid-column:1/-1">' +
        '<div class="ge-orn">✦</div>کتابی با این فیلتر یا جستجو پیدا نشد.<br>فیلتر را عوض کنید یا عبارت دیگری جستجو کنید.</div>';
      grid.hidden = false;
      empty.hidden = true;
    } else {
      empty.hidden = true;
      grid.hidden = false;
      grid.innerHTML = list.map(bookCardHtml).join('');
    }
    $$('#lib-filters .chip').forEach((c) => {
      const active = c.dataset.filter === state.filter;
      c.classList.toggle('is-active', active);
      c.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    const sampleExists = state.books.some((b) => b.id === SAMPLE_ID);
    const restore = $('#sample-restore');
    if (restore) restore.hidden = sampleExists;
    updateQueueBadges();
  }

  async function updateStorageDisplay() {
    try {
      const bytes = await computeStorageUsage();
      const el = $('#stat-storage-value');
      if (el) {
        el.dataset.bytes = String(bytes);
        el.textContent = formatBytes(bytes);
      }
    } catch (e) {
      console.warn('storage calc failed', e);
    }
  }

  /* ═══════════════ کتاب‌خوان: آماده‌سازی فصل‌ها ═══════════════ */
  function prepareChapters(list) {
    const prepared = [];
    let charsBefore = 0;
    for (let idx = 0; idx < list.length; idx++) {
      const ch = list[idx] || {};
      const blocks = (ch.blocks || []).map((b) => ({ t: b.t || 'p', text: String(b.text || '') }));
      const starts = [];
      let off = 0;
      for (let i = 0; i < blocks.length; i++) {
        starts.push(off);
        off += blocks[i].text.length + 2;
      }
      const plain = blocks.map((b) => b.text).join('\n\n');
      prepared.push({
        title: ch.title || ('فصل ' + faNum(idx + 1)),
        blocks: blocks,
        starts: starts,
        plain: plain,
        totalChars: plain.length,
        chapterStart: charsBefore,
      });
      charsBefore += plain.length;
    }
    return prepared;
  }

  function prepareChaptersAndMeta(list) {
    const prepared = prepareChapters(list);
    state.chapters = prepared;
    state.chapterOffsets = prepared.map((c) => c.chapterStart);
    return prepared;
  }

  /* ═══════════════ کتاب‌خوان: رندر متن ═══════════════ */
  function findBlockByOffset(chapter, offset) {
    let idx = 0;
    for (let i = 0; i < chapter.blocks.length; i++) {
      if (chapter.starts[i] <= offset) idx = i; else break;
    }
    return idx;
  }

  function paintBlockText(el, text, blockStart, highlights, flash) {
    const len = text.length;
    const blockEnd = blockStart + len;
    const ranges = [];
    for (const h of highlights) {
      const s = Math.max(h.start, blockStart);
      const e = Math.min(h.end, blockEnd);
      if (e > s) ranges.push({ s: s - blockStart, e: e - blockStart, id: h.id, color: h.color || 'yellow', kind: 'hl' });
    }
    if (flash) {
      const s = Math.max(flash.start, blockStart);
      const e = Math.min(flash.end, blockEnd);
      if (e > s) ranges.push({ s: s - blockStart, e: e - blockStart, kind: 'search' });
    }
    if (!ranges.length) { el.textContent = text; return; }
    const cuts = new Set([0, len]);
    ranges.forEach((r) => {
      cuts.add(clamp(r.s, 0, len));
      cuts.add(clamp(r.e, 0, len));
    });
    const pts = Array.from(cuts).sort((a, b) => a - b);
    el.textContent = '';
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      if (b <= a) continue;
      const seg = text.slice(a, b);
      const active = ranges.filter((r) => r.s <= a && r.e >= b);
      const hl = active.find((r) => r.kind === 'hl');
      const isSearch = active.some((r) => r.kind === 'search');
      if (hl || isSearch) {
        const span = document.createElement('span');
        span.className = (hl ? 'hl hl-' + hl.color : '') + (isSearch ? ' search-hit' : '');
        if (hl) {
          span.dataset.hlId = hl.id;
          span.title = 'برای ویرایش یا حذف کلیک کنید';
        }
        span.textContent = seg;
        el.appendChild(span);
      } else {
        el.appendChild(document.createTextNode(seg));
      }
    }
  }

  function renderChapter(index) {
    const book = state.currentBook;
    const container = $('#reader-content');
    if (!container) return;
    if (!book || !state.chapters.length) {
      container.innerHTML = '<div class="reader-msg">متنی برای نمایش در این کتاب پیدا نشد.<br>برای دیدن فایل اصلی به نمای «PDF اصلی» بروید.</div>';
      return;
    }
    index = clamp(index, 0, state.chapters.length - 1);
    state.chapterIndex = index;
    const ch = state.chapters[index];
    container.dir = state.settings.dir === 'ltr' ? 'ltr' : 'rtl';
    container.innerHTML = '';

    const head = document.createElement('header');
    head.className = 'chapter-head';
    const eyebrow = document.createElement('div');
    eyebrow.className = 'chapter-eyebrow';
    eyebrow.textContent = unitLabel(book) + ' ' + faNum(index + 1) + ' از ' + faNum(state.chapters.length);
    const title = document.createElement('h1');
    title.className = 'chapter-title';
    title.textContent = ch.title;
    const rule = document.createElement('div');
    rule.className = 'chapter-rule';
    rule.innerHTML = '<span>✦</span>';
    head.appendChild(eyebrow);
    head.appendChild(title);
    head.appendChild(rule);
    container.appendChild(head);

    const blocksWrap = document.createElement('div');
    blocksWrap.className = 'blocks';
    const chHighlights = state.highlights.filter((h) => h.bookId === book.id && h.chapterIndex === index);
    const flash = state.searchFlash && state.searchFlash.chapterIndex === index ? state.searchFlash : null;
    ch.blocks.forEach((b, bi) => {
      const tag = b.t === 'h' ? 'h2' : (b.t === 'h3' ? 'h3' : (b.t === 'quote' ? 'blockquote' : (b.t === 'pre' ? 'pre' : 'p')));
      const el = document.createElement(tag);
      el.className = 'block';
      el.dataset.t = b.t;
      el.dataset.block = String(bi);
      el.dataset.start = String(ch.starts[bi]);
      el.dataset.end = String(ch.starts[bi] + b.text.length);
      paintBlockText(el, b.text, ch.starts[bi], chHighlights, flash);
      blocksWrap.appendChild(el);
    });
    container.appendChild(blocksWrap);

    if (index === state.chapters.length - 1) {
      const card = document.createElement('div');
      card.className = 'finish-card';
      if (book.finished) {
        card.innerHTML = '<span class="orn">✦</span><p>این کتاب را خوانده‌اید. مبارک باشد!</p>';
      } else {
        card.innerHTML = '<span class="orn">✦</span><p>به پایان این کتاب رسیدید؟ علامت بزنید تا در فیلتر «تمام‌شده» ببینید.</p>' +
          '<button type="button" class="btn btn-secondary btn-sm" data-action="mark-finished">علامت‌گذاری به‌عنوان تمام‌شده</button>';
      }
      container.appendChild(card);
    }
    updateBookmarkButton();
    updateProgressUI();
  }

  function refreshChapterKeepScroll() {
    if (!state.currentBook || state.viewMode !== 'reflow' || !state.chapters.length) return;
    const sc = $('#reader-scroll');
    const top = sc ? sc.scrollTop : 0;
    renderChapter(state.chapterIndex);
    if (sc) sc.scrollTop = top;
  }

  /* ═══════════════ کتاب‌خوان: باز/بسته کردن و نماها ═══════════════ */
  function scrollToPdfPage(n) {
    const sc = $('#reader-scroll');
    const el = document.getElementById('pdf-page-' + n);
    if (!el || !sc) return;
    const top = el.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop - 10;
    sc.scrollTop = Math.max(0, top);
    state.currentPage = n;
    updateBookmarkButton();
    updateProgressUI();
  }

  function scrollToOffsetInChapter(chapterIndex, offset) {
    const ch = state.chapters[chapterIndex];
    if (!ch) return;
    const bi = findBlockByOffset(ch, offset);
    const el = $('#reader-content .block[data-block="' + bi + '"]');
    if (!el) return;
    const blockStart = ch.starts[bi] || 0;
    const blockLen = Math.max(1, ch.blocks[bi].text.length);
    const ratio = clamp((offset - blockStart) / blockLen, 0, 1);
    const sc = $('#reader-scroll');
    if (bi === 0 && ratio === 0) { sc.scrollTop = 0; state.currentOffset = 0; return; }
    const elTop = el.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop;
    const target = elTop + ratio * el.getBoundingClientRect().height - 96;
    sc.scrollTop = Math.max(0, target);
    state.currentOffset = offset;
  }

  async function ensurePdfDoc(bookId, blob) {
    if (state.pdfDoc && state.pdfDocBookId === bookId) return state.pdfDoc;
    destroyPdfDoc();
    configurePdfJs();
    const buf = await blob.arrayBuffer();
    const task = window.pdfjsLib.getDocument({ data: buf, isEvalSupported: false });
    const pdf = await task.promise;
    state.pdfDoc = pdf;
    state.pdfDocBookId = bookId;
    return pdf;
  }
  function destroyPdfDoc() {
    if (state.pdfObserver) { try { state.pdfObserver.disconnect(); } catch (e) {} state.pdfObserver = null; }
    if (state.pdfDoc) { try { state.pdfDoc.destroy(); } catch (e) {} }
    state.pdfDoc = null;
    state.pdfDocBookId = null;
  }

  function pdfFilterString() {
    const e = state.pdfEnhance;
    const parts = [];
    if (e.deyellow) parts.push('grayscale(0.92)');
    const brightness = clamp((Number(e.brightness) || 1) * (e.deyellow ? 1.06 : 1), 0.4, 2);
    parts.push('brightness(' + brightness.toFixed(2) + ')');
    parts.push('contrast(' + clamp(Number(e.contrast) || 1.25, 0.5, 3).toFixed(2) + ')');
    if (e.smartdark) { parts.push('invert(1)'); parts.push('hue-rotate(180deg)'); }
    return parts.join(' ');
  }

  function applyPdfEnhanceUI() {
    const e = state.pdfEnhance || state.settings.pdfEnhance || DEFAULT_PDF_ENHANCE;
    const c = $('#pdf-contrast'), b = $('#pdf-brightness');
    if (c) c.value = String(e.contrast);
    if (b) b.value = String(e.brightness);
    const cv = $('#pdf-contrast-val'); if (cv) cv.textContent = faNum(Math.round(e.contrast * 100)) + '٪';
    const bv = $('#pdf-brightness-val'); if (bv) bv.textContent = faNum(Math.round(e.brightness * 100)) + '٪';
    const dy = $('#pdf-deyellow'); if (dy) dy.checked = !!e.deyellow;
    const sd = $('#pdf-smartdark'); if (sd) sd.checked = !!e.smartdark;
  }

  function applyPdfFilters() {
    const f = pdfFilterString();
    $$('#pdf-pages canvas').forEach((c) => { c.style.filter = f; });
    applyPdfEnhanceUI();
  }

  function clampPdfZoom(z) {
    const n = Number(z);
    const v = isFinite(n) && n > 0 ? n : PDF_ZOOM_DEFAULT;
    const stepped = Math.round(v / PDF_ZOOM_STEP) * PDF_ZOOM_STEP;
    return Math.round(clamp(stepped, PDF_ZOOM_MIN, PDF_ZOOM_MAX) * 100) / 100;
  }

  function pdfBaseWidth() {
    const wrap = $('#pdf-pages');
    const w = (wrap && wrap.clientWidth) || 800;
    return Math.min(w, 820);
  }

  function pdfPageCssWidth(zoom) {
    return Math.max(1, Math.round(pdfBaseWidth() * clampPdfZoom(zoom == null ? state.pdfZoom : zoom)));
  }

  function updatePdfZoomUI() {
    const zoom = clampPdfZoom(state.pdfZoom);
    const badge = $('#pdf-zoom-value');
    if (badge) badge.textContent = faNum(Math.round(zoom * 100)) + '٪';
    const out = $('#pdf-zoom-out');
    const inn = $('#pdf-zoom-in');
    if (out) out.disabled = zoom <= PDF_ZOOM_MIN + 1e-6;
    if (inn) inn.disabled = zoom >= PDF_ZOOM_MAX - 1e-6;
  }

  function applyPdfZoomLayout() {
    const w = pdfPageCssWidth(state.pdfZoom);
    $$('#pdf-pages .pdf-page').forEach((holder) => {
      holder.style.width = w + 'px';
      const cv = holder.querySelector('canvas');
      if (cv) cv.style.width = w + 'px';
    });
    updatePdfZoomUI();
  }

  function pdfPagesInView(marginPx) {
    const sc = $('#reader-scroll');
    const pages = $$('#pdf-pages .pdf-page');
    if (!sc || !pages.length) return [];
    const scRect = sc.getBoundingClientRect();
    const m = marginPx == null ? 420 : marginPx;
    const out = [];
    pages.forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.bottom >= scRect.top - m && r.top <= scRect.bottom + m) {
        const p = parseInt(el.dataset.page, 10);
        if (p) out.push(p);
      }
    });
    return out;
  }

  function rerenderPdfPages() {
    if (!state.pdfDoc) { updatePdfZoomUI(); return; }
    state.pdfRenderToken++;
    const visible = new Set(pdfPagesInView());
    $$('#pdf-pages .pdf-page').forEach((holder) => {
      holder.dataset.rendered = '';
      holder.dataset.rendering = '';
      const p = parseInt(holder.dataset.page, 10);
      if (p && visible.has(p)) renderPdfPageCanvas(p, true);
    });
    applyPdfZoomLayout();
  }

  function setPdfZoom(nextZoom) {
    const z = clampPdfZoom(nextZoom);
    if (Math.abs(z - state.pdfZoom) < 1e-6) return;
    state.pdfZoom = z;
    const book = state.currentBook;
    if (book) {
      book.pdfZoom = z;
      dbPut('books', book).catch(() => {});
      const i = state.books.findIndex((b) => b.id === book.id);
      if (i >= 0) state.books[i] = book;
    }
    updatePdfZoomUI();
    applyPdfZoomLayout();
    if (state.viewMode === 'original' && state.pdfDoc) rerenderPdfPages();
  }

  async function renderPdfPageCanvas(pageNum, force) {
    const holder = document.getElementById('pdf-page-' + pageNum);
    if (!holder) return;
    if (!force && (holder.dataset.rendered === '1' || holder.dataset.rendering === '1')) return;
    const pdf = state.pdfDoc;
    if (!pdf) return;
    const token = state.pdfRenderToken;
    holder.dataset.rendering = '1';
    let page = null;
    try {
      page = await pdf.getPage(pageNum);
      if (token !== state.pdfRenderToken) return;
      const baseVp = page.getViewport({ scale: 1 });
      const zoom = clampPdfZoom(state.pdfZoom);
      const cssWidth = pdfPageCssWidth(zoom);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      let scale = (cssWidth / baseVp.width) * dpr;
      let vp = page.getViewport({ scale });
      // محافظ حافظهٔ canvas در iOS Safari: سقف بُعد و مساحت پیکسل
      let shrink = 1;
      if (vp.width > PDF_CANVAS_MAX_DIM) shrink = Math.min(shrink, PDF_CANVAS_MAX_DIM / vp.width);
      if (vp.height > PDF_CANVAS_MAX_DIM) shrink = Math.min(shrink, PDF_CANVAS_MAX_DIM / vp.height);
      const area = vp.width * vp.height;
      if (area > PDF_CANVAS_MAX_AREA) shrink = Math.min(shrink, Math.sqrt(PDF_CANVAS_MAX_AREA / area));
      if (shrink < 1) {
        scale *= shrink;
        vp = page.getViewport({ scale });
      }
      const canvas = document.createElement('canvas');
      canvas.dataset.zoom = String(zoom);
      canvas.width = Math.max(1, Math.floor(vp.width));
      canvas.height = Math.max(1, Math.floor(vp.height));
      canvas.style.width = cssWidth + 'px';
      canvas.style.height = 'auto';
      canvas.style.display = 'block';
      canvas.style.filter = pdfFilterString();
      const ctx = canvas.getContext('2d', { alpha: false });
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      if (token !== state.pdfRenderToken) return;
      holder.style.width = cssWidth + 'px';
      holder.innerHTML = '';
      holder.appendChild(canvas);
      const meta = document.createElement('span');
      meta.className = 'pdf-page-meta';
      meta.textContent = 'صفحهٔ ' + faNum(pageNum) + ' از ' + faNum(pdf.numPages);
      holder.appendChild(meta);
      holder.dataset.rendered = '1';
      try { page.cleanup(); } catch (e) {}
    } catch (err) {
      console.warn('pdf page render failed', pageNum, err);
    } finally {
      if (token === state.pdfRenderToken) holder.dataset.rendering = '';
      else if (page) { try { page.cleanup(); } catch (e) {} }
    }
  }

  async function renderOriginalPdf() {
    const book = state.currentBook;
    if (!book) return;
    const pagesWrap = $('#pdf-pages');
    pagesWrap.innerHTML = '';
    destroyPdfDoc();
    state.pdfZoom = clampPdfZoom(book.pdfZoom || PDF_ZOOM_DEFAULT);
    updatePdfZoomUI();
    const fileRec = await dbGet('files', book.id);
    if (!fileRec || !fileRec.blob) {
      pagesWrap.innerHTML = '<div class="reader-msg">فایل اصلی این PDF در این دستگاه موجود نیست (احتمالاً از پشتیبان بدون فایل باینری بازیابی شده است).' +
        (book.hasReflow && state.chapters.length ? '<br>می‌توانید نسخهٔ بازچینی‌شده را بخوانید.' : '<br>لطفاً فایل PDF را دوباره اضافه کنید.') + '</div>';
      return;
    }
    let pdf;
    try {
      pdf = await ensurePdfDoc(book.id, fileRec.blob);
    } catch (err) {
      console.error('pdf load failed', err);
      pagesWrap.innerHTML = '<div class="reader-msg">نمایش این PDF ممکن نشد. فایل ممکن است آسیب‌دیده باشد.</div>';
      return;
    }
    const numPages = pdf.numPages;
    book.pdfPages = numPages;
    const cssW = pdfPageCssWidth(state.pdfZoom);
    for (let i = 1; i <= numPages; i++) {
      const holder = document.createElement('div');
      holder.className = 'pdf-page';
      holder.id = 'pdf-page-' + i;
      holder.dataset.page = String(i);
      holder.style.width = cssW + 'px';
      holder.innerHTML = '<div class="pdf-placeholder">صفحهٔ ' + faNum(i) + '</div>';
      pagesWrap.appendChild(holder);
    }
    state.pdfRenderToken++;
    await renderPdfPageCanvas(1, true);
    if (state.pdfObserver) { try { state.pdfObserver.disconnect(); } catch (e) {} }
    if ('IntersectionObserver' in window) {
      state.pdfObserver = new IntersectionObserver((entries) => {
        entries.forEach((en) => {
          if (en.isIntersecting) {
            const p = parseInt(en.target.dataset.page, 10);
            if (p) renderPdfPageCanvas(p);
          }
        });
      }, { root: $('#reader-scroll'), rootMargin: '500px 0px' });
      $$('#pdf-pages .pdf-page').forEach((el) => state.pdfObserver.observe(el));
    } else {
      for (let i = 1; i <= numPages; i++) renderPdfPageCanvas(i);
    }
    state.currentPage = clamp(book.lastPage || 1, 1, numPages);
    applyPdfFilters();
    applyPdfZoomLayout();
  }

  function pdfViewToggleVisible(book) {
    return !!(book && book.format === 'pdf' && ((book.hasReflow && state.chapters.length > 0) || book.textQuality === 'mojibake'));
  }

  function updatePdfTextNotice() {
    const el = $('#pdf-text-notice');
    if (!el) return;
    const book = state.currentBook;
    const show = !!(book && book.format === 'pdf' && book.textQuality === 'mojibake' && state.viewMode === 'original');
    el.hidden = !show;
  }

  async function showMojibakeReflowCard() {
    const book = state.currentBook;
    if (!book) return;
    state.viewMode = 'reflow';
    $('#view-toggle').hidden = !pdfViewToggleVisible(book);
    $$('#view-toggle button').forEach((b) => b.classList.toggle('is-active', b.dataset.viewmode === 'reflow'));
    $('#reader-content').hidden = false;
    $('#pdf-view').hidden = true;
    $('#chapter-nav').hidden = true;
    $('#pdf-text-notice').hidden = true;
    if (state.pdfObserver) { try { state.pdfObserver.disconnect(); } catch (e) {} state.pdfObserver = null; }
    const sc = $('#reader-scroll');
    if (sc) sc.scrollTop = 0;
    const container = $('#reader-content');
    container.dir = 'rtl';
    container.innerHTML =
      '<div class="mojibake-card" role="alert">' +
        '<div class="mojibake-icon"><svg class="ic"><use href="#i-info"/></svg></div>' +
        '<h2 class="mojibake-title">متن داخلی این PDF قابل خواندن نیست</h2>' +
        '<p>لایهٔ متنی (ToUnicode) این PDF رمزگذاری قدیمی یا نامعتبر دارد؛ به همین دلیل متن استخراج‌شده حروف نامفهوم و به‌هم‌ریخته می‌شود و بازچینی آن بی‌فایده و آزاردهنده است.</p>' +
        '<p>در نمای «PDF اصلی» می‌توانید همین کتاب را با ظاهر اصلی بخوانید و فیلترهای بهبود نمایش — کنتراست و وضوح، حذف زردی کاغذ، سپیا و دارک‌مود هوشمند — کاملاً آفلاین و بی‌دردسر کار می‌کنند.</p>' +
        '<p>برای بازچینی کامل متن فارسیِ این فایل، به OCR آنلاین نیاز است (آفلاین انجام نمی‌شود).</p>' +
        '<button type="button" class="btn btn-primary" id="mojibake-back-original" data-action="back-to-original-pdf"><svg class="ic"><use href="#i-back"/></svg><span>برگشت به PDF اصلی</span></button>' +
      '</div>';
    applyReaderUnitLabels(book);
    updateBookmarkButton();
    updateProgressUI();
  }

  async function showReflowView(opts) {
    const book = state.currentBook;
    if (!book) return;
    if (book.format === 'pdf' && book.textQuality === 'mojibake') { await showMojibakeReflowCard(); return; }
    state.viewMode = 'reflow';
    const showToggle = pdfViewToggleVisible(book);
    $('#view-toggle').hidden = !showToggle;
    $$('#view-toggle button').forEach((b) => b.classList.toggle('is-active', b.dataset.viewmode === 'reflow'));
    $('#reader-content').hidden = false;
    $('#pdf-view').hidden = true;
    $('#chapter-nav').hidden = false;
    const notice = $('#pdf-text-notice');
    if (notice) notice.hidden = true;
    applyReaderUnitLabels(book);
    if (state.pdfObserver) { try { state.pdfObserver.disconnect(); } catch (e) {} state.pdfObserver = null; }
    const sc = $('#reader-scroll');
    if (sc) sc.scrollTop = 0;
    state.chapterIndex = clamp(state.chapterIndex, 0, Math.max(0, state.chapters.length - 1));
    renderChapter(state.chapterIndex);
    if (opts && opts.restore) {
      const off = book.lastOffset || 0;
      const ci = state.chapterIndex;
      requestAnimationFrame(() => {
        scrollToOffsetInChapter(ci, off);
        updateProgressUI();
      });
    } else {
      updateProgressUI();
    }
  }

  async function showOriginalView(opts) {
    const book = state.currentBook;
    if (!book) return;
    state.viewMode = 'original';
    $('#view-toggle').hidden = !pdfViewToggleVisible(book);
    $$('#view-toggle button').forEach((b) => b.classList.toggle('is-active', b.dataset.viewmode === 'original'));
    $('#reader-content').hidden = true;
    $('#pdf-view').hidden = false;
    $('#chapter-nav').hidden = true;
    applyReaderUnitLabels(book);
    updatePdfTextNotice();
    await renderOriginalPdf();
    if (opts && opts.restore) {
      const p = book.lastPage || 1;
      requestAnimationFrame(() => { scrollToPdfPage(p); });
    }
    updateBookmarkButton();
    updateProgressUI();
  }

  function stopTts() {
    state.tts.speaking = false;
    state.tts.queue = [];
    state.tts.idx = 0;
    try { if ('speechSynthesis' in window) window.speechSynthesis.cancel(); } catch (e) {}
    const btn = $('#btn-tts');
    if (btn) {
      btn.classList.remove('is-active');
      btn.setAttribute('aria-label', 'خواندن با صدا');
      btn.title = 'بخوان برایم (آفلاین، با صدای دستگاه)';
    }
  }

  function cleanupReaderSession() {
    stopReadingTimer();
    const tp = $('#timer-pill');
    if (tp) tp.classList.remove('is-tucked');
    stopTts();
    destroyPdfDoc();
    if (state.saveTimer) { clearTimeout(state.saveTimer); state.saveTimer = null; }
    if (state.currentBook) { savePositionNow().catch(() => {}); }
  }

  async function openBook(bookId) {
    const book = state.books.find((b) => b.id === bookId);
    if (!book) { toast('کتاب پیدا نشد', 'error'); return; }
    if (state.currentBook) cleanupReaderSession();
    closeAllOverlays();
    hideSelectionBar();
    hideHlPop();

    const chRec = await dbGet('chapters', bookId);
    prepareChaptersAndMeta(chRec && Array.isArray(chRec.list) ? chRec.list : []);

    state.currentBook = book;
    state.chapterIndex = clamp(book.lastChapter || 0, 0, Math.max(0, state.chapters.length - 1));
    state.currentOffset = book.lastOffset || 0;
    state.currentPage = Math.max(1, book.lastPage || 1);
    state.searchFlash = null;
    state.inBookSearch = '';
    state.searchResults = [];
    state.pendingSelection = null;
    state.pendingHlId = null;
    state.drawerTab = 'toc';
    state.pdfEnhance = Object.assign({}, DEFAULT_PDF_ENHANCE, state.settings.pdfEnhance || {});

    // بازبینی کیفیت متن برای رکوردهای قدیمی (v1) که با لایهٔ خراب وارد شده‌اند
    if (book.format === 'pdf' && state.chapters.length) {
      const q = assessPdfTextQuality(sampleChaptersText(state.chapters, 8));
      if (q.reason === 'mojibake') {
        book.textQuality = 'mojibake';
        book.hasReflow = false;
        book.viewMode = 'original';
        dbPut('books', book).catch(() => {});
        const qi = state.books.findIndex((b) => b.id === book.id);
        if (qi >= 0) state.books[qi] = book;
      } else if (!book.textQuality) {
        book.textQuality = q.reason;
      }
    }

    let mode = book.viewMode || (book.format === 'pdf' ? 'original' : 'reflow');
    if (mode === 'reflow' && !state.chapters.length) mode = book.format === 'pdf' ? 'original' : 'reflow';
    if (mode === 'original' && book.format !== 'pdf') mode = 'reflow';
    state.viewMode = mode;

    $('#library-view').hidden = true;
    $('#reader-view').hidden = false;
    document.body.classList.add('reader-open');
    $('#reader-book-title').textContent = book.title;
    $('#pdf-pages').innerHTML = '';
    $('#reader-content').innerHTML = '';
    applySettings();
    applyReaderUnitLabels(book);
    updateTimerPill();
    const pill = $('#timer-pill');
    if (pill) pill.classList.remove('is-tucked');
    stopTts();

    try {
      if (mode === 'original') {
        await showOriginalView({ restore: true });
      } else if (state.chapters.length) {
        await showReflowView({ restore: true });
      } else {
        $('#reader-content').innerHTML = '<div class="reader-msg">متن این کتاب در دستگاه موجود نیست.<br>اگر از فایل پشتیبان بازیابی شده، لطفاً فایل کتاب را دوباره اضافه کنید.</div>';
        $('#view-toggle').hidden = true;
        $('#chapter-nav').hidden = true;
      }
    } catch (err) {
      console.error('open book failed', err);
      $('#reader-content').innerHTML = '<div class="reader-msg">نمایش این کتاب با خطا روبه‌رو شد.</div>';
    }

    book.lastOpenedAt = Date.now();
    dbPut('books', book).catch(() => {});
    const i = state.books.findIndex((b) => b.id === book.id);
    if (i >= 0) state.books[i] = book;
    startReadingTimer();
    updateBookmarkButton();
    updateProgressUI();
    updateQueueBadges();
    try { history.replaceState(null, '', '#book=' + encodeURIComponent(book.id)); } catch (e) {}
  }

  async function closeReader(skipSave) {
    if (!state.currentBook) return;
    if (!skipSave) {
      await savePositionNow().catch(() => {});
    }
    stopReadingTimer();
    const tp = $('#timer-pill');
    if (tp) tp.classList.remove('is-tucked');
    stopTts();
    destroyPdfDoc();
    if (state.saveTimer) { clearTimeout(state.saveTimer); state.saveTimer = null; }
    state.currentBook = null;
    state.chapters = [];
    state.chapterOffsets = [];
    state.searchFlash = null;
    state.pendingSelection = null;
    hideSelectionBar();
    hideHlPop();
    closeDrawer();
    closePrefsSheet();
    $('#reader-view').hidden = true;
    $('#library-view').hidden = false;
    document.body.classList.remove('reader-open');
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
    flushReadingTime();
    renderLibrary();
    await updateStorageDisplay();
  }

  /* ═══════════════ پیشرفت، نشانک، ذخیرهٔ مکان ═══════════════ */
  function computeTextProgress() {
    const book = state.currentBook;
    if (!book || !state.chapters.length) return book ? (book.progress || 0) : 0;
    const total = state.chapters.reduce((n, c) => n + c.totalChars, 0);
    if (!total) return book.progress || 0;
    let before = 0;
    for (let i = 0; i < state.chapterIndex; i++) before += state.chapters[i].totalChars;
    return clamp((before + Math.max(0, state.currentOffset)) / total, 0, 1);
  }
  function currentProgress() {
    const book = state.currentBook;
    if (!book) return 0;
    if (state.viewMode === 'original') {
      const total = book.pdfPages || 1;
      return clamp(state.currentPage / total, 0, 1);
    }
    return computeTextProgress();
  }

  function updateNavButtons() {
    if (!state.currentBook) return;
    if (state.viewMode === 'original') {
      const n = state.currentBook.pdfPages || 0;
      const prev = $('#dock-prev'), next = $('#dock-next');
      if (prev) prev.disabled = state.currentPage <= 1;
      if (next) next.disabled = state.currentPage >= n;
      const bp = $('#btn-prev-chapter'), bn = $('#btn-next-chapter');
      if (bp) bp.disabled = true;
      if (bn) bn.disabled = true;
      const ci = $('#chapter-indicator');
      if (ci) ci.textContent = 'صفحه ' + faNum(state.currentPage) + ' از ' + faNum(n || 1);
    } else {
      const n = state.chapters.length;
      const i = state.chapterIndex;
      const prev = $('#dock-prev'), next = $('#dock-next');
      if (prev) prev.disabled = i <= 0;
      if (next) next.disabled = i >= n - 1;
      const bp = $('#btn-prev-chapter'), bn = $('#btn-next-chapter');
      if (bp) bp.disabled = i <= 0;
      if (bn) bn.disabled = i >= n - 1;
      const ci = $('#chapter-indicator');
      if (ci) ci.textContent = n ? (unitLabel(state.currentBook) + ' ' + faNum(i + 1) + ' از ' + faNum(n)) : '';
    }
  }

  function updateProgressUI() {
    const book = state.currentBook;
    if (!book) return;
    let progress = 0;
    let sub = '';
    if (state.viewMode === 'original') {
      const total = book.pdfPages || 1;
      progress = clamp(state.currentPage / total, 0, 1);
      sub = 'صفحه ' + faNum(state.currentPage) + ' از ' + faNum(total);
      const dp = $('#dock-progress-text');
      if (dp) dp.textContent = faNum(Math.round(progress * 100)) + '٪ · ' + sub;
    } else if (state.chapters.length) {
      progress = computeTextProgress();
      sub = unitLabel(book) + ' ' + faNum(state.chapterIndex + 1) + ' از ' + faNum(state.chapters.length);
      const dp = $('#dock-progress-text');
      if (dp) dp.textContent = faNum(Math.round(progress * 100)) + '٪ · ' + sub;
    } else {
      const dp = $('#dock-progress-text');
      if (dp) dp.textContent = '—';
    }
    const pct = Math.round(progress * 100);
    const rf = $('#reader-progress-fill'); if (rf) rf.style.width = pct + '%';
    const df = $('#dock-progress-fill'); if (df) df.style.width = pct + '%';
    const subEl = $('#reader-book-sub');
    if (subEl) subEl.textContent = (book.author ? book.author + ' · ' : '') + sub;
    updateNavButtons();
  }

  async function savePositionNow() {
    const book = state.currentBook;
    if (!book) return;
    if (state.viewMode === 'original') {
      book.lastPage = state.currentPage;
      book.progress = book.pdfPages ? clamp(state.currentPage / book.pdfPages, 0, 1) : (book.progress || 0);
    } else if (state.chapters.length) {
      book.lastChapter = state.chapterIndex;
      book.lastOffset = state.currentOffset;
      book.progress = computeTextProgress();
    }
    book.lastOpenedAt = Date.now();
    book.updatedAt = Date.now();
    if (book.progress >= 0.985) book.finished = true;
    await dbPut('books', book);
    const i = state.books.findIndex((b) => b.id === book.id);
    if (i >= 0) state.books[i] = book;
    updateProgressUI();
  }
  function scheduleSavePosition() {
    if (state.saveTimer) clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(() => {
      state.saveTimer = null;
      savePositionNow().catch(() => {});
    }, 450);
  }

  function updateReadingPositionFromScroll() {
    if (!state.currentBook || state.viewMode !== 'reflow' || !state.chapters.length) return;
    const sc = $('#reader-scroll');
    const blocks = $$('#reader-content .block');
    if (!sc || !blocks.length) return;
    const scRect = sc.getBoundingClientRect();
    const anchor = scRect.top + 104;
    let activeEl = blocks[0];
    let ratio = 0;
    for (const el of blocks) {
      const r = el.getBoundingClientRect();
      if (r.top <= anchor) {
        activeEl = el;
        ratio = clamp((anchor - r.top) / Math.max(1, r.height), 0, 1);
      } else break;
    }
    const blockStart = parseInt(activeEl.dataset.start, 10) || 0;
    const blockEnd = parseInt(activeEl.dataset.end, 10) || blockStart;
    const offset = blockStart + Math.floor((blockEnd - blockStart) * ratio);
    const changed = offset !== state.currentOffset;
    state.currentOffset = offset;
    if (changed) scheduleSavePosition();
    updateProgressUI();
  }

  function updatePdfPageFromScroll() {
    if (!state.currentBook || state.viewMode !== 'original') return;
    const sc = $('#reader-scroll');
    const pages = $$('#pdf-pages .pdf-page');
    if (!sc || !pages.length) return;
    const anchor = sc.getBoundingClientRect().top + sc.clientHeight * 0.38;
    let cur = 1;
    for (const el of pages) {
      if (el.getBoundingClientRect().top <= anchor) cur = parseInt(el.dataset.page, 10) || cur;
      else break;
    }
    if (cur !== state.currentPage) {
      state.currentPage = cur;
      updateBookmarkButton();
      updateProgressUI();
      scheduleSavePosition();
    }
  }

  function bookmarkAnchor() {
    const book = state.currentBook;
    if (!book) return null;
    if (state.viewMode === 'original') {
      return { kind: 'page', page: state.currentPage, chapterIndex: state.currentPage - 1, start: 0, text: 'صفحهٔ ' + faNum(state.currentPage), chapterTitle: 'صفحهٔ ' + faNum(state.currentPage) };
    }
    if (!state.chapters.length) return null;
    const ch = state.chapters[state.chapterIndex];
    if (!ch || !ch.blocks.length) return null;
    const bi = findBlockByOffset(ch, state.currentOffset);
    const start = ch.starts[bi] || 0;
    const excerpt = ch.blocks[bi].text.slice(0, 90);
    return { kind: 'text', chapterIndex: state.chapterIndex, start: start, page: 0, text: excerpt, chapterTitle: ch.title };
  }
  function findActiveBookmark() {
    const book = state.currentBook;
    if (!book) return null;
    const anc = bookmarkAnchor();
    if (!anc) return null;
    return state.bookmarks.find((bm) => {
      if (bm.bookId !== book.id) return false;
      if (anc.kind === 'page') return bm.kind === 'page' && bm.page === anc.page;
      return bm.kind !== 'page' && bm.chapterIndex === anc.chapterIndex && bm.start === anc.start;
    }) || null;
  }
  function updateBookmarkButton() {
    const btn = $('#btn-bookmark');
    if (!btn) return;
    const active = !!findActiveBookmark();
    btn.classList.toggle('is-active', active);
    const use = btn.querySelector('use');
    if (use) use.setAttribute('href', active ? '#i-bookmark-fill' : '#i-bookmark');
    btn.title = active ? 'حذف نشانک این بخش' : 'افزودن نشانک به این بخش';
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  }
  async function toggleBookmark() {
    const book = state.currentBook;
    if (!book) return;
    const existing = findActiveBookmark();
    if (existing) {
      await dbDelete('bookmarks', existing.id);
      state.bookmarks = state.bookmarks.filter((b) => b.id !== existing.id);
      toast('نشانک حذف شد');
    } else {
      const anc = bookmarkAnchor();
      if (!anc) return;
      const bm = Object.assign({ id: uid('bm'), bookId: book.id, createdAt: Date.now() }, anc);
      await dbPut('bookmarks', bm);
      state.bookmarks.push(bm);
      toast('نشانک اضافه شد 🔖', 'success');
    }
    updateBookmarkButton();
    if (!$('#drawer').hidden && state.drawerTab === 'bookmarks') renderDrawer();
  }

  async function changeChapter(index) {
    if (!state.currentBook || !state.chapters.length) return;
    index = clamp(index, 0, state.chapters.length - 1);
    if (index === state.chapterIndex) return;
    stopTts();
    await savePositionNow();
    state.chapterIndex = index;
    state.currentOffset = 0;
    state.searchFlash = null;
    hideSelectionBar();
    hideHlPop();
    renderChapter(index);
    const sc = $('#reader-scroll');
    if (sc) sc.scrollTop = 0;
    updateBookmarkButton();
    scheduleSavePosition();
  }
  function goPrev() {
    if (!state.currentBook) return;
    if (state.viewMode === 'original') { if (state.currentPage > 1) scrollToPdfPage(state.currentPage - 1); return; }
    if (state.chapterIndex > 0) changeChapter(state.chapterIndex - 1);
  }
  function goNext() {
    if (!state.currentBook) return;
    if (state.viewMode === 'original') {
      const n = state.currentBook.pdfPages || 0;
      if (state.currentPage < n) scrollToPdfPage(state.currentPage + 1);
      return;
    }
    if (state.chapterIndex < state.chapters.length - 1) changeChapter(state.chapterIndex + 1);
  }
  async function switchViewMode(mode) {
    const book = state.currentBook;
    if (!book || mode === state.viewMode) return;
    if (mode === 'original' && book.format !== 'pdf') return;
    if (mode === 'reflow' && book.format === 'pdf' && state.chapters.length) {
      const q = assessPdfTextQuality(sampleChaptersText(state.chapters, 8));
      if (q.reason !== book.textQuality) {
        book.textQuality = q.reason;
        await dbPut('books', book);
        const qi = state.books.findIndex((b) => b.id === book.id);
        if (qi >= 0) state.books[qi] = book;
      }
    }
    if (mode === 'reflow' && book.format === 'pdf' && book.textQuality === 'mojibake') {
      hideSelectionBar();
      hideHlPop();
      stopTts();
      await savePositionNow().catch(() => {});
      await showMojibakeReflowCard();
      updateBookmarkButton();
      updateProgressUI();
      return;
    }
    if (mode === 'reflow' && !state.chapters.length) return;
    hideSelectionBar();
    hideHlPop();
    stopTts();
    await savePositionNow().catch(() => {});
    book.viewMode = mode;
    await dbPut('books', book);
    const i = state.books.findIndex((b) => b.id === book.id);
    if (i >= 0) state.books[i] = book;
    if (mode === 'reflow') await showReflowView({ restore: true });
    else await showOriginalView({ restore: true });
    updateBookmarkButton();
    updateProgressUI();
  }
  async function markFinished() {
    const book = state.currentBook;
    if (!book) return;
    book.finished = true;
    book.progress = 1;
    book.updatedAt = Date.now();
    await dbPut('books', book);
    const i = state.books.findIndex((b) => b.id === book.id);
    if (i >= 0) state.books[i] = book;
    renderChapter(state.chapterIndex);
    toast('کتاب در فیلتر «تمام‌شده» ثبت شد ✓', 'success');
  }

  /* ═══════════════ انتخاب متن، هایلایت، یادداشت ═══════════════ */
  function closestBlock(node) {
    let el = node && node.nodeType === 1 ? node : (node ? node.parentElement : null);
    return el ? el.closest('.block') : null;
  }
  function offsetWithinBlock(blockEl, node, offset) {
    try {
      const r = document.createRange();
      r.selectNodeContents(blockEl);
      r.setEnd(node, offset);
      return r.toString().length;
    } catch (e) { return 0; }
  }
  function getSelectionData() {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
    const range = sel.getRangeAt(0);
    const content = $('#reader-content');
    if (!content || content.hidden) return null;
    if (!range.intersectsNode(content)) return null;
    const startBlock = closestBlock(range.startContainer);
    const endBlock = closestBlock(range.endContainer);
    if (!startBlock || !endBlock || !startBlock.closest('#reader-content') || !endBlock.closest('#reader-content')) return null;
    const startLocal = offsetWithinBlock(startBlock, range.startContainer, range.startOffset);
    const endLocal = offsetWithinBlock(endBlock, range.endContainer, range.endOffset);
    const start = (parseInt(startBlock.dataset.start, 10) || 0) + startLocal;
    const end = (parseInt(endBlock.dataset.start, 10) || 0) + endLocal;
    if (end <= start) return null;
    const ch = state.chapters[state.chapterIndex];
    if (!ch) return null;
    const text = ch.plain.slice(start, end);
    if (!text.trim()) return null;
    const rect = range.getBoundingClientRect();
    return { chapterIndex: state.chapterIndex, start: start, end: end, text: text, rect: rect };
  }

  function positionFloating(el, rect, preferTop) {
    const bw = el.offsetWidth || 300;
    const bh = el.offsetHeight || 46;
    let x = rect.left + rect.width / 2 - bw / 2;
    x = clamp(x, 8, Math.max(8, window.innerWidth - bw - 8));
    let y = preferTop ? rect.top - bh - 10 : rect.bottom + 10;
    if (y < 68) y = rect.bottom + 10;
    if (y + bh > window.innerHeight - 64) y = Math.max(68, rect.top - bh - 10);
    if (y + bh > window.innerHeight - 8) y = Math.max(8, window.innerHeight - bh - 8);
    el.style.left = Math.round(x) + 'px';
    el.style.top = Math.round(y) + 'px';
  }

  function showSelectionBar(rect) {
    const bar = $('#selection-bar');
    if (!bar) return;
    bar.hidden = false;
    $('#sel-colors').hidden = true;
    positionFloating(bar, rect, true);
    state.selectionShownAt = Date.now();
  }
  function hideSelectionBar() {
    const bar = $('#selection-bar');
    if (bar) bar.hidden = true;
    const colors = $('#sel-colors');
    if (colors) colors.hidden = true;
  }
  function maybeShowSelectionFromDom() {
    if (!state.currentBook || state.viewMode !== 'reflow' || $('#reader-content').hidden) return;
    const active = document.activeElement;
    if (active && active.closest && active.closest('#selection-bar, #hl-pop, #note-sheet, #ai-sheet, .modal-backdrop, .sheet-backdrop, textarea, input')) return;
    const data = getSelectionData();
    if (!data) return;
    const prev = state.pendingSelection;
    const same = prev && prev.chapterIndex === data.chapterIndex && prev.start === data.start && prev.end === data.end;
    state.pendingSelection = data;
    const bar = $('#selection-bar');
    if (bar && !bar.hidden && same) {
      // همان انتخاب قبلی است (مثلاً selectionchange هنگام کلیک روی دکمه‌ها) — فقط جای نوار را به‌روز کن
      // تا ردیف سه رنگِ بازشده بسته نشود
      positionFloating(bar, data.rect, true);
      return;
    }
    showSelectionBar(data.rect);
  }
  function clearNativeSelection() {
    try { window.getSelection().removeAllRanges(); } catch (e) {}
  }

  async function saveHighlight(color, note) {
    const book = state.currentBook;
    const pending = state.pendingSelection;
    if (!book || !pending) return null;
    const hl = {
      id: uid('hl'),
      bookId: book.id,
      chapterIndex: pending.chapterIndex,
      start: pending.start,
      end: pending.end,
      text: pending.text,
      color: color || 'yellow',
      note: note || '',
      createdAt: Date.now(),
    };
    await dbPut('highlights', hl);
    state.highlights.push(hl);
    return hl;
  }

  async function doHighlight(color) {
    if (!state.pendingSelection) return;
    const hl = await saveHighlight(color, '');
    clearNativeSelection();
    hideSelectionBar();
    state.pendingSelection = null;
    refreshChapterKeepScroll();
    toast('هایلایت ذخیره شد ✨', 'success');
    if (!$('#drawer').hidden && state.drawerTab === 'highlights') renderDrawer();
    return hl;
  }

  function openNoteSheet() {
    if (!state.pendingSelection) return;
    $('#note-quote').textContent = state.pendingSelection.text;
    $('#note-input').value = '';
    hideSelectionBar();
    $('#note-sheet').hidden = false;
    setTimeout(() => { try { $('#note-input').focus(); } catch (e) {} }, 120);
  }
  async function saveNoteFromSheet() {
    if (!state.pendingSelection) { closeNoteSheet(); return; }
    const note = $('#note-input').value.trim();
    const hl = await saveHighlight('yellow', note);
    clearNativeSelection();
    state.pendingSelection = null;
    closeNoteSheet();
    refreshChapterKeepScroll();
    toast(note ? 'یادداشت ذخیره شد ✍️' : 'هایلایت ذخیره شد ✨', 'success');
    if (!$('#drawer').hidden && state.drawerTab === 'highlights') renderDrawer();
    return hl;
  }
  function closeNoteSheet() {
    $('#note-sheet').hidden = true;
  }

  function openHlPop(hlId, anchorEl) {
    const hl = state.highlights.find((h) => h.id === hlId);
    if (!hl) return;
    state.pendingHlId = hlId;
    const pop = $('#hl-pop');
    $('#hl-pop-quote').textContent = hl.text;
    $('#hl-pop-note').value = hl.note || '';
    $$('[data-action="hl-recolor"]', pop).forEach((b) => {
      b.classList.toggle('is-active', b.dataset.color === (hl.color || 'yellow'));
    });
    pop.hidden = false;
    const r = anchorEl.getBoundingClientRect();
    positionFloating(pop, { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }, true);
  }
  function hideHlPop() {
    const pop = $('#hl-pop');
    if (pop) pop.hidden = true;
    state.pendingHlId = null;
  }
  async function hlRecolor(color) {
    const hl = state.highlights.find((h) => h.id === state.pendingHlId);
    if (!hl) return;
    hl.color = color;
    await dbPut('highlights', hl);
    hideHlPop();
    refreshChapterKeepScroll();
    if (!$('#drawer').hidden && state.drawerTab === 'highlights') renderDrawer();
    toast('رنگ هایلایت عوض شد', 'success', 1800);
  }
  async function hlSaveNote() {
    const hl = state.highlights.find((h) => h.id === state.pendingHlId);
    if (!hl) return;
    hl.note = $('#hl-pop-note').value.trim();
    await dbPut('highlights', hl);
    hideHlPop();
    refreshChapterKeepScroll();
    if (!$('#drawer').hidden && state.drawerTab === 'highlights') renderDrawer();
    toast('یادداشت ذخیره شد ✍️', 'success');
  }
  async function hlDelete() {
    const id = state.pendingHlId;
    if (!id) return;
    await dbDelete('highlights', id);
    state.highlights = state.highlights.filter((h) => h.id !== id);
    hideHlPop();
    refreshChapterKeepScroll();
    if (!$('#drawer').hidden && state.drawerTab === 'highlights') renderDrawer();
    toast('هایلایت حذف شد');
  }

  /* ═══════════════ هوش مصنوعی (BYOK) و صف آفلاین ═══════════════ */
  function setAiStatus(html, cls) {
    const el = $('#ai-status');
    if (!el) return;
    el.className = 'ai-status' + (cls ? ' is-' + cls : '');
    el.innerHTML = html;
  }
  function disableAiModes(disabled) {
    $$('.ai-mode').forEach((b) => { b.disabled = !!disabled; });
  }
  function openAiSheet(sel) {
    if (!state.currentBook || !sel) return;
    state.aiSheetCtx = {
      bookId: state.currentBook.id,
      bookTitle: state.currentBook.title,
      chapterIndex: sel.chapterIndex,
      chapterTitle: (state.chapters[sel.chapterIndex] && state.chapters[sel.chapterIndex].title) || '',
      start: sel.start,
      end: sel.end,
      text: sel.text,
    };
    state.aiLastAnswer = null;
    $('#ai-passage').innerHTML = '<span class="ap-meta">از «' + escapeHtml(state.currentBook.title) + '»' +
      (state.aiSheetCtx.chapterTitle ? ' — ' + escapeHtml(state.aiSheetCtx.chapterTitle) : '') + '</span>' +
      escapeHtml(sel.text.length > 500 ? sel.text.slice(0, 500) + '…' : sel.text);
    $('#ai-answer').hidden = true;
    $('#ai-answer').textContent = '';
    $('#ai-actions').hidden = true;
    $('#btn-ai-save-note').hidden = false;
    disableAiModes(false);
    const status = $('#ai-status');
    status.className = 'ai-status';
    if (aiConfigured() && navigator.onLine) {
      status.textContent = 'آماده است؛ متن فقط با کلید شخصی شما مستقیم به ' + aiProviderLabel() + ' فرستاده می‌شود. یک گزینه را انتخاب کنید.';
    } else if (!navigator.onLine) {
      status.textContent = 'فعلاً آفلاین هستید؛ گزینه‌ای را انتخاب کنید تا سؤال در صف هوش مصنوعی ذخیره شود و هر وقت آنلاین شدید با یک ضربه بپرسید.';
    } else {
      status.textContent = 'کلید هوش مصنوعی تنظیم نشده است؛ گزینه‌ای را انتخاب کنید تا سؤال در صف ذخیره شود. بعداً از «تنظیمات ← هوش مصنوعی» کلید شخصی خود را وارد کنید.';
    }
    $('#ai-sheet').hidden = false;
  }
  function closeAiSheet() {
    $('#ai-sheet').hidden = true;
    state.aiSheetCtx = null;
    state.aiLastAnswer = null;
  }

  async function queueAiItem(ctx, mode) {
    const item = {
      id: uid('ai'),
      bookId: ctx.bookId,
      bookTitle: ctx.bookTitle,
      chapterIndex: ctx.chapterIndex,
      chapterTitle: ctx.chapterTitle || '',
      start: ctx.start,
      end: ctx.end,
      text: ctx.text,
      mode: mode,
      modeLabel: AI_MODE_LABELS[mode] || mode,
      status: 'pending',
      answer: '',
      createdAt: Date.now(),
    };
    await dbPut('aiQueue', item);
    state.aiQueue.push(item);
    updateQueueBadges();
    if (!$('#drawer').hidden && state.drawerTab === 'queue') renderDrawer();
    if (!$('#modal-ai-queue').hidden) renderAiQueueModalList();
    return item;
  }

  function buildAiPrompt(text, mode) {
    const sys = 'تو یک دستیار مهربان و دقیق مطالعه و یادگیری زبان هستی. پاسخ‌ها را کوتاه، روشن، کاربردی و فارسی بنویس و از قالب‌بندی ساده استفاده کن.';
    let user = '';
    if (mode === 'simple') user = 'این بخش از متن را به فارسی ساده و روان توضیح بده (در ۲ تا ۴ جمله):\n\n"""' + text + '"""';
    else if (mode === 'example') user = 'برای این بخش از متن یک مثال روشن و ملموس بزن و کوتاه توضیح بده چطور به متن مربوط است:\n\n"""' + text + '"""';
    else user = 'این بخش از متن را به فارسی ترجمه کن و سپس نکته‌های مهم گرامری یا واژگانی آن را ساده توضیح بده:\n\n"""' + text + '"""';
    return { sys: sys, user: user };
  }

  async function askAi(text, mode) {
    const b = state.byok;
    const prompt = buildAiPrompt(text, mode);
    const ctl = new AbortController();
    const timer = setTimeout(() => { try { ctl.abort(); } catch (e) {} }, 45000);
    try {
      const base = String(b.endpoint || '').replace(/\/+$/, '');
      if (b.provider === 'gemini') {
        const url = base + '/models/' + encodeURIComponent(String(b.model || '').trim()) + ':generateContent';
        const res = await fetch(url, {
          method: 'POST',
          signal: ctl.signal,
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': String(b.key || '').trim() },
          body: JSON.stringify({
            system_instruction: { parts: [{ text: prompt.sys }] },
            contents: [{ role: 'user', parts: [{ text: prompt.user }] }],
          }),
        });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = await res.json();
        const cand = (data && data.candidates && data.candidates[0]) || {};
        const parts = (cand.content && cand.content.parts) || [];
        const answer = parts.map((p) => p && p.text ? p.text : '').join('\n').trim();
        if (!answer) throw new Error('پاسخ خالی بود');
        return answer;
      }
      const url = base + '/chat/completions';
      const res = await fetch(url, {
        method: 'POST',
        signal: ctl.signal,
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + String(b.key || '').trim() },
        body: JSON.stringify({
          model: String(b.model || '').trim(),
          messages: [{ role: 'system', content: prompt.sys }, { role: 'user', content: prompt.user }],
          temperature: 0.4,
          max_tokens: 700,
        }),
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      const content = data && data.choices && data.choices[0] && data.choices[0].message ? data.choices[0].message.content : '';
      if (!String(content).trim()) throw new Error('پاسخ خالی بود');
      return String(content).trim();
    } finally {
      clearTimeout(timer);
    }
  }

  async function handleAiMode(mode) {
    const ctx = state.aiSheetCtx;
    if (!ctx) return;
    if (!aiConfigured() || !navigator.onLine) {
      disableAiModes(true);
      await queueAiItem(ctx, mode);
      setAiStatus('سؤال شما در «صف سؤال‌های هوش مصنوعی» ذخیره شد ✓<br>هر وقت آنلاین شدید و کلید تنظیم بود، از صف با یک ضربه بپرسید.', 'success');
      $('#ai-actions').hidden = false;
      $('#btn-ai-save-note').hidden = true;
      return;
    }
    disableAiModes(true);
    setAiStatus('<span class="spinner" aria-hidden="true"></span> در حال فکر کردن…', 'loading');
    $('#ai-answer').hidden = true;
    $('#ai-actions').hidden = true;
    try {
      const answer = await askAi(ctx.text, mode);
      state.aiLastAnswer = answer;
      const ansEl = $('#ai-answer');
      ansEl.textContent = answer;
      ansEl.hidden = false;
      setAiStatus('پاسخ آماده شد ✨', 'success');
      $('#ai-actions').hidden = false;
      $('#btn-ai-save-note').hidden = false;
      disableAiModes(false);
    } catch (err) {
      await queueAiItem(ctx, mode);
      setAiStatus('درخواست ناموفق بود (' + escapeHtml(String((err && err.message) || err)) + '). سؤال در صف ذخیره شد تا بعداً دوباره امتحان کنید.', 'error');
      disableAiModes(true);
      $('#ai-actions').hidden = false;
      $('#btn-ai-save-note').hidden = true;
    }
  }

  async function saveAnswerAsNote(ctx, answer) {
    if (!ctx || !answer) return;
    const hl = {
      id: uid('hl'),
      bookId: ctx.bookId,
      chapterIndex: ctx.chapterIndex,
      start: ctx.start,
      end: ctx.end,
      text: ctx.text,
      color: 'green',
      note: answer,
      createdAt: Date.now(),
      isAiNote: true,
    };
    await dbPut('highlights', hl);
    state.highlights.push(hl);
    if (state.currentBook && state.currentBook.id === ctx.bookId && state.viewMode === 'reflow') refreshChapterKeepScroll();
    if (!$('#drawer').hidden && state.drawerTab === 'highlights') renderDrawer();
    toast('به یادداشت‌های کتاب اضافه شد ✓', 'success');
  }

  async function handleAiSaveNote() {
    if (!state.aiSheetCtx || !state.aiLastAnswer) return;
    await saveAnswerAsNote(state.aiSheetCtx, state.aiLastAnswer);
    closeAiSheet();
  }

  function addPendingCount() {
    return state.aiQueue.filter((i) => i.status !== 'answered').length;
  }
  function updateQueueBadges() {
    const n = addPendingCount();
    const text = faNum(n);
    ['#ai-queue-badge', '#drawer-queue-badge'].forEach((sel) => {
      const el = $(sel);
      if (!el) return;
      el.hidden = n === 0;
      el.textContent = text;
    });
  }

  function aiQueueItemHtml(it) {
    const answered = it.status === 'answered' && it.answer;
    return '<div class="aiq-item" data-id="' + escapeAttr(it.id) + '">' +
      '<div class="aiq-head">' +
        '<span class="aiq-mode">' + escapeHtml(AI_MODE_LABELS[it.mode] || it.modeLabel || 'سؤال') + '</span>' +
        '<span class="aiq-book">' + escapeHtml(it.bookTitle || '') + '</span>' +
        '<span class="aiq-time">' + escapeHtml(faDateTime(it.createdAt)) + '</span>' +
      '</div>' +
      '<div class="aiq-quote">' + escapeHtml(it.text || '') + '</div>' +
      (answered ? '<div class="aiq-answer">' + escapeHtml(it.answer) + '</div>' : '') +
      '<div class="aiq-actions">' +
        (answered
          ? '<button type="button" class="btn btn-sm btn-secondary" data-action="aiq-save-note" data-id="' + escapeAttr(it.id) + '">ذخیره به‌عنوان یادداشت</button>'
          : '<button type="button" class="btn btn-sm btn-primary" data-action="aiq-ask" data-id="' + escapeAttr(it.id) + '">بپرس ✨</button>') +
        '<button type="button" class="btn btn-sm btn-ghost" data-action="aiq-delete" data-id="' + escapeAttr(it.id) + '">حذف</button>' +
      '</div>' +
      '</div>';
  }
  function renderAiQueueInto(container, emptyHtml) {
    if (!container) return;
    const items = state.aiQueue.slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    if (!items.length) {
      container.innerHTML = emptyHtml || '<div class="aiq-empty"><span class="de-orn">✦</span>صف خالی است.<br>متن‌هایی را که می‌خواهید توضیحشان را بپرسید با «توضیح هوشمند ✨» انتخاب کنید؛ حتی وقتی آفلاین هستید این‌جا ذخیره می‌شوند.</div>';
    } else {
      container.innerHTML = items.map(aiQueueItemHtml).join('');
    }
  }
  function aiQueueHintText() {
    if (aiConfigured() && navigator.onLine) return 'آنلاین هستید و کلید شخصی هوش مصنوعی تنظیم شده است؛ با «بپرس ✨» پاسخ را مستقیم بگیرید.';
    if (!navigator.onLine) return 'فعلاً آفلاین هستید؛ هر وقت اینترنت وصل شد و کلید شخصی تنظیم بود، با یک ضربه بپرسید.';
    return 'هنوز کلید هوش مصنوعی تنظیم نشده است؛ از «تنظیمات ← ✨ هوش مصنوعی» کلید شخصی خود را وارد کنید یا سؤال‌ها را همین‌جا نگه دارید.';
  }
  function renderAiQueueModalList() {
    const hint = $('#aiq-hint');
    if (hint) hint.textContent = aiQueueHintText();
    renderAiQueueInto($('#aiq-list'));
  }
  function openAiQueueModal() {
    renderAiQueueModalList();
    $('#modal-ai-queue').hidden = false;
  }

  async function askQueueItem(id) {
    const item = state.aiQueue.find((i) => i.id === id);
    if (!item) return;
    if (!navigator.onLine) { toast('آفلاین هستید؛ برای پرسیدن به اینترنت نیاز است', 'error'); return; }
    if (!aiConfigured()) { toast('اول کلید شخصی هوش مصنوعی را در «تنظیمات ← ✨ هوش مصنوعی» وارد کنید', 'error', 4200); return; }
    const btn = document.querySelector('[data-action="aiq-ask"][data-id="' + id + '"]');
    if (btn) { btn.disabled = true; btn.textContent = 'در حال پرسیدن…'; }
    try {
      const answer = await askAi(item.text, item.mode);
      item.status = 'answered';
      item.answer = answer;
      item.answeredAt = Date.now();
      await dbPut('aiQueue', item);
      updateQueueBadges();
      if (!$('#drawer').hidden) renderDrawer();
      if (!$('#modal-ai-queue').hidden) renderAiQueueModalList();
      toast('پاسخ آماده شد ✨', 'success');
    } catch (err) {
      toast('پاسخ نگرفتیم: ' + ((err && err.message) || err), 'error', 4200);
      if (btn) { btn.disabled = false; btn.textContent = 'بپرس ✨'; }
    }
  }
  async function deleteQueueItem(id) {
    await dbDelete('aiQueue', id);
    state.aiQueue = state.aiQueue.filter((i) => i.id !== id);
    updateQueueBadges();
    if (!$('#drawer').hidden) renderDrawer();
    if (!$('#modal-ai-queue').hidden) renderAiQueueModalList();
  }

  /* ═══════════════ کشوی ابزارهای کتاب ═══════════════ */
  function openDrawer(tab) {
    if (!state.currentBook) return;
    if (tab) state.drawerTab = tab;
    $('#drawer').hidden = false;
    $('#drawer-backdrop').hidden = false;
    renderDrawer();
  }
  function closeDrawer() {
    $('#drawer').hidden = true;
    $('#drawer-backdrop').hidden = true;
  }

  function renderDrawer() {
    const body = $('#drawer-body');
    if (!body) return;
    $$('.dtab').forEach((t) => t.classList.toggle('is-active', t.dataset.drawerTab === state.drawerTab));
    const book = state.currentBook;
    if (!book) { body.innerHTML = '<div class="drawer-empty">کتابی باز نیست.</div>'; return; }
    body.scrollTop = 0;
    if (state.drawerTab === 'toc') renderToc(body);
    else if (state.drawerTab === 'search') renderSearchTab(body);
    else if (state.drawerTab === 'bookmarks') renderBookmarksTab(body);
    else if (state.drawerTab === 'highlights') renderHighlightsTab(body);
    else if (state.drawerTab === 'queue') renderQueueTab(body);
  }

  function renderToc(body) {
    if (!state.chapters.length) {
      body.innerHTML = '<div class="drawer-empty"><span class="de-orn">✦</span>' +
        (state.currentBook.format === 'pdf'
          ? 'این PDF نسخهٔ متنی بازچینی‌شده ندارد.<br>برای پیمایش، از صفحه‌های نمای اصلی PDF و دکمه‌های پایین استفاده کنید.'
          : 'فهرستی برای این کتاب موجود نیست.') + '</div>';
      return;
    }
    let html = '';
    state.chapters.forEach((ch, i) => {
      const active = i === state.chapterIndex && state.viewMode === 'reflow';
      const minutes = Math.max(1, Math.round(ch.totalChars / 900));
      html += '<button type="button" class="toc-item' + (active ? ' is-current' : '') + '" data-action="toc-jump" data-index="' + i + '">' +
        '<span class="toc-num">' + faNum(i + 1) + '</span>' +
        '<span class="toc-title">' + escapeHtml(ch.title) + '</span>' +
        '<span class="toc-meta">' + faNum(minutes) + ' دقیقه</span>' +
        '</button>';
    });
    body.innerHTML = html;
  }

  function makeSnippet(plain, idx, len) {
    const beforeStart = Math.max(0, idx - 42);
    const afterEnd = Math.min(plain.length, idx + len + 70);
    return {
      before: (beforeStart > 0 ? '…' : '') + plain.slice(beforeStart, idx).replace(/\s+/g, ' '),
      match: plain.slice(idx, idx + len),
      after: plain.slice(idx + len, afterEnd).replace(/\s+/g, ' ') + (afterEnd < plain.length ? '…' : ''),
    };
  }
  function searchInBook(query) {
    const q = String(query || '').trim();
    if (q.length < 2) return [];
    const results = [];
    const needle = q.toLocaleLowerCase('fa');
    for (let ci = 0; ci < state.chapters.length; ci++) {
      const plain = state.chapters[ci].plain;
      const hay = plain.toLocaleLowerCase('fa');
      let idx = 0;
      let perChapter = 0;
      while (results.length < 80 && perChapter < 25) {
        idx = hay.indexOf(needle, idx);
        if (idx === -1) break;
        const sn = makeSnippet(plain, idx, q.length);
        results.push({ chapterIndex: ci, start: idx, end: idx + q.length, before: sn.before, match: sn.match, after: sn.after });
        idx += Math.max(1, q.length);
        perChapter++;
      }
    }
    return results;
  }

  function renderSearchTab(body) {
    if (!state.chapters.length) {
      body.innerHTML = '<div class="drawer-empty"><span class="de-orn">✦</span>جستجو در متن برای این PDF (بدون نسخهٔ بازچینی) در دسترس نیست.</div>';
      return;
    }
    body.innerHTML = '<div class="drawer-search-row">' +
      '<input type="search" id="inbook-search" class="input" placeholder="جستجو در متن کتاب…" value="' + escapeAttr(state.inBookSearch) + '" autocomplete="off" aria-label="جستجو در متن کتاب">' +
      '</div><div id="search-results"></div>';
    renderSearchResults();
  }
  function renderSearchResults() {
    const container = $('#search-results');
    if (!container) return;
    const q = state.inBookSearch.trim();
    if (q.length < 2) {
      container.innerHTML = '<div class="drawer-empty">برای جست‌وجو در متن کتاب، حداقل دو حرف بنویسید.</div>';
      return;
    }
    const results = searchInBook(q);
    state.searchResults = results;
    if (!results.length) {
      container.innerHTML = '<div class="drawer-empty">«' + escapeHtml(q) + '» در این کتاب پیدا نشد.</div>';
      return;
    }
    let html = '<div class="search-count">' + faNum(results.length) + ' نتیجه در ' + faNum(new Set(results.map((r) => r.chapterIndex)).size) + ' ' + unitLabel(state.currentBook) + '</div>';
    results.forEach((r, i) => {
      html += '<button type="button" class="search-result" data-action="search-jump" data-idx="' + i + '">' +
        '<span class="sr-title">' + escapeHtml(state.chapters[r.chapterIndex].title) + '</span>' +
        '<span class="sr-text">' + escapeHtml(r.before) + '<mark>' + escapeHtml(r.match) + '</mark>' + escapeHtml(r.after) + '</span>' +
        '</button>';
    });
    container.innerHTML = html;
  }

  function renderBookmarksTab(body) {
    const book = state.currentBook;
    const list = state.bookmarks.filter((b) => b.bookId === book.id).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    if (!list.length) {
      body.innerHTML = '<div class="drawer-empty"><span class="de-orn">🔖</span>هنوز نشانکی ندارید.<br>در هر بخش از کتاب، دکمهٔ نشانک بالای صفحه را بزنید تا این‌جا ذخیره شود.</div>';
      return;
    }
    body.innerHTML = list.map((bm) =>
      '<div class="list-card">' +
        '<button type="button" class="list-card-main" data-action="bookmark-jump" data-id="' + escapeAttr(bm.id) + '">' +
          '<div class="list-card-top"><span class="list-card-chapter">' + escapeHtml(bm.chapterTitle || (bm.kind === 'page' ? 'صفحهٔ ' + faNum(bm.page) : unitLabel(book))) + '</span></div>' +
          '<div class="list-card-quote">' + escapeHtml(bm.text || '') + '</div>' +
          '<div class="list-card-meta">' + escapeHtml(faDateTime(bm.createdAt)) + '</div>' +
        '</button>' +
        '<button type="button" class="icon-btn list-card-del" data-action="bookmark-delete" data-id="' + escapeAttr(bm.id) + '" aria-label="حذف نشانک"><svg class="ic"><use href="#i-trash"/></svg></button>' +
      '</div>'
    ).join('');
  }

  function renderHighlightsTab(body) {
    const book = state.currentBook;
    const list = state.highlights.filter((h) => h.bookId === book.id)
      .sort((a, b) => (a.chapterIndex - b.chapterIndex) || (a.start - b.start) || (a.createdAt - b.createdAt));
    const head = '<div class="drawer-section-head">' +
      '<span class="ds-title">' + (list.length ? faNum(list.length) + ' هایلایت و یادداشت' : 'هایلایت‌ها و یادداشت‌ها') + '</span>' +
      '<button type="button" class="btn btn-sm btn-secondary" data-action="export-highlights-md"><svg class="ic"><use href="#i-download"/></svg><span>خروجی Markdown</span></button>' +
      '</div>';
    if (!list.length) {
      body.innerHTML = head + '<div class="drawer-empty"><span class="de-orn">✍️</span>هنوز هایلایت یا یادداشتی نساخته‌اید.<br>متنی را انتخاب کنید تا نوار «هایلایت · یادداشت · توضیح هوشمند ✨» ظاهر شود.</div>';
      return;
    }
    body.innerHTML = head + list.map((h) => {
      const chTitle = (state.chapters[h.chapterIndex] && state.chapters[h.chapterIndex].title) || (unitLabel(book) + ' ' + faNum(h.chapterIndex + 1));
      return '<div class="list-card">' +
        '<button type="button" class="list-card-main" data-action="highlight-jump" data-id="' + escapeAttr(h.id) + '">' +
          '<div class="list-card-top"><span class="hl-dot ' + escapeAttr(h.color || 'yellow') + '"></span><span class="list-card-chapter">' + escapeHtml(chTitle) + '</span></div>' +
          '<div class="list-card-quote">' + escapeHtml(h.text || '') + '</div>' +
          (h.note && h.note.trim() ? '<div class="list-card-note">' + escapeHtml(h.note) + '</div>' : '') +
          '<div class="list-card-meta">' + escapeHtml(faDateTime(h.createdAt)) + '</div>' +
        '</button>' +
        '<button type="button" class="icon-btn list-card-del" data-action="highlight-delete" data-id="' + escapeAttr(h.id) + '" aria-label="حذف هایلایت"><svg class="ic"><use href="#i-trash"/></svg></button>' +
      '</div>';
    }).join('');
  }

  function renderQueueTab(body) {
    body.innerHTML = '<p class="hint" style="margin:0 2px 10px">' + escapeHtml(aiQueueHintText()) + '</p><div id="drawer-queue-list"></div>';
    renderAiQueueInto($('#drawer-queue-list'));
  }

  function exportHighlightsMarkdown() {
    const book = state.currentBook;
    if (!book) return;
    const hls = state.highlights.filter((h) => h.bookId === book.id)
      .sort((a, b) => (a.chapterIndex - b.chapterIndex) || (a.start - b.start) || (a.createdAt - b.createdAt));
    if (!hls.length) { toast('برای این کتاب هنوز هایلایت یا یادداشتی نیست', 'error'); return; }
    const colorFa = { yellow: 'زرد', green: 'سبز', pink: 'صورتی' };
    let md = '# هایلایت‌ها و یادداشت‌های «' + book.title + '»\n\n';
    if (book.author) md += 'نویسنده: ' + book.author + '\n\n';
    md += 'تاریخ خروجی: ' + faDate(Date.now()) + '\n\n---\n\n';
    let lastChapter = -1;
    for (const h of hls) {
      if (h.chapterIndex !== lastChapter) {
        const ch = state.chapters[h.chapterIndex];
        md += '## ' + (ch ? ch.title : unitLabel(book) + ' ' + faNum(h.chapterIndex + 1)) + '\n\n';
        lastChapter = h.chapterIndex;
      }
      md += '- **[هایلایت ' + (colorFa[h.color] || 'زرد') + ']** «' + String(h.text || '').replace(/\n/g, ' ') + '»\n';
      if (h.note && h.note.trim()) {
        md += '  - **یادداشت:** ' + h.note.trim().replace(/\n/g, '\n    ') + '\n';
      }
      md += '\n';
    }
    downloadFile('highlights-' + sanitizeFilename(book.title) + '.md', md, 'text/markdown;charset=utf-8');
    toast('خروجی Markdown آماده شد ✓ (' + faNum(hls.length) + ' مورد)', 'success');
  }

  /* ═══════════════ پیمایش از کشو ═══════════════ */
  function jumpToChapterOffset(chapterIndex, offset, flashRange) {
    if (!state.currentBook || !state.chapters.length) return;
    closeDrawer();
    if (state.viewMode !== 'reflow') {
      switchViewMode('reflow').then(() => {
        state.chapterIndex = clamp(chapterIndex, 0, state.chapters.length - 1);
        state.currentOffset = offset;
        state.searchFlash = flashRange || null;
        renderChapter(state.chapterIndex);
        requestAnimationFrame(() => {
          scrollToOffsetInChapter(state.chapterIndex, offset);
          updateBookmarkButton();
          updateProgressUI();
          scheduleSavePosition();
        });
      });
      return;
    }
    if (chapterIndex !== state.chapterIndex) {
      state.chapterIndex = chapterIndex;
      state.currentOffset = offset;
      state.searchFlash = flashRange || null;
      renderChapter(chapterIndex);
      requestAnimationFrame(() => {
        scrollToOffsetInChapter(chapterIndex, offset);
        updateBookmarkButton();
        updateProgressUI();
        scheduleSavePosition();
      });
    } else {
      state.searchFlash = flashRange || null;
      if (flashRange) renderChapter(state.chapterIndex);
      requestAnimationFrame(() => {
        scrollToOffsetInChapter(state.chapterIndex, offset);
        updateBookmarkButton();
        updateProgressUI();
        scheduleSavePosition();
      });
    }
  }

  function jumpToBookmark(bmId) {
    const bm = state.bookmarks.find((b) => b.id === bmId);
    if (!bm || !state.currentBook) return;
    closeDrawer();
    if (bm.kind === 'page') {
      if (state.viewMode !== 'original' && state.currentBook.format === 'pdf') {
        switchViewMode('original').then(() => requestAnimationFrame(() => scrollToPdfPage(bm.page || 1)));
      } else {
        scrollToPdfPage(bm.page || 1);
      }
      return;
    }
    jumpToChapterOffset(bm.chapterIndex, bm.start || 0, null);
  }

  function jumpToHighlight(hlId) {
    const hl = state.highlights.find((h) => h.id === hlId);
    if (!hl || !state.currentBook) return;
    if (hl.chapterIndex >= state.chapters.length) { closeDrawer(); return; }
    jumpToChapterOffset(hl.chapterIndex, hl.start || 0, { chapterIndex: hl.chapterIndex, start: hl.start, end: hl.end });
    setTimeout(() => {
      if (state.searchFlash && state.searchFlash.start === hl.start) {
        state.searchFlash = null;
        refreshChapterKeepScroll();
      }
    }, 2400);
  }

  function jumpToSearchResult(idx) {
    const r = state.searchResults[idx];
    if (!r) return;
    closeDrawer();
    const flash = { chapterIndex: r.chapterIndex, start: r.start, end: r.end };
    jumpToChapterOffset(r.chapterIndex, r.start, flash);
    setTimeout(() => {
      if (state.searchFlash && state.searchFlash.start === flash.start && state.searchFlash.chapterIndex === flash.chapterIndex) {
        state.searchFlash = null;
        refreshChapterKeepScroll();
      }
    }, 2600);
  }

  /* ═══════════════ TTS (آفلاین با موتور دستگاه) ═══════════════ */
  function splitForTts(text) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (!clean) return [];
    const sentences = clean.match(/[^.!?؟!۔]+[.!?؟!۔]*/g) || [clean];
    const chunks = [];
    let buf = '';
    for (const s of sentences) {
      if ((buf + ' ' + s).length > 170 && buf) { chunks.push(buf.trim()); buf = s.trim(); }
      else buf = (buf ? buf + ' ' : '') + s.trim();
    }
    if (buf.trim()) chunks.push(buf.trim());
    return chunks.map((t) => {
      const latin = (t.match(/[A-Za-z]/g) || []).length;
      const lang = latin > t.length * 0.5 ? 'en-US' : (state.settings.dir === 'ltr' ? 'en-US' : 'fa-IR');
      return { text: t, lang: lang };
    });
  }
  function speakNextTts() {
    const tts = state.tts;
    const btn = $('#btn-tts');
    if (!tts.speaking || tts.idx >= tts.queue.length) {
      const finished = tts.speaking && tts.idx >= tts.queue.length;
      stopTts();
      if (finished) toast('پایان خواندن این بخش', '', 1800);
      return;
    }
    const chunk = tts.queue[tts.idx++];
    try {
      const u = new SpeechSynthesisUtterance(chunk.text);
      u.lang = chunk.lang;
      u.rate = 1;
      u.onend = () => { if (tts.speaking) speakNextTts(); };
      u.onerror = () => { if (tts.speaking) stopTts(); };
      window.speechSynthesis.speak(u);
      if (btn) { btn.classList.add('is-active'); btn.setAttribute('aria-label', 'توقف پخش صدا'); }
    } catch (e) {
      stopTts();
      toast('پخش صدا در این دستگاه ممکن نشد', 'error');
    }
  }
  function toggleTts() {
    if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
      toast('مرورگر شما پخش صدا را پشتیبانی نمی‌کند', 'error');
      return;
    }
    if (state.tts.speaking) { stopTts(); return; }
    if (state.viewMode !== 'reflow' || !state.chapters.length) {
      toast('پخش صدا فقط در نمای متنی در دسترس است', 'error');
      return;
    }
    const ch = state.chapters[state.chapterIndex];
    if (!ch) return;
    const from = clamp(state.currentOffset || 0, 0, ch.plain.length);
    const chunks = splitForTts(ch.plain.slice(from));
    if (!chunks.length) { toast('متنی برای خواندن نیست', 'error'); return; }
    try { window.speechSynthesis.cancel(); } catch (e) {}
    state.tts = { speaking: true, queue: chunks, idx: 0 };
    const btn = $('#btn-tts');
    if (btn) { btn.classList.add('is-active'); btn.setAttribute('aria-label', 'توقف پخش صدا'); btn.title = 'توقف پخش صدا'; }
    speakNextTts();
  }

  /* ═══════════════ تایمر مطالعهٔ روزانه ═══════════════ */
  function updateTimerPill() {
    const rec = state.readingLog[todayKey()];
    const sec = (rec ? rec.seconds || 0 : 0) + state.readingSecondsPending;
    const text = sec < 60 ? ('امروز ' + faNum(sec) + ' ثانیه') : ('امروز ' + faNum(Math.floor(sec / 60)) + ' دقیقه');
    const el = $('#timer-pill-text');
    if (el) el.textContent = text;
  }
  async function flushReadingTime() {
    const add = state.readingSecondsPending;
    if (add <= 0) return;
    state.readingSecondsPending = 0;
    const key = todayKey();
    const rec = state.readingLog[key] || { date: key, seconds: 0 };
    rec.seconds = (rec.seconds || 0) + add;
    rec.updatedAt = Date.now();
    state.readingLog[key] = rec;
    try { await dbPut('readingLog', rec); } catch (e) {}
    updateTimerPill();
    if ($('#reader-view').hidden) renderTodayStat();
  }
  function startReadingTimer() {
    stopReadingTimer(true);
    state.lastActivity = Date.now();
    state.readingTimer = setInterval(() => {
      if (!state.currentBook || $('#reader-view').hidden) return;
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - state.lastActivity > 180000) return;
      state.readingSecondsPending += 1;
      updateTimerPill();
      if (state.readingSecondsPending >= 2) flushReadingTime();
    }, 1000);
  }
  function stopReadingTimer(keepPending) {
    if (state.readingTimer) { clearInterval(state.readingTimer); state.readingTimer = null; }
    if (!keepPending) flushReadingTime();
  }
  function markActivity() { state.lastActivity = Date.now(); }

  /* ═══════════════ تنظیمات ذخیرهٔ پشتیبان ═══════════════ */
  function exportBackup() {
    Promise.all([
      dbGetAll('books'), dbGetAll('chapters'), dbGetAll('bookmarks'), dbGetAll('highlights'),
      dbGetAll('aiQueue'), dbGetAll('settings'), dbGetAll('readingLog'),
    ]).then(([books, chapters, bookmarks, highlights, aiQueue, settingsRows, readingLog]) => {
      const settings = {};
      settingsRows.forEach((r) => { settings[r.key] = r.value; });
      const backup = {
        app: 'book-reader',
        appName: APP_NAME,
        version: 1,
        exportedAt: new Date().toISOString(),
        note: 'فایل‌های باینری PDF/EPUB و کلید API در این پشتیبان نیستند؛ متن‌های بازچینی‌شده، نشانک‌ها، هایلایت‌ها، یادداشت‌ها، صف هوش مصنوعی، پیشرفت مطالعه و تنظیمات همراه آن هستند.',
        settings: settings,
        books: books,
        chapters: chapters,
        bookmarks: bookmarks,
        highlights: highlights,
        aiQueue: aiQueue,
        readingLog: readingLog,
      };
      downloadFile('ketabkhan-backup-' + todayKey() + '.json', JSON.stringify(backup, null, 2), 'application/json;charset=utf-8');
      toast('پشتیبان دانلود شد ✓ (' + faNum(books.length) + ' کتاب، ' + faNum(highlights.length) + ' هایلایت/یادداشت، ' + faNum(aiQueue.length) + ' سؤال صف)', 'success', 4200);
    }).catch((err) => {
      console.error(err);
      toast('تهیهٔ پشتیبان ناموفق بود', 'error');
    });
  }

  function confirmDialog(opts) {
    return new Promise((resolve) => {
      state.confirmResolve = resolve;
      $('#confirm-title').textContent = opts.title || 'تأیید';
      $('#confirm-body').innerHTML = opts.bodyHtml || '';
      const iconEl = $('#confirm-icon');
      if (iconEl) {
        iconEl.className = 'modal-icon ' + (opts.danger ? 'tint-danger' : 'tint-amber');
        iconEl.innerHTML = '<svg class="ic"><use href="#' + (opts.icon || (opts.danger ? 'i-trash' : 'i-info')) + '"/></svg>';
      }
      const ok = $('#confirm-ok');
      ok.textContent = opts.okText || 'تأیید';
      ok.className = 'btn ' + (opts.danger ? 'btn-danger' : 'btn-primary');
      $('#confirm-cancel').textContent = opts.cancelText || 'انصراف';
      $('#modal-confirm').hidden = false;
    });
  }
  function resolveConfirm(ok) {
    $('#modal-confirm').hidden = true;
    const r = state.confirmResolve;
    state.confirmResolve = null;
    if (r) r(!!ok);
  }

  async function handleBackupFile(file) {
    if (!file) return;
    let data;
    try { data = JSON.parse(await file.text()); } catch (e) { toast('فایل JSON معتبر نبود', 'error'); return; }
    if (!data || data.app !== 'book-reader' || !Array.isArray(data.books)) {
      toast('این فایل، پشتیبان کتاب‌یار نیست', 'error');
      return;
    }
    const ok = await confirmDialog({
      title: 'بازیابی پشتیبان؟',
      bodyHtml: 'این پشتیبان شامل <strong>' + faNum(data.books.length) + '</strong> کتاب، <strong>' + faNum((data.highlights || []).length) + '</strong> هایلایت/یادداشت، <strong>' + faNum((data.bookmarks || []).length) + '</strong> نشانک و <strong>' + faNum((data.aiQueue || []).length) + '</strong> سؤال صف است. موارد هم‌شناسه با نسخهٔ پشتیبان جایگزین می‌شوند.',
      okText: 'بازیابی کن',
      cancelText: 'انصراف',
      danger: false,
      icon: 'i-upload',
    });
    if (!ok) return;
    try {
      const db = await openDB();
      await new Promise((resolve, reject) => {
        const t = db.transaction(['books', 'chapters', 'bookmarks', 'highlights', 'aiQueue', 'settings', 'readingLog'], 'readwrite');
        (data.books || []).forEach((b) => { if (b && b.id) { if (b.id === SAMPLE_ID) b.isSample = true; t.objectStore('books').put(b); } });
        (data.chapters || []).forEach((c) => { if (c && c.bookId && Array.isArray(c.list)) t.objectStore('chapters').put(c); });
        (data.bookmarks || []).forEach((b) => { if (b && b.id) t.objectStore('bookmarks').put(b); });
        (data.highlights || []).forEach((h) => { if (h && h.id) t.objectStore('highlights').put(h); });
        (data.aiQueue || []).forEach((q) => { if (q && q.id) t.objectStore('aiQueue').put(q); });
        (data.readingLog || []).forEach((r) => { if (r && r.date) t.objectStore('readingLog').put(r); });
        if (data.settings) {
          Object.keys(data.settings).forEach((k) => {
            if (k !== 'seedDone' && k !== 'pdfEnhance') t.objectStore('settings').put({ key: k, value: data.settings[k] });
          });
          if (data.settings.pdfEnhance) t.objectStore('settings').put({ key: 'pdfEnhance', value: data.settings.pdfEnhance });
        }
        t.oncomplete = () => resolve();
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error || new Error('abort'));
      });
      await reloadAllState();
      renderLibrary();
      await updateStorageDisplay();
      closeModal($('#modal-settings'));
      toast('بازیابی کامل شد ✓ (' + faNum(data.books.length) + ' کتاب، ' + faNum((data.highlights || []).length) + ' هایلایت/یادداشت)', 'success', 4200);
    } catch (err) {
      console.error(err);
      toast('بازیابی پشتیبان ناموفق بود', 'error');
    }
  }

  /* ═══════════════ حذف کتاب ═══════════════ */
  async function requestDeleteBook(bookId) {
    const book = state.books.find((b) => b.id === bookId);
    if (!book) return;
    const ok = await confirmDialog({
      title: 'حذف کامل کتاب؟',
      bodyHtml: 'کتاب «<strong>' + escapeHtml(book.title) + '</strong>» با <strong>فایل اصلی، ' + unitLabel(book) + 'های بازچینی‌شده، نشانک‌ها، هایلایت‌ها، یادداشت‌ها و سؤال‌های صف هوش مصنوعی</strong> برای همیشه از این دستگاه حذف می‌شود. این کار برگشت‌پذیر نیست.',
      okText: 'حذف کامل',
      cancelText: 'انصراف',
      danger: true,
      icon: 'i-trash',
    });
    if (!ok) return;
    const wasCurrent = state.currentBook && state.currentBook.id === bookId;
    const before = await computeStorageUsage();
    if (wasCurrent) await closeReader(true);
    await deleteBookEverywhere(bookId);
    const after = await computeStorageUsage();
    const freed = Math.max(0, before - after);
    await reloadAllState();
    renderLibrary();
    await updateStorageDisplay();
    toast('کتاب و همهٔ داده‌هایش حذف شد — ' + formatBytes(freed) + ' آزاد شد', 'success', 3800);
  }

  /* ═══════════════ مودال‌ها و شیت‌ها ═══════════════ */
  function openModal(el) { if (el) el.hidden = false; }
  function closeModal(el) {
    if (!el) return;
    el.hidden = true;
    if (el.id === 'modal-add') {
      const errEl = $('#url-error'); if (errEl) { errEl.hidden = true; errEl.textContent = ''; }
      const prog = $('#url-progress'); if (prog) prog.hidden = true;
      const processing = $('#add-processing'); if (processing) processing.hidden = true;
    }
    if (el.id === 'modal-ai-queue') { /* nothing */ }
  }
  function closeAllOverlays() {
    ['modal-add', 'modal-reflow', 'modal-confirm', 'modal-settings', 'modal-ai-queue', 'ai-sheet', 'note-sheet', 'prefs-sheet', 'drawer', 'drawer-backdrop', 'hl-pop', 'selection-bar'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.hidden = true;
    });
    state.reflowResolve = null;
    state.confirmResolve = null;
  }

  function openAddModal() {
    const modal = $('#modal-add');
    modal.hidden = false;
    const errEl = $('#url-error'); if (errEl) { errEl.hidden = true; errEl.textContent = ''; }
    const prog = $('#url-progress'); if (prog) prog.hidden = true;
    const restore = $('#sample-restore');
    if (restore) restore.hidden = state.books.some((b) => b.id === SAMPLE_ID);
  }

  function syncByokUI() {
    const b = state.byok;
    const prov = $('#ai-provider');
    const ep = $('#ai-endpoint');
    const md = $('#ai-model');
    const key = $('#ai-key');
    if (prov) prov.value = b.provider || 'none';
    if (ep) ep.value = b.endpoint || '';
    if (md) md.value = b.model || '';
    if (key) key.value = b.key || '';
    const st = $('#ai-key-status');
    if (!st) return;
    if (aiConfigured()) {
      st.textContent = 'کلید ذخیره شده است ✓ (' + aiProviderLabel() + ' · ' + b.model + ') — فقط در همین مرورگر (localStorage).';
      st.style.color = 'var(--sage)';
    } else if ((b.key || '').trim() && b.provider !== 'none') {
      st.textContent = 'آدرس سرویس یا نام مدل کامل نیست؛ تا کامل شدن، سؤال‌ها در صف آفلاین ذخیره می‌شوند.';
      st.style.color = 'var(--danger)';
    } else {
      st.textContent = 'هنوز کلیدی ذخیره نشده است؛ سؤال‌ها در صف آفلاین ذخیره می‌شوند تا هر وقت خواستید بپرسید.';
      st.style.color = '';
    }
  }

  function openSettings(tab) {
    switchSettingsTab(tab || 'ai');
    syncByokUI();
    $('#modal-settings').hidden = false;
  }
  function switchSettingsTab(tab) {
    $$('.stab').forEach((t) => t.classList.toggle('is-active', t.dataset.settingsTab === tab));
    $$('.settings-panel').forEach((p) => { p.hidden = p.dataset.settingsPanel !== tab; });
  }

  function openPrefs() {
    syncPrefsUI();
    $('#prefs-sheet').hidden = false;
  }
  function closePrefsSheet() {
    const el = $('#prefs-sheet');
    if (el) el.hidden = true;
  }

  /* ═══════════════ رویدادها ═══════════════ */
  function bindEvents() {
    /* جستجو و فیلتر کتابخانه */
    const searchInput = $('#lib-search');
    if (searchInput) {
      searchInput.addEventListener('input', () => {
        state.searchQuery = searchInput.value;
        renderLibrary();
      });
    }
    const filters = $('#lib-filters');
    if (filters) {
      filters.addEventListener('click', (e) => {
        const chip = e.target.closest('[data-filter]');
        if (!chip) return;
        state.filter = chip.dataset.filter;
        renderLibrary();
      });
    }

    /* انتخاب فایل و کشیدن و رها کردن */
    const fileInput = $('#file-input');
    if (fileInput) {
      fileInput.addEventListener('change', (e) => {
        const files = Array.from(fileInput.files || []);
        fileInput.value = '';
        handleFiles(files);
      });
    }
    const dropzone = $('#dropzone');
    if (dropzone) {
      ['dragenter', 'dragover'].forEach((ev) => dropzone.addEventListener(ev, (e) => {
        e.preventDefault(); e.stopPropagation();
        dropzone.classList.add('is-drag');
      }));
      ['dragleave', 'drop'].forEach((ev) => dropzone.addEventListener(ev, (e) => {
        e.preventDefault(); e.stopPropagation();
        dropzone.classList.remove('is-drag');
      }));
      dropzone.addEventListener('drop', (e) => {
        if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) handleFiles(e.dataTransfer.files);
      });
    }
    const urlForm = $('#url-form');
    if (urlForm) urlForm.addEventListener('submit', handleUrlSubmit);
    const importInput = $('#import-input');
    if (importInput) {
      importInput.addEventListener('change', (e) => {
        const f = importInput.files && importInput.files[0];
        importInput.value = '';
        if (f) handleBackupFile(f);
      });
    }

    /* تنظیمات هوش مصنوعی */
    const prov = $('#ai-provider');
    if (prov) {
      prov.addEventListener('change', () => {
        const val = prov.value;
        state.byok.provider = val;
        const preset = AI_PRESETS[val] || {};
        if (preset.endpoint) state.byok.endpoint = preset.endpoint;
        if (preset.model) state.byok.model = preset.model;
        saveByok();
        syncByokUI();
      });
    }

    /* تب‌های تنظیمات و کشو */
    document.addEventListener('click', (e) => {
      const stab = e.target.closest('[data-settings-tab]');
      if (stab) { switchSettingsTab(stab.dataset.settingsTab); return; }
      const dtab = e.target.closest('[data-drawer-tab]');
      if (dtab) { state.drawerTab = dtab.dataset.drawerTab; renderDrawer(); return; }
      const vt = e.target.closest('[data-viewmode]');
      if (vt) { switchViewMode(vt.dataset.viewmode); return; }
      const themePick = e.target.closest('[data-theme-pick]');
      if (themePick) { saveSetting('theme', themePick.dataset.themePick); if (!$('#reader-view').hidden) applyPdfFilters(); return; }
      const fontPick = e.target.closest('[data-font-pick]');
      if (fontPick) { saveSetting('font', fontPick.dataset.fontPick); return; }
      const dirPick = e.target.closest('[data-dir-pick]');
      if (dirPick) { saveSetting('dir', dirPick.dataset.dirPick === 'ltr' ? 'ltr' : 'rtl'); if (state.currentBook && state.viewMode === 'reflow') refreshChapterKeepScroll(); return; }
      const aiModeBtn = e.target.closest('[data-ai-mode]');
      if (aiModeBtn) { handleAiMode(aiModeBtn.dataset.aiMode); return; }
    });

    /* اسلایدرهای شیت قلم و تم */
    const prefRangeBind = (id, key, transform, fmt) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('input', () => {
        const val = transform ? transform(el.value) : Number(el.value);
        state.settings[key] = val;
        applySettings();
        if (key === 'dailyGoal') renderTodayStat();
        persistSettingDebounced(key, val);
      });
      el.addEventListener('change', () => {
        dbPut('settings', { key: key, value: state.settings[key] }).catch(() => {});
      });
    };
    prefRangeBind('pref-font-size', 'fontSize', (v) => parseInt(v, 10));
    prefRangeBind('pref-line-height', 'lineHeight', (v) => parseFloat(v));
    prefRangeBind('pref-width', 'width', (v) => parseInt(v, 10));
    prefRangeBind('pref-goal', 'dailyGoal', (v) => parseInt(v, 10));

    /* بهبود نمایش PDF */
    const bindPdfEnh = () => {
      const c = $('#pdf-contrast'), b = $('#pdf-brightness'), dy = $('#pdf-deyellow'), sd = $('#pdf-smartdark');
      const commit = (debounced) => {
        applyPdfFilters();
        state.settings.pdfEnhance = Object.assign({}, state.pdfEnhance);
        if (debounced) persistSettingDebounced('pdfEnhance', state.settings.pdfEnhance);
        else dbPut('settings', { key: 'pdfEnhance', value: state.settings.pdfEnhance }).catch(() => {});
      };
      if (c) c.addEventListener('input', () => { state.pdfEnhance.contrast = parseFloat(c.value); commit(true); });
      if (c) c.addEventListener('change', () => commit(false));
      if (b) b.addEventListener('input', () => { state.pdfEnhance.brightness = parseFloat(b.value); commit(true); });
      if (b) b.addEventListener('change', () => commit(false));
      if (dy) dy.addEventListener('change', () => { state.pdfEnhance.deyellow = dy.checked; commit(false); });
      if (sd) sd.addEventListener('change', () => { state.pdfEnhance.smartdark = sd.checked; commit(false); });
    };
    bindPdfEnh();

    /* اسکرول خواندن */
    const readerScroll = $('#reader-scroll');
    if (readerScroll) {
      let rafPending = false;
      readerScroll.addEventListener('scroll', () => {
        markActivity();
        if (!state.currentBook) return;
        const pill = $('#timer-pill');
        if (pill) {
          pill.classList.add('is-tucked');
          if (state.pillTuckTimer) clearTimeout(state.pillTuckTimer);
          state.pillTuckTimer = setTimeout(() => {
            state.pillTuckTimer = null;
            pill.classList.remove('is-tucked');
          }, 650);
        }
        if (!$('#selection-bar').hidden) hideSelectionBar();
        if (!$('#hl-pop').hidden) hideHlPop();
        if (rafPending) return;
        rafPending = true;
        requestAnimationFrame(() => {
          rafPending = false;
          if (!state.currentBook) return;
          if (state.viewMode === 'reflow') updateReadingPositionFromScroll();
          else updatePdfPageFromScroll();
        });
      }, { passive: true });
    }
    document.addEventListener('keydown', markActivity, { passive: true });
    document.addEventListener('pointerdown', markActivity, { passive: true });

    /* تغییر اندازهٔ پنجره/چرخش گوشی: بازچینی اندازهٔ صفحه‌های PDF با حفظ درصد بزرگ‌نمایی */
    window.addEventListener('resize', debounce(() => {
      if (!state.currentBook || state.viewMode !== 'original' || !state.pdfDoc) return;
      applyPdfZoomLayout();
      rerenderPdfPages();
    }, 200));

    /* انتخاب متن */
    document.addEventListener('mouseup', (e) => {
      if (e.target && e.target.closest && e.target.closest('#selection-bar, #hl-pop')) return;
      setTimeout(maybeShowSelectionFromDom, 10);
    });
    document.addEventListener('touchend', (e) => {
      if (e.target && e.target.closest && e.target.closest('#selection-bar, #hl-pop')) return;
      setTimeout(maybeShowSelectionFromDom, 240);
    });
    document.addEventListener('selectionchange', debounce(() => {
      if (!state.currentBook || state.viewMode !== 'reflow') return;
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) {
        const bar = $('#selection-bar');
        if (bar && !bar.hidden && Date.now() - state.selectionShownAt > 350) hideSelectionBar();
        return;
      }
      const active = document.activeElement;
      if (active && active.closest && active.closest('#selection-bar, #hl-pop, #note-sheet, #ai-sheet, .modal-backdrop, .sheet-backdrop, textarea, input')) return;
      maybeShowSelectionFromDom();
    }, 280));

    /* نوار انتخاب متن: جلوگیری از پاک شدن انتخاب هنگام کلیک روی دکمه‌ها */
    const selBar = $('#selection-bar');
    if (selBar) {
      selBar.addEventListener('mousedown', (e) => {
        if (e.target.closest('button')) e.preventDefault();
      });
    }

    /* کلیک سراسری: اکشن‌ها، هایلایت‌ها، بستن پاپ‌اورها */
    document.addEventListener('click', (e) => {
      const actionEl = e.target.closest('[data-action]');
      if (actionEl) {
        handleAction(actionEl.dataset.action, actionEl, e);
        return;
      }
      const hlEl = e.target.closest('#reader-content .hl');
      if (hlEl && hlEl.dataset.hlId) {
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed) {
          openHlPop(hlEl.dataset.hlId, hlEl);
          return;
        }
      }
      const pop = $('#hl-pop');
      if (pop && !pop.hidden && !e.target.closest('#hl-pop')) hideHlPop();
      const bar = $('#selection-bar');
      if (bar && !bar.hidden && !e.target.closest('#selection-bar')) {
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed) hideSelectionBar();
      }
    });

    /* ورودی جستجوی داخل کتاب (delegated) */
    document.addEventListener('input', (e) => {
      if (e.target && e.target.id === 'inbook-search') {
        state.inBookSearch = e.target.value;
        renderSearchResults();
      }
    });

    /* ── سپر iOS Safari در برابر زوم/پرش دوضربه‌ای (Double-Tap Smart Zoom) ──
       فقط دوکس سریع (<۳۲۰ms) و نزدیک (<۳۰px) با یک انگشت و خارج از کنترل‌های ویرایشی را مهار می‌کند؛
       تک‌ضربه، اسکرول، انتخاب متن در کتاب‌خوان و پینچ‌زوم چندانگشتی دست‌نخورده می‌مانند. */
    (function installIosDoubleTapGuard() {
      let lastTap = { time: 0, x: 0, y: 0 };
      let touchStartInfo = null;
      document.addEventListener('touchstart', (e) => {
        if (e.touches && e.touches.length === 1) {
          const t = e.touches[0];
          touchStartInfo = {
            x: t.clientX,
            y: t.clientY,
            time: Date.now(),
            inReader: !!(e.target && e.target.closest && e.target.closest('#reader-content')),
          };
        } else {
          touchStartInfo = null;
        }
      }, { passive: true });
      document.addEventListener('touchend', (e) => {
        // فقط لمس تک‌انگشتی کامل‌شده (بدون هیچ انگشت باقی‌مانده) — پینچ‌زوم چندانگشتی هرگز مهار نمی‌شود
        if (e.touches && e.touches.length !== 0) { return; }
        if (!e.changedTouches || e.changedTouches.length !== 1) { lastTap = { time: 0, x: 0, y: 0 }; touchStartInfo = null; return; }
        const t = e.changedTouches[0];
        const now = Date.now();
        const target = e.target;
        const editable = !!(target && target.closest && target.closest('input, textarea, select, [contenteditable], [contenteditable="true"], [contenteditable=""]'));
        let selText = '';
        try { selText = window.getSelection ? String(window.getSelection()).trim() : ''; } catch (err) {}
        const moved = touchStartInfo ? Math.hypot(t.clientX - touchStartInfo.x, t.clientY - touchStartInfo.y) : 0;
        const selectingInReader = !!(touchStartInfo && touchStartInfo.inReader && moved > 8);
        const isDoubleTap = now - lastTap.time < 320 && Math.hypot(t.clientX - lastTap.x, t.clientY - lastTap.y) < 30;
        if (isDoubleTap && !editable && !selText && !selectingInReader) {
          if (e.cancelable) e.preventDefault();
          lastTap = { time: 0, x: 0, y: 0 };
          touchStartInfo = null;
          return;
        }
        lastTap = { time: now, x: t.clientX, y: t.clientY };
        touchStartInfo = null;
      }, { passive: false });
    })();

    /* اسکرول/ویژگی‌های Flush هنگام ترک صفحه */
    window.addEventListener('pagehide', () => { try { flushReadingTime(); } catch (e) {} });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flushReadingTime();
    });
    window.addEventListener('online', () => {
      if (!$('#modal-ai-queue').hidden) renderAiQueueModalList();
      if (!$('#drawer').hidden && state.drawerTab === 'queue') renderDrawer();
    });
    window.addEventListener('offline', () => {
      if (!$('#modal-ai-queue').hidden) renderAiQueueModalList();
    });

    /* Esc برای بستن لایه‌ها */
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (!$('#hl-pop').hidden) { hideHlPop(); return; }
      if (!$('#selection-bar').hidden) { hideSelectionBar(); return; }
      if (!$('#prefs-sheet').hidden) { closePrefsSheet(); return; }
      if (!$('#note-sheet').hidden) { closeNoteSheet(); return; }
      if (!$('#ai-sheet').hidden) { closeAiSheet(); return; }
      if (!$('#modal-confirm').hidden) { resolveConfirm(false); return; }
      if (!$('#drawer').hidden) { closeDrawer(); return; }
      if (!$('#modal-ai-queue').hidden) { $('#modal-ai-queue').hidden = true; return; }
      if (!$('#modal-settings').hidden) { closeModal($('#modal-settings')); return; }
      if (!$('#modal-add').hidden) { closeModal($('#modal-add')); return; }
    });
  }

  /* ═══════════════ اکشن‌ها ═══════════════ */
  function handleAction(action, el, e) {
    switch (action) {
      case 'open-add': openAddModal(); break;
      case 'close-modal': {
        const id = el.dataset.modal;
        if (id) closeModal(document.getElementById(id));
        break;
      }
      case 'open-settings': openSettings(); break;
      case 'open-ai-queue': openAiQueueModal(); break;
      case 'pick-file': { const fi = $('#file-input'); if (fi) fi.click(); break; }
      case 'restore-sample': createSampleBookRecord(true).then(() => { closeModal($('#modal-add')); updateStorageDisplay(); }); break;
      case 'reflow-yes': resolveReflow('yes'); break;
      case 'reflow-no': resolveReflow('no'); break;
      case 'back-to-original-pdf': switchViewMode('original'); break;
      case 'pdf-zoom-in': setPdfZoom(clampPdfZoom(state.pdfZoom + PDF_ZOOM_STEP)); break;
      case 'pdf-zoom-out': setPdfZoom(clampPdfZoom(state.pdfZoom - PDF_ZOOM_STEP)); break;
      case 'pdf-zoom-reset': setPdfZoom(PDF_ZOOM_DEFAULT); break;
      case 'dismiss-pdf-notice': { const notice = $('#pdf-text-notice'); if (notice) notice.hidden = true; break; }
      case 'confirm-ok': resolveConfirm(true); break;
      case 'confirm-cancel': resolveConfirm(false); break;
      case 'open-book': openBook(el.dataset.bookId); break;
      case 'delete-book': requestDeleteBook(el.dataset.bookId); break;
      case 'close-reader': closeReader(false); break;
      case 'toggle-bookmark': toggleBookmark(); break;
      case 'open-drawer': openDrawer(); break;
      case 'close-drawer': closeDrawer(); break;
      case 'open-prefs': openPrefs(); break;
      case 'close-prefs': closePrefsSheet(); break;
      case 'prev-chapter': goPrev(); break;
      case 'next-chapter': goNext(); break;
      case 'toggle-tts': toggleTts(); break;
      case 'mark-finished': markFinished(); break;
      case 'toc-jump': {
        const idx = parseInt(el.dataset.index, 10) || 0;
        closeDrawer();
        if (state.viewMode !== 'reflow') switchViewMode('reflow').then(() => changeChapter(idx));
        else changeChapter(idx);
        break;
      }
      case 'search-jump': jumpToSearchResult(parseInt(el.dataset.idx, 10) || 0); break;
      case 'bookmark-jump': jumpToBookmark(el.dataset.id); break;
      case 'bookmark-delete': deleteBookmark(el.dataset.id); break;
      case 'highlight-jump': jumpToHighlight(el.dataset.id); break;
      case 'highlight-delete': deleteHighlight(el.dataset.id); break;
      case 'export-highlights-md': exportHighlightsMarkdown(); break;
      case 'sel-highlight': {
        const colors = $('#sel-colors');
        if (colors) {
          colors.hidden = !colors.hidden;
          if (!colors.hidden && state.pendingSelection) {
            const bar = $('#selection-bar');
            positionFloating(bar, state.pendingSelection.rect, true);
          }
        }
        break;
      }
      case 'sel-color': {
        const color = el.dataset.color || 'yellow';
        doHighlight(color);
        break;
      }
      case 'sel-note': openNoteSheet(); break;
      case 'sel-ai': {
        const sel = state.pendingSelection;
        if (sel) {
          hideSelectionBar();
          openAiSheet(sel);
        }
        break;
      }
      case 'hl-recolor': hlRecolor(el.dataset.color || 'yellow'); break;
      case 'hl-save-note': hlSaveNote(); break;
      case 'hl-delete': hlDelete(); break;
      case 'close-note-sheet': closeNoteSheet(); break;
      case 'note-save': saveNoteFromSheet(); break;
      case 'close-ai-sheet': closeAiSheet(); break;
      case 'ai-save-note': handleAiSaveNote(); break;
      case 'ai-key-save': saveByokFromUI(); break;
      case 'ai-key-clear': clearByok(); break;
      case 'backup-export': exportBackup(); break;
      case 'aiq-ask': askQueueItem(el.dataset.id); break;
      case 'aiq-delete': deleteQueueItem(el.dataset.id); break;
      case 'aiq-save-note': {
        const item = state.aiQueue.find((i) => i.id === el.dataset.id);
        if (item && item.answer) saveAnswerAsNote(item, item.answer);
        break;
      }
      default: break;
    }
  }

  async function deleteBookmark(id) {
    await dbDelete('bookmarks', id);
    state.bookmarks = state.bookmarks.filter((b) => b.id !== id);
    updateBookmarkButton();
    if (!$('#drawer').hidden) renderDrawer();
    toast('نشانک حذف شد');
  }
  async function deleteHighlight(id) {
    await dbDelete('highlights', id);
    state.highlights = state.highlights.filter((h) => h.id !== id);
    if (state.currentBook && state.viewMode === 'reflow') refreshChapterKeepScroll();
    if (!$('#drawer').hidden) renderDrawer();
    toast('هایلایت حذف شد');
  }

  function saveByokFromUI() {
    const prov = $('#ai-provider').value || 'none';
    state.byok = {
      provider: prov,
      endpoint: ($('#ai-endpoint').value || '').trim(),
      model: ($('#ai-model').value || '').trim(),
      key: ($('#ai-key').value || '').trim(),
    };
    saveByok();
    syncByokUI();
    toast(aiConfigured() ? 'تنظیمات هوش مصنوعی ذخیره شد ✓ (فقط در همین مرورگر)' : 'ذخیره شد — برای فعال شدن، سرویس، آدرس، مدل و کلید را کامل کنید', aiConfigured() ? 'success' : '', 3000);
  }
  function clearByok() {
    state.byok.key = '';
    saveByok();
    syncByokUI();
    toast('کلید API از همین مرورگر حذف شد');
  }

  /* ═══════════════ راه‌اندازی ═══════════════ */
  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    const doRegister = () => {
      navigator.serviceWorker.register('./sw.js').catch((err) => console.warn('SW registration failed', err));
    };
    if (document.readyState === 'complete') doRegister();
    else window.addEventListener('load', doRegister, { once: true });
  }

  async function init() {
    configurePdfJs();
    loadByok();
    registerServiceWorker();
    try {
      await loadSettingsFromDB();
      await seedSampleIfNeeded();
      await reloadAllState();
    } catch (err) {
      console.error('init DB error', err);
      toast('خطا در باز کردن پایگاه‌دادهٔ محلی مرورگر', 'error', 5000);
    }
    bindEvents();
    applySettings();
    renderLibrary();
    updateTimerPill();
    await updateStorageDisplay();

    // باز کردن کتاب از نشانی (#book=…)
    const m = location.hash.match(/^#book=(.+)$/);
    if (m) {
      const id = decodeURIComponent(m[1]);
      if (state.books.some((b) => b.id === id)) openBook(id);
    }
    window.__brReady = true;
    window.__bookReader = {
      get state() { return state; },
      computeStorageUsage: computeStorageUsage,
      searchInBook: searchInBook,
      DB_NAME: DB_NAME,
      assessPdfTextQuality: assessPdfTextQuality,
    };
  }

  document.addEventListener('DOMContentLoaded', init);
})();
