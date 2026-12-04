// 予約管理ツール（静的デモ）のロジック。
// 元のアプリ（ASP.NET Core）の ShopPresets / SeedData / SlotPlanner / BookingService / MailTemplates /
// ChannelMailParser / ExternalImportService / SlotSyncService を JavaScript に移したもの。
// データはメモリの中だけ（読み直すと元に戻る）。

// ---------------------------------------------------------------------------
// .NET の new Random(seed) と同じ並びを出す乱数（シードデータを本物と同じ手順で作るため）
// ---------------------------------------------------------------------------
export class NetRandom {
  constructor(seed) {
    const MBIG = 2147483647, MSEED = 161803398;
    const sub = seed === -2147483648 ? 2147483647 : Math.abs(seed);
    let mj = MSEED - sub;
    const a = new Array(56).fill(0);
    a[55] = mj;
    let mk = 1, ii = 0;
    for (let i = 1; i < 55; i++) {
      if ((ii += 21) >= 55) ii -= 55;
      a[ii] = mk;
      mk = mj - mk;
      if (mk < 0) mk += MBIG;
      mj = a[ii];
    }
    for (let k = 1; k < 5; k++) {
      for (let i = 1; i < 56; i++) {
        let n = i + 30;
        if (n >= 55) n -= 55;
        a[i] -= a[1 + n];
        if (a[i] < 0) a[i] += MBIG;
      }
    }
    this.a = a; this.inext = 0; this.inextp = 21; this.MBIG = MBIG;
  }
  internal() {
    let i = this.inext, j = this.inextp;
    if (++i >= 56) i = 1;
    if (++j >= 56) j = 1;
    let r = this.a[i] - this.a[j];
    if (r === this.MBIG) r--;
    if (r < 0) r += this.MBIG;
    this.a[i] = r; this.inext = i; this.inextp = j;
    return r;
  }
  sample() { return this.internal() * (1.0 / this.MBIG); }
  next(a, b) {
    if (b === undefined) return Math.trunc(this.sample() * a);
    return Math.trunc(this.sample() * (b - a)) + a;
  }
}

// ---------------------------------------------------------------------------
// 日付・時刻
// ---------------------------------------------------------------------------
const pad = (n) => String(n).padStart(2, '0');
export const MIN = 60000, DAY = 86400000;
export const dkey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const parseKey = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
export const iso = (d) => `${dkey(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
export const parseIso = (s) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(s || '');
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) : null;
};
export const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
export const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes(), d.getSeconds());
export const addMin = (d, n) => new Date(d.getTime() + n * MIN);
export const dayDiff = (a, b) => Math.round((startOfDay(a) - startOfDay(b)) / DAY);
export const toMinutes = (s) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
export const minToHm = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
export const now = () => new Date();
export const today = () => startOfDay(new Date());

const DAYS = ['日', '月', '火', '水', '木', '金', '土'];
export const Fmt = {
  day: (dow) => DAYS[dow],
  dayName: (dow) => DAYS[dow] + '曜日',
  date: (d) => `${d.getMonth() + 1}月${d.getDate()}日(${DAYS[d.getDay()]})`,
  fullDate: (d) => `${d.getFullYear()}年${Fmt.date(d)}`,
  time: (d) => `${d.getHours()}:${pad(d.getMinutes())}`,
  hm: (m) => `${Math.floor(m / 60)}:${pad(m % 60)}`,
  range: (a, b) => `${Fmt.time(a)}〜${Fmt.time(b)}`,
  n0: (n) => Number(n).toLocaleString('en-US'),
  yen: (n) => (n === 0 ? '無料' : Number(n).toLocaleString('en-US') + '円'),
  dayClass: (dow) => (dow === 0 ? 'sun' : dow === 6 ? 'sat' : ''),
};

// ---------------------------------------------------------------------------
// 業種プリセット（Data/ShopPresets.cs と同じ内容。お店・住所・電話番号はすべて架空）
// ---------------------------------------------------------------------------
const SUN = 0, MON = 1, TUE = 2, WED = 3, THU = 4, FRI = 5, SAT = 6;
function week(closed, weekday, saturday, sunday) {
  return [0, 1, 2, 3, 4, 5, 6].map((d) => {
    if (closed.includes(d)) return { closed: true, open: 600, close: 1080 };
    const [o, c] = d === SAT ? saturday : d === SUN ? sunday : weekday;
    return { closed: false, open: o * 60, close: c * 60 };
  });
}
const M = (key, name, description, duration, price, o = {}) => ({
  key, name, description, duration, price, capacity: o.capacity ?? 1, allowNomination: o.allowNomination ?? true,
  fixedStartTimes: o.fixed ?? null, image: o.image ?? null,
});

export const PRESETS = {
  yoga: {
    key: 'yoga', label: 'ヨガ教室',
    shop: {
      shopName: 'こもれびヨガ教室（サンプル）',
      tagline: '少人数でゆったり。はじめての方も、お仕事帰りの方も。',
      description: '駅から歩いて5分、木の床とやわらかい光の小さなスタジオです。定員8名までの少人数クラスと、マンツーマンのパーソナルレッスンがあります。マット・ウェアの貸し出しもあるので、お仕事帰りに手ぶらでどうぞ。',
      access: '〇〇線「〇〇駅」東口から徒歩5分（架空）',
      phone: '03-0000-0000',
      address: '東京都〇〇区〇〇 1-2-3 こもれびビル2階（架空の住所）',
      notifyEmail: 'studio@example.com', staffLabel: '講師', theme: 'yoga',
      slotInterval: 30, leadMinutes: 60, maxDaysAhead: 30, changeDeadlineHours: 24,
    },
    hours: week([MON], [10, 21], [9, 17], [9, 15]),
    staff: [
      ['森川 あおい', '主任講師', 'ヨガ歴15年。体がかたい方・はじめての方のクラスが得意です。呼吸を大切にした、ゆっくりのレッスンをしています。', '#5b8a72', [MON], ['trial', 'morning', 'night', 'personal', 'stretch']],
      ['早瀬 ゆう', '講師', '元ダンサー。肩こり・姿勢の改善を目指すパーソナルレッスンが人気です。', '#c58b5b', [MON, WED], ['trial', 'night', 'personal', 'stretch']],
      ['春日 みなみ', '講師', 'マタニティ・産後ヨガの資格あり。週末の朝のクラスを担当しています。', '#8a7bb0', [MON, THU], ['trial', 'morning', 'stretch']],
    ],
    menus: [
      M('trial', 'はじめての体験ヨガ', '初めての方向けの少人数クラス。呼吸と基本のポーズを、ひとつずつ練習します。マット・ウェアの貸し出し無料。', 60, 1000, { capacity: 6, allowNomination: false, fixed: '10:30,13:00,19:00', image: 'menu-trial.jpg' }),
      M('morning', '朝のリフレッシュヨガ', '1日の始まりに、体をゆっくり目覚めさせるクラスです。', 60, 2200, { capacity: 8, allowNomination: false, fixed: '9:00,10:30', image: 'menu-morning.jpg' }),
      M('night', '夜のやさしいヨガ', 'お仕事帰りに。ゆるめのポーズと瞑想で、よく眠れる体に。', 60, 2200, { capacity: 8, allowNomination: false, fixed: '19:30', image: 'menu-night.jpg' }),
      M('personal', 'パーソナルヨガ', '体の状態や目的に合わせて、講師とマンツーマンで行います。講師を選べます。', 60, 6000, { image: 'menu-personal.jpg' }),
      M('stretch', 'ショートストレッチ（30分）', '肩・首・腰まわりをほぐす、短めのマンツーマンのコースです。', 30, 2500),
    ],
    sampleNotes: [null, null, null, 'はじめてです。ヨガマットは借りられますか？', '腰痛があるので、やさしめでお願いします。',
      null, '仕事帰りなので数分遅れるかもしれません。', null, '体がかたいのですが大丈夫でしょうか。'],
    perDay: [4, 9], useChannels: false,
  },
  salon: {
    key: 'salon', label: '美容室',
    shop: {
      shopName: 'ヘアサロン ことの葉（サンプル）',
      tagline: 'なりたい髪に、ていねいに。スタイリストを選んで予約できます。',
      description: 'セット面4席の、落ち着いたプライベートサロンです。カウンセリングに時間をかけ、お手入れが楽なスタイルをご提案します。ご指名は無料。担当を決めずに予約すると、空いているスタイリストがご案内します。',
      access: '〇〇線「〇〇駅」西口から徒歩3分（架空）',
      phone: '03-0000-0000',
      address: '東京都〇〇区〇〇 4-5-6 1階（架空の住所）',
      notifyEmail: 'salon@example.com', staffLabel: 'スタイリスト', theme: 'salon',
      slotInterval: 30, leadMinutes: 60, maxDaysAhead: 45, changeDeadlineHours: 24,
    },
    hours: week([TUE], [10, 20], [9, 19], [9, 18]),
    staff: [
      ['佐伯 れん', '店長 / トップスタイリスト', 'ショートヘアと、扱いやすいボブが得意。似合わせのご提案はお任せください。', '#b5838d', [TUE], ['cut', 'color', 'perm', 'treatment', 'spa', 'bangs']],
      ['水野 さき', 'スタイリスト', '透明感のあるカラーが得意です。白髪ぼかしのご相談も多くいただいています。', '#6d6875', [TUE, WED], ['cut', 'color', 'treatment', 'spa', 'bangs']],
      ['高田 けい', 'スタイリスト', 'メンズカットとパーマ担当。朝のセットが楽になるスタイルを作ります。', '#457b9d', [TUE, THU], ['cut', 'perm', 'spa', 'bangs']],
      ['小野 ひなた', 'ジュニアスタイリスト', 'ヘッドスパと前髪カットを担当しています。リラックスしたい日にどうぞ。', '#e09f3e', [TUE, FRI], ['spa', 'bangs']],
    ],
    menus: [
      M('cut', 'カット（シャンプー・ブロー込み）', 'カウンセリングから仕上げまで。', 60, 4800, { image: 'menu-cut.jpg' }),
      M('color', 'カット＋カラー', '透明感カラー・白髪ぼかしも。根元だけのリタッチもご相談ください。', 120, 10800, { image: 'menu-color.jpg' }),
      M('perm', 'カット＋パーマ', 'ふんわり・ニュアンスパーマ。朝のセットが楽になります。', 150, 12800),
      M('treatment', '髪質改善トリートメント', 'うねり・パサつきが気になる方に。カットなしでもご予約できます。', 90, 8800, { image: 'menu-treatment.jpg' }),
      M('spa', 'ヘッドスパ（45分＋お仕上げ）', '頭皮をほぐして、すっきり。眠ってしまう方も多いコースです。', 60, 4400),
      M('bangs', '前髪カット', '前髪だけ整えたいときに。', 30, 1100),
    ],
    sampleNotes: [null, null, '前回と同じ長さでお願いします。', '白髪が気になってきました。', null,
      '肩くらいまで切りたいです。', null, '子どもを連れて行っても大丈夫ですか？', null],
    perDay: [5, 10], useChannels: true,
  },
  seitai: {
    key: 'seitai', label: '整体院',
    shop: {
      shopName: 'ひだまり整体院（サンプル）',
      tagline: '肩こり・腰痛・姿勢のお悩みに。完全予約制で、待ち時間なし。',
      description: 'ボキボキしない、やさしい整体です。初回はお体の状態をていねいにお聞きし、検査をしてから施術します。女性の施術者も在籍。平日は夜8時まで、土曜も営業しています。',
      access: '〇〇線「〇〇駅」南口から徒歩7分・駐車場2台あり（架空）',
      phone: '03-0000-0000',
      address: '東京都〇〇区〇〇 7-8-9（架空の住所）',
      notifyEmail: 'clinic@example.com', staffLabel: '施術者', theme: 'seitai',
      slotInterval: 30, leadMinutes: 120, maxDaysAhead: 30, changeDeadlineHours: 24,
    },
    hours: week([SUN], [10, 20], [9, 17], [9, 17]),
    staff: [
      ['長尾 たける', '院長', '施術歴18年。スポーツのけが・ぎっくり腰など、つらい痛みのご相談をお受けしています。', '#2a9d8f', [SUN, THU], ['first', 'standard', 'neck', 'back', 'short']],
      ['片山 なつみ', '施術者', '産後の骨盤ケアを担当。女性の施術者をご希望の方はご指名ください。', '#e76f51', [SUN, WED], ['first', 'standard', 'neck', 'back', 'short', 'postnatal']],
    ],
    menus: [
      M('first', '【初回】カウンセリング＋整体', 'はじめての方はこちら。お悩みのお聞き取り・姿勢の検査・施術・セルフケアのご案内まで。', 90, 4980, { image: 'menu-first.jpg' }),
      M('standard', '整体（全身）', '2回目以降の方の基本のコースです。', 60, 5500, { image: 'menu-standard.jpg' }),
      M('neck', '肩こり・首のコース', 'デスクワーク・スマホで固まった首肩をていねいにゆるめます。', 60, 5500),
      M('back', '腰痛・骨盤のコース', '腰の重さ・骨盤のゆがみが気になる方に。', 60, 5500, { image: 'menu-back.jpg' }),
      M('short', 'ショート整体（30分）', '気になるところだけ、短時間で。', 30, 3300),
      M('postnatal', '産後の骨盤ケア', '産後2か月から。お子さま連れも歓迎です（女性の施術者が担当）。', 60, 6000),
    ],
    sampleNotes: [null, '右の腰が痛いです。', null, 'デスクワークで首がつらいです。', null,
      '前回より楽になりました。', null, 'ぎっくり腰になりかけています。', '初めてです。駐車場は使えますか？'],
    perDay: [4, 8], useChannels: true,
  },
};

export const IMAGE_CREDITS = {
  yoga: [
    ['hero.jpg', 'The Views From Your Private Yoga Studio (194407539).jpeg', 'Bali Real Estate', 'CC0', 'https://commons.wikimedia.org/wiki/File:The_Views_From_Your_Private_Yoga_Studio_(194407539).jpeg'],
    ['menu-trial.jpg', 'Closeup of the woman on a yoga mat stretching her hips. (50398220748).jpg', 'Nenad Stojkovic', 'CC BY 2.0', 'https://commons.wikimedia.org/wiki/File:Closeup_of_the_woman_on_a_yoga_mat_stretching_her_hips._(50398220748).jpg'],
    ['menu-morning.jpg', 'Woman stretching on yoga mat near dumbbell and water bottle.jpg', 'Shixart1985', 'CC BY 2.0', 'https://commons.wikimedia.org/wiki/File:Woman_stretching_on_yoga_mat_near_dumbbell_and_water_bottle.jpg'],
    ['menu-night.jpg', 'Top view of a woman stretching on a yoga mat.jpg', 'Shixart1985', 'CC BY 2.0', 'https://commons.wikimedia.org/wiki/File:Top_view_of_a_woman_stretching_on_a_yoga_mat.jpg'],
    ['menu-personal.jpg', 'Woman sitting on a yoga mat and stretching. Pink plastic water bottle next to her.jpg', 'Shixart1985', 'CC BY 2.0', 'https://commons.wikimedia.org/wiki/File:Woman_sitting_on_a_yoga_mat_and_stretching._Pink_plastic_water_bottle_next_to_her.jpg'],
  ],
  salon: [
    ['hero.jpg', 'Hair salon - Arlington, MA.jpg', 'Daderot', 'CC0', 'https://commons.wikimedia.org/wiki/File:Hair_salon_-_Arlington,_MA.jpg'],
    ['menu-cut.jpg', 'Salon de Coiffure Le Temps d’une Coupe Estrablin 06.jpg', 'Jlgay38', 'CC BY 4.0', 'https://commons.wikimedia.org/wiki/File:Salon_de_Coiffure_Le_Temps_d%E2%80%99une_Coupe_Estrablin_06.jpg'],
    ['menu-color.jpg', 'Salon de Coiffure Le Temps d’une Coupe Estrablin 07.jpg', 'Jlgay38', 'CC BY 4.0', 'https://commons.wikimedia.org/wiki/File:Salon_de_Coiffure_Le_Temps_d%E2%80%99une_Coupe_Estrablin_07.jpg'],
    ['menu-treatment.jpg', 'Inside the Hair Salon (5577833869).jpg', 'johnrosman', 'CC BY 2.0', 'https://commons.wikimedia.org/wiki/File:Inside_the_Hair_Salon_(5577833869).jpg'],
  ],
  seitai: [
    ['hero.jpg', 'Lounge at the Spa at Silver Legacy - 2021-11-14 - Sarah Stierch 01.jpg', 'Missvain', 'CC BY 4.0', 'https://commons.wikimedia.org/wiki/File:Lounge_at_the_Spa_at_Silver_Legacy_-_2021-11-14_-_Sarah_Stierch_01.jpg'],
    ['menu-standard.jpg', 'The opposition changing room at Anfield.jpg', 'Ben Sutherland from Forest Hill, London, European Union', 'CC BY 2.0', 'https://commons.wikimedia.org/wiki/File:The_opposition_changing_room_at_Anfield.jpg'],
    ['menu-back.jpg', '2008, massage accessories from Japan.jpg', 'Syced', 'CC0', 'https://commons.wikimedia.org/wiki/File:2008,_massage_accessories_from_Japan.jpg'],
    ['menu-first.jpg', 'Barcelona 303.JPG', 'JoJan', 'CC BY 3.0', 'https://commons.wikimedia.org/wiki/File:Barcelona_303.JPG'],
  ],
};

const SAMPLE_NAMES = ['佐藤 美咲', '鈴木 健太', '高橋 由美', '田中 翔', '伊藤 さくら', '渡辺 大輔', '山本 真由',
  '中村 拓也', '小林 彩', '加藤 恵', '吉田 悠斗', '山田 花子', '松本 亜美', '井上 陽菜',
  '木村 結衣', '林 直樹', '清水 さやか', '山口 蓮'];

// ---------------------------------------------------------------------------
// 状態（ストア）
// ---------------------------------------------------------------------------
export let S = null;

export const parseFixed = (s) => {
  if (!s || !s.trim()) return [];
  const list = s.split(',').map((x) => x.trim()).filter((x) => /^\d{1,2}:\d{2}$/.test(x)).map(toMinutes).filter((m) => m < 24 * 60);
  return [...new Set(list)].sort((a, b) => a - b);
};
export const isGroup = (m) => m.capacity > 1;
export const isExternal = (r) => r.source === 'HotPepper' || r.source === 'Rakuten';
export const initial = (name) => (name ? [...name][0] : '?');
export const staffById = (id) => (id == null ? null : S.staff.find((s) => s.id === id) || null);
export const menuById = (id) => S.menus.find((m) => m.id === id) || null;
export const imagePath = (m) => (m.image ? `images/${S.shop.theme}/${m.image}` : null);
export const activeMenus = () => S.menus.filter((m) => m.isActive).sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
export const sortedStaff = () => [...S.staff].sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);

export function createState(presetKey) {
  const p = PRESETS[presetKey] || PRESETS.yoga;
  const st = {
    presetKey: p.key, label: p.label, useChannels: p.useChannels,
    shop: { ...p.shop },
    hours: p.hours.map((h) => ({ ...h })),
    menus: [], staff: [], holidays: [], reservations: [], mails: [], importLogs: [], syncTasks: [],
    channels: [], seq: { reservation: 0, mail: 0, log: 0, task: 0, holiday: 0, menu: 0, staff: 0 },
  };
  S = st;
  st.menus = p.menus.map((m, i) => ({
    id: i + 1, key: m.key, name: m.name, description: m.description, duration: m.duration, price: m.price,
    capacity: m.capacity, allowNomination: m.allowNomination, fixedStartTimes: m.fixedStartTimes,
    image: m.image, sortOrder: i + 1, isActive: true,
  }));
  st.seq.menu = st.menus.length;
  const byKey = Object.fromEntries(st.menus.map((m) => [m.key, m]));
  st.staff = p.staff.map(([name, role, bio, color, off, keys], i) => ({
    id: i + 1, name, role, bio, color, offDays: [...off], menuIds: keys.map((k) => byKey[k].id), sortOrder: i + 1, isActive: true,
  }));
  st.seq.staff = st.staff.length;

  const t = today();
  const nye = new Date(t.getMonth() === 0 && t.getDate() <= 3 ? t.getFullYear() - 1 : t.getFullYear(), 11, 29);
  for (let i = 0; i < 6; i++) st.holidays.push({ id: ++st.seq.holiday, date: dkey(addDays(nye, i)), note: '年末年始のお休み' });

  st.channels = [
    { source: 'HotPepper', enabled: p.useChannels, importMode: 'Paste', closeMode: 'Manual', commission: p.useChannels ? 2.0 : 0, senderFilter: 'hotpepper', lastImportedAt: null, lastError: null, lastErrorAt: null },
    { source: 'Rakuten', enabled: p.useChannels, importMode: 'Paste', closeMode: 'Simulated', commission: p.useChannels ? 3.0 : 0, senderFilter: 'rakuten', lastImportedAt: null, lastError: null, lastErrorAt: null },
  ];
  seedReservations(st, p);
  return st;
}

// SeedData.SeedReservationsAsync と同じ手順（同じ乱数の並び）でサンプルの予約を作る
function seedReservations(st, p) {
  const random = new NetRandom(20261203);
  const t = today();
  const n = now();
  const rules = { interval: st.shop.slotInterval, lead: 0, maxDays: 3650 };
  const booked = [];
  const list = [];
  let count = 0;
  const holidaySet = new Set(st.holidays.map((h) => h.date));
  const menus = st.menus;

  for (let d = addDays(t, -7); d <= addDays(t, 14); d = addDays(d, 1)) {
    const h = st.hours[d.getDay()];
    if (h.closed || holidaySet.has(dkey(d))) continue;
    const schedule = { open: true, openMin: h.open, closeMin: h.close };
    const working = new Set(st.staff.filter((s) => !s.offDays.includes(d.getDay())).map((s) => s.id));
    const daysAhead = dayDiff(d, t);
    const perDay = random.next(p.perDay[0], p.perDay[1] + 1) - Math.max(0, Math.trunc(daysAhead / 3));
    const onDay = () => list.filter((r) => dkey(r.startAt) === dkey(d)).length;

    for (let i = 0; i < perDay * 3 && onDay() < perDay; i++) {
      const menu = menus[random.next(menus.length)];
      const options = SlotPlanner.getOptions(d, schedule, menuSpec(menu), working, booked, rules, startOfDay(d)).filter((o) => o.available);
      if (options.length === 0) continue;
      const option = options[random.next(options.length)];
      const requested = menu.allowNomination && option.freeStaff.length > 1 && random.next(2) === 0;
      const load = {};
      booked.filter((b) => b.staffId != null && dkey(new Date(b.start)) === dkey(d)).forEach((b) => { load[b.staffId] = (load[b.staffId] || 0) + 1; });
      const staffId = requested ? option.freeStaff[random.next(option.freeStaff.length)] : SlotPlanner.pickStaff(option, load);
      const seats = isGroup(menu) && option.seatsLeft >= 2 && random.next(5) === 0 ? 2 : 1;

      count++;
      const cancelled = count % 11 === 0;
      const email = random.next(3) !== 0 ? `guest${count}@example.com` : null;
      let source;
      if (p.useChannels) {
        const x = random.next(20);
        source = x < 9 ? 'Web' : x < 14 ? 'HotPepper' : x < 16 ? 'Rakuten' : x < 19 ? 'Phone' : 'WalkIn';
      } else {
        const x = random.next(10);
        source = x < 7 ? 'Web' : x < 9 ? 'Phone' : 'WalkIn';
      }
      const externalId = source === 'HotPepper' ? `BE${random.next(10000000, 99999999)}` : source === 'Rakuten' ? `RB-${random.next(100000, 999999)}` : null;
      const base = option.start < n ? option.start : n;
      let created = addDays(base, -random.next(1, 8));
      created = addMin(created, -60 * random.next(0, 8));
      created = addMin(created, -random.next(0, 60));
      const customerName = SAMPLE_NAMES[random.next(SAMPLE_NAMES.length)];
      const phone = externalId == null || random.next(2) === 0 ? `090-0000-${random.next(1000, 9999)}` : '';
      const note = p.sampleNotes[random.next(p.sampleNotes.length)];
      const cancelAt = addDays(option.start, -1);
      const r = {
        id: ++st.seq.reservation, code: `S${String(count).padStart(3, '0')}-DEMO`, menuId: menu.id, staffId, staffRequested: requested,
        partySize: seats, source, externalId, startAt: option.start, endAt: option.end, customerName,
        email: source === 'Web' ? email : null, phone, note, status: cancelled ? 'Cancelled' : 'Confirmed',
        createdAt: created, updatedAt: null, cancelledAt: cancelled ? (cancelAt < n ? cancelAt : n) : null,
        reminderSentAt: null, lookupFailures: 0, lookupLockedUntil: null,
      };
      if (!cancelled && r.email && startOfDay(r.startAt) <= t) {
        r.reminderSentAt = addMin(addDays(startOfDay(option.start), -1), 18 * 60);
      }
      list.push(r);
      if (!cancelled) booked.push(bookedItem(r));
    }
  }
  st.reservations = list;

  for (const r of list.filter((r) => r.email && r.createdAt > addDays(n, -4)).sort((a, b) => a.createdAt - b.createdAt)) {
    const mail = MailTemplates.forCustomer('Confirmation', r, st.shop, manageUrl(r));
    st.mails.push({ id: ++st.seq.mail, reservationId: r.id, kind: 'Confirmation', to: r.email, subject: mail.subject, body: mail.body, createdAt: r.createdAt });
  }
  for (const r of list.filter((r) => r.reminderSentAt && r.reminderSentAt > addDays(n, -3))) {
    const mail = MailTemplates.forCustomer('Reminder', r, st.shop, manageUrl(r));
    st.mails.push({ id: ++st.seq.mail, reservationId: r.id, kind: 'Reminder', to: r.email, subject: mail.subject, body: mail.body, createdAt: r.reminderSentAt });
  }

  if (p.useChannels) seedChannelHistory(st, list);
}

function seedChannelHistory(st, list) {
  const n = now();
  const shop = st.shop;
  for (const r of list.filter((r) => isExternal(r) && r.createdAt > addDays(n, -5)).sort((a, b) => a.createdAt - b.createdAt)) {
    const m = menuById(r.menuId), s = staffById(r.staffId);
    const sample = ChannelMailSamples.build(r.source, 'New', r.externalId, r.startAt, m.name, m.price * r.partySize, r.customerName, r.staffRequested ? s?.name : null, shop.shopName);
    st.importLogs.push({
      id: ++st.seq.log, source: r.source, receivedAt: r.createdAt, subject: sample.subject, rawText: sample.text, externalId: r.externalId,
      result: 'Imported', reservationId: r.id, resolved: true,
      message: `${Fmt.date(r.startAt)} ${Fmt.time(r.startAt)}〜 ${r.customerName} 様（${m.name}${s ? '・' + s.name : ''}）を取り込みました。`,
    });
  }
  for (const r of list.filter((r) => isExternal(r) && r.status === 'Cancelled' && r.cancelledAt > addDays(n, -5))) {
    const m = menuById(r.menuId);
    const sample = ChannelMailSamples.build(r.source, 'Cancel', r.externalId, r.startAt, m.name, m.price, r.customerName, null, shop.shopName);
    st.importLogs.push({
      id: ++st.seq.log, source: r.source, receivedAt: r.cancelledAt, subject: sample.subject, rawText: sample.text, externalId: r.externalId,
      result: 'Cancelled', reservationId: r.id, resolved: true,
      message: `${Fmt.date(r.startAt)} ${Fmt.time(r.startAt)}〜 ${r.customerName} 様の予約をキャンセルにしました。`,
    });
  }
  const clash = list.filter((r) => !isExternal(r) && r.status === 'Confirmed' && r.staffId != null && r.startAt > addDays(n, 1)).sort((a, b) => a.startAt - b.startAt)[0];
  if (clash) {
    const m = menuById(clash.menuId);
    const sample = ChannelMailSamples.build('HotPepper', 'New', 'BE90000123', clash.startAt, m.name, m.price, '大野 七海', staffById(clash.staffId).name, shop.shopName);
    st.importLogs.push({
      id: ++st.seq.log, source: 'HotPepper', receivedAt: addMin(n, -120), subject: sample.subject, rawText: sample.text, externalId: 'BE90000123',
      result: 'Conflict', reservationId: null, resolved: false,
      message: `要確認: 指名されたスタッフが、その時間は空いていません（お休み・ほかの予約）。外部サイトでは予約が確定しているので、お客さまへの連絡か、担当・時間の調整をしてください。（${m.name}）`,
    });
  }
  for (const r of list.filter((r) => r.status === 'Confirmed' && r.startAt > n && r.createdAt > addDays(n, -3)).sort((a, b) => a.createdAt - b.createdAt)) {
    for (const ch of ['HotPepper', 'Rakuten'].filter((c) => c !== r.source)) {
      const manual = ch === 'HotPepper';
      const done = manual && r.createdAt < addDays(n, -2);
      st.syncTasks.push({
        id: ++st.seq.task, channel: ch, action: 'Close', reservationId: r.id, startAt: r.startAt, endAt: r.endAt,
        staffName: staffById(r.staffId)?.name ?? null, menuName: menuById(r.menuId)?.name ?? null, createdAt: r.createdAt,
        status: manual ? (done ? 'Done' : 'Pending') : 'Simulated', doneAt: manual ? (done ? addMin(r.createdAt, 180) : null) : r.createdAt,
      });
    }
  }
  const maxCreated = (src) => {
    const xs = list.filter((r) => r.source === src && r.createdAt < n).map((r) => r.createdAt);
    return xs.length ? new Date(Math.max(...xs)) : null;
  };
  st.channels[0].lastImportedAt = maxCreated('HotPepper');
  st.channels[1].lastImportedAt = maxCreated('Rakuten');
}

// ---------------------------------------------------------------------------
// 空き枠の計算（SlotCalculator + SlotPlanner）
// ---------------------------------------------------------------------------
const bookedItem = (r) => ({ start: r.startAt.getTime(), end: r.endAt.getTime(), staffId: r.staffId, menuId: r.menuId, seats: r.partySize });

export function menuSpec(menu) {
  const staffIds = S.staff.filter((s) => s.isActive && s.menuIds.includes(menu.id))
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id).map((s) => s.id);
  return { menuId: menu.id, duration: menu.duration, capacity: Math.max(1, menu.capacity), staffIds, fixedStarts: parseFixed(menu.fixedStartTimes) };
}

export const SlotPlanner = {
  withinWindow(date, rules, n) {
    const t = startOfDay(n);
    return date >= t && date <= addDays(t, rules.maxDays);
  },
  getOptions(date, schedule, spec, working, booked, rules, n, requested = null) {
    date = startOfDay(date);
    const resources = !spec.staffIds.length ? [null]
      : spec.staffIds.filter((id) => working.has(id)).filter((id) => requested == null || id === requested);
    const out = [];
    if (!schedule.open || !this.withinWindow(date, rules, n)) return out;
    const earliest = addMin(n, rules.lead).getTime();
    const starts = [];
    if (spec.fixedStarts.length) {
      for (const t of spec.fixedStarts) {
        if (t < schedule.openMin) continue;
        if (t + spec.duration > schedule.closeMin) continue;
        starts.push(t);
      }
    } else {
      for (let m = schedule.openMin; m + spec.duration <= schedule.closeMin; m += rules.interval) starts.push(m);
    }
    for (const m of starts) {
      const start = addMin(date, m);
      if (start.getTime() < earliest) continue;
      out.push(this.evaluate(start, addMin(start, spec.duration), spec, resources, booked, requested));
    }
    return out;
  },
  evaluate(start, end, spec, resources, booked, requested) {
    const s = start.getTime(), e = end.getTime();
    if (spec.capacity > 1) {
      const same = booked.filter((b) => b.menuId === spec.menuId && b.start === s);
      if (same.length) {
        const classStaff = same[0].staffId;
        const seatsLeft = Math.max(0, spec.capacity - same.reduce((a, b) => a + b.seats, 0));
        const staffOk = requested == null || requested === classStaff;
        return { start, end, available: seatsLeft > 0 && staffOk, seatsLeft: staffOk ? seatsLeft : 0, freeStaff: staffOk ? [classStaff] : [] };
      }
    }
    const free = resources.filter((r) => !booked.some((b) => b.staffId === r && b.start < e && s < b.end));
    return { start, end, available: free.length > 0, seatsLeft: spec.capacity > 1 ? (free.length ? spec.capacity : 0) : null, freeStaff: free };
  },
  pickStaff(option, load) {
    return option.freeStaff.map((id, order) => ({ id, order }))
      .sort((a, b) => ((a.id == null ? 0 : load[a.id] || 0) - (b.id == null ? 0 : load[b.id] || 0)) || a.order - b.order)
      .map((x) => x.id)[0] ?? null;
  },
};

export const customerRules = () => ({ interval: S.shop.slotInterval, lead: S.shop.leadMinutes, maxDays: S.shop.maxDaysAhead });
export const staffRules = () => ({ interval: S.shop.slotInterval, lead: 0, maxDays: 365 });

export function scheduleFor(date) {
  const k = dkey(date);
  if (S.holidays.some((h) => h.date === k)) return { open: false, openMin: 0, closeMin: 0 };
  const h = S.hours[date.getDay()];
  return h.closed ? { open: false, openMin: 0, closeMin: 0 } : { open: true, openMin: h.open, closeMin: h.close };
}
export const workingIds = (date) => new Set(S.staff.filter((s) => s.isActive && !s.offDays.includes(date.getDay())).map((s) => s.id));
export function bookedItems(from, to, excludeId = null) {
  return S.reservations.filter((r) => r.status === 'Confirmed' && r.startAt < to && r.endAt > from && r.id !== excludeId).map(bookedItem);
}
export const staffForMenu = (menuId) => S.staff.filter((s) => s.isActive && s.menuIds.includes(menuId)).sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);

export function getSlots(menu, date, staffId = null, forStaff = false, excludeId = null) {
  const d = startOfDay(date);
  return SlotPlanner.getOptions(d, scheduleFor(d), menuSpec(menu), workingIds(d), bookedItems(d, addDays(d, 1), excludeId),
    forStaff ? staffRules() : customerRules(), now(), staffId);
}

export function getDays(menu, days, staffId = null, excludeId = null) {
  const rules = customerRules();
  const n = now();
  const from = today();
  const cnt = Math.min(days, S.shop.maxDaysAhead + 1);
  const spec = menuSpec(menu);
  const booked = bookedItems(from, addDays(from, cnt), excludeId);
  const result = [];
  for (let i = 0; i < cnt; i++) {
    const d = addDays(from, i);
    const sch = scheduleFor(d);
    const slots = SlotPlanner.getOptions(d, sch, spec, workingIds(d), booked, rules, n, staffId);
    const avail = slots.filter((s) => s.available).length;
    const mark = !sch.open || slots.length === 0 ? '休' : avail === 0 ? '×' : avail <= 2 ? '△' : '○';
    result.push({ date: d, isOpen: sch.open, available: avail, total: slots.length, mark });
  }
  return result;
}

// ---------------------------------------------------------------------------
// 予約の登録・変更・キャンセル（BookingService）
// ---------------------------------------------------------------------------
export const MSG = {
  slotTaken: '申し訳ありません。選んだ時間は、ほかの方の予約で埋まりました。別の時間を選んでください。',
  slotUnavailable: '選んだ時間は予約を受け付けていません。別の時間を選んでください。',
  staffUnavailable: '選んだ担当は、この時間に対応できません。別の時間か、別の担当を選んでください。',
  notEnoughSeats: '申し訳ありません。残りの席が足りません。人数を減らすか、別の時間を選んでください。',
};
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export const normalize = (v) => (v == null || !String(v).trim() ? '' : String(v).normalize('NFKC').trim());
export const normalizePhone = (v) => normalize(v).replace(/[−ー‐―]/g, '-').replace(/ /g, '');
export const isValidPhone = (p) => /^0[0-9-]+$/.test(p) && [10, 11].includes((p.match(/\d/g) || []).length);
export const isValidEmail = (e) => /^[^@\s]+@[^@\s]+$/.test(e);
export const changeDeadline = (r) => addMin(r.startAt, -60 * S.shop.changeDeadlineHours);
export const customerCanChange = (r) => r.status !== 'Cancelled' && now() < changeDeadline(r);

function checkSlot(menu, start, staffId, seats, byStaff, excludeId) {
  const d = startOfDay(start);
  const sch = scheduleFor(d);
  const spec = menuSpec(menu);
  const working = workingIds(d);
  const booked = bookedItems(d, addDays(d, 1), excludeId);
  const rules = byStaff ? staffRules() : customerRules();
  if (staffId != null && spec.staffIds.length && !spec.staffIds.includes(staffId)) return { error: MSG.staffUnavailable };
  const find = (req) => SlotPlanner.getOptions(d, sch, spec, working, booked, rules, now(), req).find((o) => o.start.getTime() === start.getTime());
  const option = find(staffId);
  if (!option) return { error: MSG.slotUnavailable };
  if (!option.available) {
    if (staffId != null) {
      const any = find(null);
      if (any && any.available) return { error: MSG.staffUnavailable };
    }
    if (spec.staffIds.length && staffId != null && !working.has(staffId)) return { error: MSG.staffUnavailable };
    return { error: MSG.slotTaken };
  }
  if (option.seatsLeft != null && seats > option.seatsLeft) return { error: MSG.notEnoughSeats };
  const load = {};
  booked.filter((b) => b.staffId != null).forEach((b) => { load[b.staffId] = (load[b.staffId] || 0) + 1; });
  return { staffId: staffId ?? SlotPlanner.pickStaff(option, load) };
}

function newCode() {
  for (;;) {
    let c = '';
    for (let i = 0; i < 9; i++) c += i === 4 ? '-' : CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    if (!S.reservations.some((r) => r.code === c)) return c;
  }
}

export function createReservation(req) {
  const name = normalize(req.customerName);
  const phone = normalizePhone(req.phone);
  const email = req.email && String(req.email).trim() ? normalize(req.email) : null;
  const note = req.note && String(req.note).trim() ? String(req.note).trim() : null;
  const party = req.partySize ?? 1;
  if (name.length === 0 || name.length > 50) return { ok: false, error: 'お名前を50文字以内で入力してください。' };
  const phoneOptional = req.externalId != null && phone.length === 0;
  if (!phoneOptional && !isValidPhone(phone)) return { ok: false, error: '電話番号は、数字とハイフンで10〜11桁を入力してください。' };
  if (email && email.length > 100) return { ok: false, error: 'メールアドレスは100文字以内で入力してください。' };
  if (note && note.length > 500) return { ok: false, error: 'ご要望は500文字以内で入力してください。' };
  if (party < 1) return { ok: false, error: '人数は1人以上で入力してください。' };
  const menu = S.menus.find((m) => m.id === req.menuId && m.isActive);
  if (!menu) return { ok: false, error: '選んだメニューは現在受け付けていません。' };
  if (party > 1 && party > menu.capacity) return { ok: false, error: MSG.notEnoughSeats };
  if (req.staffId != null && !menu.allowNomination && !req.byStaff) return { ok: false, error: 'このメニューは担当を選べません。' };
  const check = checkSlot(menu, req.startAt, req.staffId ?? null, party, !!req.byStaff, null);
  if (check.error) return { ok: false, error: check.error };
  const r = {
    id: ++S.seq.reservation, code: newCode(), menuId: menu.id, staffId: check.staffId, staffRequested: req.staffId != null,
    partySize: party, source: req.source || 'Web', externalId: req.externalId ?? null,
    startAt: req.startAt, endAt: addMin(req.startAt, menu.duration), customerName: name, phone, email, note,
    status: 'Confirmed', createdAt: now(), updatedAt: null, cancelledAt: null, reminderSentAt: null, lookupFailures: 0, lookupLockedUntil: null,
  };
  S.reservations.push(r);
  addSyncTasks(r, 'Close', r.startAt, r.endAt);
  sendCustomer('Confirmation', r);
  sendShop(r, r.source === 'Web' ? '新しい予約が入りました'
    : isExternal(r) ? `${sourceName(r.source)}の予約を取り込みました` : `${sourceName(r.source)}予約を登録しました`);
  return { ok: true, reservation: r };
}

export function reschedule(id, newStart, staffId, byStaff) {
  const r = S.reservations.find((x) => x.id === id);
  if (!r) return { ok: false, error: '予約が見つかりません。' };
  if (r.status === 'Cancelled') return { ok: false, error: 'キャンセルされた予約は変更できません。' };
  const menu = menuById(r.menuId);
  const check = checkSlot(menu, newStart, staffId ?? null, r.partySize, byStaff, r.id);
  if (check.error) return { ok: false, error: check.error };
  const oldStart = r.startAt, oldEnd = r.endAt;
  r.startAt = newStart;
  r.endAt = addMin(newStart, menu.duration);
  r.staffId = check.staffId;
  r.staffRequested = staffId != null;
  r.reminderSentAt = null;
  r.updatedAt = now();
  addSyncTasks(r, 'Open', oldStart, oldEnd);
  addSyncTasks(r, 'Close', r.startAt, r.endAt);
  sendCustomer('Changed', r, oldStart);
  sendShop(r, '予約の日時が変わりました');
  return { ok: true, reservation: r };
}

export function cancelReservation(id) {
  const r = S.reservations.find((x) => x.id === id);
  if (!r || r.status === 'Cancelled') return false;
  r.status = 'Cancelled';
  r.cancelledAt = now();
  r.updatedAt = now();
  addSyncTasks(r, 'Open', r.startAt, r.endAt);
  sendCustomer('Cancelled', r);
  sendShop(r, '予約がキャンセルされました');
  return true;
}

export function lookup(code, phone) {
  let c = normalize(code).toUpperCase().replace(/ /g, '');
  if (c.length === 8 && !c.includes('-')) c = c.slice(0, 4) + '-' + c.slice(4);
  const digits = normalizePhone(phone).replace(/\D/g, '');
  const r = S.reservations.find((x) => x.code === c);
  if (!r) return { status: 'NotFound' };
  const n = now();
  if (r.lookupLockedUntil && r.lookupLockedUntil > n) return { status: 'Locked' };
  const expected = r.phone.replace(/\D/g, '');
  if (digits.length === 0 || digits !== expected) {
    r.lookupFailures++;
    if (r.lookupFailures >= 5) { r.lookupFailures = 0; r.lookupLockedUntil = addMin(n, 15); }
    return { status: r.lookupLockedUntil && r.lookupLockedUntil > n ? 'Locked' : 'NotFound' };
  }
  r.lookupFailures = 0; r.lookupLockedUntil = null;
  return { status: 'Ok', reservation: r };
}

export function sendDueReminders() {
  const tm = addDays(today(), 1);
  const due = S.reservations.filter((r) => r.status === 'Confirmed' && !r.reminderSentAt && r.email && r.startAt >= tm && r.startAt < addDays(tm, 1))
    .sort((a, b) => a.startAt - b.startAt);
  for (const r of due) { sendCustomer('Reminder', r); r.reminderSentAt = now(); }
  return due.length;
}

// ---------------------------------------------------------------------------
// メール（MailTemplates + NotificationService）。実際には送らず、送信箱に残すだけ
// ---------------------------------------------------------------------------
export const appBase = () => `${location.origin}${location.pathname}`;
export const manageUrl = (r) => `${appBase()}#/manage?code=${encodeURIComponent(r.code)}`;
const adminUrl = (r) => `${appBase()}#/admin/reservations?q=${encodeURIComponent(r.code)}&status=all`;

export const sourceName = (s) => ({ Phone: '電話', WalkIn: '店頭', HotPepper: 'ホットペッパー', Rakuten: '楽天ビューティ' }[s] || 'Web');
export const channelName = (s) => ({ HotPepper: 'ホットペッパービューティー', Rakuten: '楽天ビューティ', Phone: '電話', WalkIn: '店頭' }[s] || '自社サイト');
export const shortName = (s) => ({ HotPepper: 'HPB', Rakuten: '楽天', Phone: '電話', WalkIn: '店頭' }[s] || 'Web');
export const SOURCES = ['Web', 'Phone', 'WalkIn', 'HotPepper', 'Rakuten'];
export const MAIL_KINDS = ['Confirmation', 'Changed', 'Cancelled', 'Reminder', 'ShopNotice'];
export const kindName = (k) => ({ Confirmation: '予約確認', Changed: '日時の変更', Cancelled: 'キャンセル', Reminder: '前日のリマインド', ShopNotice: 'お店への通知' }[k]);

export function deadlineText(shop) {
  const h = shop.changeDeadlineHours;
  if (h === 0) return '開始の時刻まで、ご自身で変更・キャンセルできます';
  if (h === 24) return '前日の同じ時刻まで、ご自身で変更・キャンセルできます';
  if (h % 24 === 0) return `${h / 24}日前の同じ時刻まで、ご自身で変更・キャンセルできます`;
  return `開始の${h}時間前まで、ご自身で変更・キャンセルできます`;
}

export const MailTemplates = {
  demoFooter: '※ このメールは予約管理ツールのデモで作られたものです（実際には送られていません）。',
  forCustomer(kind, r, shop, url, oldStart = null) {
    const when = `${Fmt.date(r.startAt)} ${Fmt.time(r.startAt)}〜`;
    const subject = {
      Confirmation: `【${shop.shopName}】ご予約を承りました（${when}）`,
      Changed: `【${shop.shopName}】ご予約の日時を変更しました（${when}）`,
      Cancelled: `【${shop.shopName}】ご予約のキャンセルを承りました`,
      Reminder: `【${shop.shopName}】明日のご予約のお知らせ（${when}）`,
    }[kind];
    const b = [];
    b.push(`${r.customerName} 様`, '');
    b.push({
      Confirmation: `${shop.shopName}です。ご予約ありがとうございます。\n次の内容で承りました。`,
      Changed: `${shop.shopName}です。ご予約の日時を、次のとおり変更しました。`,
      Cancelled: `${shop.shopName}です。次のご予約のキャンセルを承りました。\nまたのご利用をお待ちしております。`,
      Reminder: `${shop.shopName}です。明日のご予約のお知らせです。\nお気をつけてお越しください。`,
    }[kind]);
    b.push('');
    details(b, r, shop, oldStart);
    if (kind !== 'Cancelled') {
      b.push('', '■ ご予約の確認・変更・キャンセル', url, `（予約番号と、ご予約のときの電話番号で確認できます。${deadlineText(shop)}）`);
    }
    b.push('', '――――――――――', shop.shopName);
    if (shop.address) b.push(shop.address);
    if (shop.phone) b.push(`TEL ${shop.phone}`);
    b.push('', this.demoFooter);
    return { subject, body: b.join('\n') + '\n' };
  },
  forShop(r, shop, url, what) {
    const subject = `【予約管理】${what}：${Fmt.date(r.startAt)} ${Fmt.time(r.startAt)}〜 ${r.customerName} 様`;
    const b = [`${what}。`, ''];
    details(b, r, shop, null);
    b.push(`お名前　　：${r.customerName} 様`, `電話番号　：${r.phone}`);
    if (r.email) b.push(`メール　　：${r.email}`);
    if (r.note) b.push(`ご要望　　：${r.note}`);
    b.push(`受け方　　：${sourceName(r.source)}`, '', '■ 管理画面', url, '', this.demoFooter);
    return { subject, body: b.join('\n') + '\n' };
  },
};
const padLabel = (l) => (l.length >= 5 ? l : l + '　'.repeat(5 - l.length));
function details(b, r, shop, oldStart) {
  const m = menuById(r.menuId), s = staffById(r.staffId);
  b.push('━━━━━━━━━━━━━━━━━━━━', `予約番号　：${r.code}`);
  if (oldStart) b.push(`変更前　　：${Fmt.fullDate(oldStart)} ${Fmt.time(oldStart)}〜`);
  b.push(`日時　　　：${Fmt.fullDate(r.startAt)} ${Fmt.range(r.startAt, r.endAt)}`, `メニュー　：${m?.name ?? ''}`);
  if (s) b.push(`${padLabel(shop.staffLabel)}：${s.name}${r.staffRequested ? '（ご指名）' : ''}`);
  if (r.partySize > 1) b.push(`人数　　　：${r.partySize}名`);
  if (m) b.push(`料金　　　：${Fmt.yen(m.price * r.partySize)}（当日お支払い）`);
  b.push('━━━━━━━━━━━━━━━━━━━━');
}
function sendCustomer(kind, r, oldStart = null) {
  if (!r.email) return;
  const mail = MailTemplates.forCustomer(kind, r, S.shop, manageUrl(r), oldStart);
  S.mails.push({ id: ++S.seq.mail, reservationId: r.id, kind, to: r.email, subject: mail.subject, body: mail.body, createdAt: now() });
}
function sendShop(r, what) {
  if (!S.shop.notifyEmail) return;
  const mail = MailTemplates.forShop(r, S.shop, adminUrl(r), what);
  S.mails.push({ id: ++S.seq.mail, reservationId: r.id, kind: 'ShopNotice', to: S.shop.notifyEmail, subject: mail.subject, body: mail.body, createdAt: now() });
}

// ---------------------------------------------------------------------------
// 外部サイトの枠（SlotSyncService）
// ---------------------------------------------------------------------------
function addSyncTasks(r, action, start, end) {
  if (end <= now()) return;
  for (const ch of S.channels.filter((c) => c.enabled && c.source !== r.source)) {
    const sim = ch.closeMode === 'Simulated';
    S.syncTasks.push({
      id: ++S.seq.task, channel: ch.source, action, reservationId: r.id, startAt: start, endAt: end,
      staffName: staffById(r.staffId)?.name ?? null, menuName: menuById(r.menuId)?.name ?? null,
      status: sim ? 'Simulated' : 'Pending', createdAt: now(), doneAt: sim ? now() : null,
    });
  }
}

// ---------------------------------------------------------------------------
// 通知メール（デモ用の架空の書式）と、その読み取り（ChannelMailSamples / ChannelMailParser）
// ---------------------------------------------------------------------------
const ymdJa = (d) => `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日(${Fmt.day(d.getDay())}) ${Fmt.time(d)}`;
export const ChannelMailSamples = {
  build(source, kind, externalId, start, menu, price, customerName, staffName, shopName, newStart = null) {
    const date = ymdJa(start);
    const staff = staffName ?? '指名なし';
    if (source === 'HotPepper') {
      const subject = kind === 'Cancel' ? `【ホットペッパービューティー】予約キャンセルのお知らせ（${customerName}様）`
        : kind === 'Change' ? `【ホットペッパービューティー】予約変更のお知らせ（${customerName}様）`
          : `【ホットペッパービューティー】新規予約のお知らせ（${customerName}様）`;
      const what = kind === 'Cancel' ? '予約のキャンセル' : kind === 'Change' ? '予約の変更' : '新しい予約';
      const body = `${shopName} ご担当者様\n\nホットペッパービューティー（デモ用の架空の書式）から、${what}がありました。\n\n` +
        `■予約番号：${externalId}\n■お客様名：${customerName}（デモ）様\n■来店日時：${date}\n` +
        (newStart ? `■変更後の来店日時：${ymdJa(newStart)}\n` : '') +
        `■メニュー：${menu}\n■スタッフ：${staff}\n■合計金額：${Fmt.n0(price)}円\n\n※ このメールはデモで作った架空の通知メールです。`;
      return { subject, body, text: `件名: ${subject}\n\n${body}` };
    }
    const subject = kind === 'Cancel' ? '[楽天ビューティ] 予約がキャンセルされました' : kind === 'Change' ? '[楽天ビューティ] 予約が変更されました' : '[楽天ビューティ] 予約が入りました';
    const p2 = (n) => String(n).padStart(2, '0');
    const body = `楽天ビューティ（デモ用の架空の書式）からのお知らせです。\n\n【予約ID】${externalId}\n【ご予約日時】${date}〜\n` +
      (newStart ? `【変更後の来店日時】${newStart.getFullYear()}/${p2(newStart.getMonth() + 1)}/${p2(newStart.getDate())} ${p2(newStart.getHours())}:${p2(newStart.getMinutes())}\n` : '') +
      `【コース】${menu}\n【担当】${staff}\n【予約者名】${customerName} 様\n【料金】${Fmt.n0(price)}円\n\n※ このメールはデモで作った架空の通知メールです。`;
    return { subject, body, text: `件名: ${subject}\n\n${body}` };
  },
};

const FIELDS = [
  ['id', ['予約番号', '予約ID', '予約No', '予約NO', '受付番号']],
  ['start', ['来店日時', 'ご来店日時', '来店予定日時', '予約日時', 'ご予約日時', '日時']],
  ['newstart', ['変更後の来店日時', '変更後日時', '変更後']],
  ['menu', ['メニュー', 'クーポン', 'コース', '施術内容']],
  ['staff', ['スタッフ', '担当スタッフ', '指名スタッフ', '担当者', '担当', 'スタイリスト', '施術者']],
  ['name', ['お客様名', 'お客さま名', '予約者名', '氏名', 'お名前']],
  ['phone', ['電話番号', 'TEL', '連絡先']],
  ['price', ['合計金額', 'お支払い予定金額', '金額', '料金']],
  ['duration', ['所要時間', '施術時間']],
  ['note', ['ご要望', '要望', '備考', 'お客様からのメッセージ', 'メッセージ']],
];
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const FIELD_RES = FIELDS.map(([f, labels]) => [f, labels.map((l) => new RegExp('^[【\\[■●◆・\\-\\*]*\\s*' + reEsc(l) + '\\s*[】\\]]?\\s*[:：]?\\s*(.+)$'))]);

export const ChannelMailParser = {
  parse(text, receivedAt, hint = null) {
    const t = (text || '').normalize('NFKC').replace(/\r\n/g, '\n');
    const values = {};
    for (const raw of t.split('\n')) {
      const line = raw.trim();
      if (!line) continue;
      outer: for (const [field, res] of FIELD_RES) {
        if (field in values) continue;
        for (const re of res) {
          const m = re.exec(line);
          if (m && m[1].trim().length > 0) { values[field] = m[1].trim(); break outer; }
        }
      }
    }
    const kind = this.detectKind(t);
    const startText = kind === 'Change' && values.newstart ? values.newstart : values.start;
    const parsed = {
      kind, source: this.detectSource(t) ?? hint,
      externalId: clean(values.id)?.split(/[ 　(（]/)[0] ?? null,
      start: this.parseDateTime(startText, receivedAt),
      duration: parseMinutes(values.duration) ?? parseMinutes(values.menu),
      menuName: clean(values.menu), staffName: cleanStaff(values.staff), customerName: cleanName(values.name),
      phone: clean(values.phone), price: parseYen(values.price), note: clean(values.note),
    };
    parsed.missing = [];
    if (!parsed.externalId) parsed.missing.push('予約番号');
    if (kind !== 'Cancel' && !parsed.start) parsed.missing.push('来店日時');
    if (kind === 'New' && !parsed.customerName) parsed.missing.push('お客様名');
    return parsed;
  },
  detectSource(t) {
    if (t.includes('ホットペッパー') || /HOT PEPPER|SALON BOARD/i.test(t)) return 'HotPepper';
    if (t.includes('楽天ビューティ') || /Rakuten Beauty/i.test(t)) return 'Rakuten';
    return null;
  },
  detectKind(t) {
    const head = t.split('\n').slice(0, 8).join('\n');
    if (head.includes('キャンセル')) return 'Cancel';
    if (head.includes('変更')) return 'Change';
    return 'New';
  },
  parseDateTime(text, receivedAt) {
    if (!text || !text.trim()) return null;
    let m = /(20\d{2})\s*[年/\-.]\s*(\d{1,2})\s*[月/\-.]\s*(\d{1,2})\s*日?/.exec(text);
    let y, mo, d;
    if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; } else {
      m = /(\d{1,2})\s*月\s*(\d{1,2})\s*日/.exec(text);
      if (!m) return null;
      mo = +m[1]; d = +m[2]; y = receivedAt.getFullYear();
      if (new Date(y, Math.min(12, Math.max(1, mo)) - 1, 1) < new Date(receivedAt.getFullYear(), receivedAt.getMonth() - 1, 1)) y++;
    }
    const tm = /(\d{1,2})\s*[:：時]\s*(\d{2})/.exec(text.slice(m.index + m[0].length));
    if (!tm) return null;
    const h = +tm[1], mi = +tm[2];
    if (mo < 1 || mo > 12 || d < 1 || h > 23 || mi > 59) return null;
    const res = new Date(y, mo - 1, d, h, mi);
    return res.getDate() === d ? res : null;
  },
};
const clean = (v) => (v == null || !String(v).trim() ? null : String(v).trim());
const parseMinutes = (t) => { const m = t ? /(\d{2,3})\s*分/.exec(t) : null; return m ? +m[1] : null; };
const parseYen = (t) => { const m = t ? /(\d{3,7})\s*円/.exec(t.replace(/,/g, '')) : null; return m ? +m[1] : null; };
function cleanName(v) {
  let s = clean(v);
  if (!s) return null;
  s = s.replace(/\s*[(（].*?[)）]\s*/g, ' ').trim();
  return s.replace(/\s*様$/, '').trim();
}
function cleanStaff(v) {
  const s = clean(v);
  if (!s || s.includes('指名なし') || s.includes('なし') || s === '-') return null;
  return s.replace(/\s*[(（].*?[)）]\s*/g, '').trim();
}

// ---------------------------------------------------------------------------
// 通知メールの取り込み（ExternalImportService）
// ---------------------------------------------------------------------------
const squash = (s) => normalize(s).replace(/[ 　]/g, '').replace(/（/g, '(').replace(/）/g, ')');
const commonPrefix = (a, b) => { let n = 0; while (n < a.length && n < b.length && a[n] === b[n]) n++; return n; };

export const RESULT_NAME = { Imported: '取り込み', Cancelled: 'キャンセル', Changed: '日時の変更', Duplicate: '取り込み済み', Conflict: '要確認', Failed: '取り込めませんでした' };
export const RESULT_BADGE = { Imported: 'badge-ok', Changed: 'badge-ok', Cancelled: 'badge-muted', Duplicate: 'badge-muted', Conflict: 'badge-warn', Failed: 'badge-error' };

export function importMail(text, receivedAt, hint = null, subject = null) {
  const p = ChannelMailParser.parse(text, receivedAt, hint);
  const source = p.source ?? hint;
  const firstLine = text.split('\n').map((l) => l.trim()).find((l) => l) || '';
  const log = {
    id: ++S.seq.log, source: source ?? 'HotPepper', receivedAt, subject: (subject ?? firstLine).slice(0, 200),
    rawText: text.slice(0, 4000), externalId: p.externalId, result: 'Failed', message: '', reservationId: null, resolved: false,
  };
  const set = (result, message, rid = null) => { log.result = result; log.message = message.slice(0, 300); log.reservationId = rid; };
  const fail = (m) => set('Failed', m);
  const conflict = (error, rid, menuName = null) => {
    const why = error === MSG.slotTaken || error === MSG.notEnoughSeats ? '自社の予約と時間が重なっています'
      : error === MSG.staffUnavailable ? '指名されたスタッフが、その時間は空いていません（お休み・ほかの予約）'
        : error === MSG.slotUnavailable ? '営業時間外・休業日の予約です' : error;
    set('Conflict', `要確認: ${why}。外部サイトでは予約が確定しているので、お客さまへの連絡か、担当・時間の調整をしてください。` + (menuName ? `（${menuName}）` : ''), rid);
  };
  const channel = source ? S.channels.find((c) => c.source === source) : null;
  if (!source) fail('どの予約サイトのメールか分かりませんでした。サイトを選んでから取り込んでください。');
  else if (!channel || !channel.enabled) fail(`${channelName(source)}の連携が止まっています。設定で「つなぐ」にしてください。`);
  else if (p.missing.length) fail(`メールから読み取れなかった項目があります: ${p.missing.join('・')}`);
  else {
    const existing = S.reservations.find((r) => r.source === source && r.externalId === p.externalId);
    if (p.kind === 'Cancel') {
      if (!existing) fail(`予約番号 ${p.externalId} の予約は、まだ取り込まれていません。`);
      else if (existing.status === 'Cancelled') set('Duplicate', 'すでにキャンセル済みです（同じメールの取り込みは1回だけ反映します）。', existing.id);
      else {
        cancelReservation(existing.id);
        set('Cancelled', `${Fmt.date(existing.startAt)} ${Fmt.time(existing.startAt)}〜 ${existing.customerName} 様の予約をキャンセルにしました。`, existing.id);
      }
    } else if (p.kind === 'Change') {
      if (!existing) fail(`予約番号 ${p.externalId} の予約は、まだ取り込まれていません。`);
      else if (existing.startAt.getTime() === p.start.getTime()) set('Duplicate', '日時は変わっていません。', existing.id);
      else {
        const sid = findStaffId(p.staffName) ?? (existing.staffRequested ? existing.staffId : null);
        const res = reschedule(existing.id, p.start, sid, true);
        if (!res.ok) conflict(res.error, existing.id);
        else set('Changed', `${existing.customerName} 様の予約を ${Fmt.date(p.start)} ${Fmt.time(p.start)}〜 に変更しました。`, existing.id);
      }
    } else if (existing) set('Duplicate', 'この予約はすでに取り込み済みです。', existing.id);
    else {
      const menu = findMenu(p);
      const sid = findStaffId(p.staffName);
      if (!menu) fail(`メニュー「${p.menuName}」に合う自社のメニューが見つかりません。メニュー名をそろえるか、手で入れてください。`);
      else if (p.staffName && sid == null) fail(`スタッフ「${p.staffName}」が見つかりません。担当の名前をそろえるか、手で入れてください。`);
      else {
        const parts = [`${channelName(source)}から取り込み（予約番号 ${p.externalId}）`];
        if (p.price != null) parts.push(`先方の金額 ${Fmt.n0(p.price)}円`);
        if (p.note) parts.push(p.note);
        const res = createReservation({
          menuId: menu.id, startAt: p.start, customerName: p.customerName, phone: p.phone ?? '', email: null,
          note: parts.join(' ／ '), staffId: sid, partySize: 1, source, byStaff: true, externalId: p.externalId,
        });
        if (!res.ok) conflict(res.error, null, menu.name);
        else {
          const r = res.reservation, st = staffById(r.staffId);
          set('Imported', `${Fmt.date(r.startAt)} ${Fmt.time(r.startAt)}〜 ${r.customerName} 様（${menu.name}${st ? '・' + st.name : ''}）を取り込みました。`, r.id);
        }
      }
    }
  }
  if (channel) {
    if (log.result === 'Failed') { channel.lastError = log.message.slice(0, 300); channel.lastErrorAt = now(); } else channel.lastImportedAt = now();
  }
  log.resolved = !(log.result === 'Conflict' || log.result === 'Failed');
  S.importLogs.push(log);
  return log;
}
function findMenu(p) {
  const menus = activeMenus();
  const name = squash(p.menuName);
  if (name) {
    const hit = menus.find((m) => squash(m.name) === name)
      || menus.find((m) => name.includes(squash(m.name)) || squash(m.name).includes(name))
      || [...menus].sort((a, b) => commonPrefix(squash(b.name), name) - commonPrefix(squash(a.name), name)).find((m) => commonPrefix(squash(m.name), name) >= 2);
    if (hit) return hit;
  }
  return p.duration != null ? menus.find((m) => m.duration === p.duration) ?? null : null;
}
function findStaffId(staffName) {
  if (!staffName || !staffName.trim()) return null;
  const name = squash(staffName);
  const st = S.staff.filter((s) => s.isActive).find((s) => {
    const n = squash(s.name);
    return n === name || name.includes(n) || n.includes(name) || n.startsWith(name.length >= 2 ? name.slice(0, 2) : name + '\u0000');
  });
  return st ? st.id : null;
}

// お試しの取り込み（デモ）: 空いている枠に、架空の通知メールを作って取り込む
export function demoImport(source) {
  const rnd = (n) => Math.floor(Math.random() * n);
  const names = ['森 美月', '大地 健', '前田 結菜', '藤田 葵', '岡田 蒼', '長谷川 凛'];
  const menus = activeMenus().sort(() => Math.random() - 0.5);
  for (const menu of menus) {
    for (let day = 1; day <= 7; day++) {
      const date = addDays(today(), day + rnd(3));
      const slots = getSlots(menu, date).filter((s) => s.available);
      if (!slots.length) continue;
      const slot = slots[rnd(slots.length)];
      const sid = slot.freeStaff.length ? slot.freeStaff[rnd(slot.freeStaff.length)] : null;
      const staffName = sid != null ? staffById(sid).name : null;
      const id = source === 'HotPepper' ? `BE${10000000 + rnd(89999999)}` : `RB-${100000 + rnd(899999)}`;
      const sample = ChannelMailSamples.build(source, 'New', id, slot.start, menu.name, menu.price, names[rnd(names.length)], rnd(2) === 0 ? staffName : null, S.shop.shopName);
      const log = importMail(sample.text, now(), source, sample.subject);
      return `（デモ）${channelName(source)}の通知メールを作って取り込みました → ${RESULT_NAME[log.result]}: ${log.message}`;
    }
  }
  return '空いている枠が見つかりませんでした。';
}

// 経路ごとの1か月の集計（ChannelReport）
export function monthReport(year, month) {
  const from = new Date(year, month - 1, 1), to = new Date(year, month, 1);
  const items = S.reservations.filter((r) => r.startAt >= from && r.startAt < to);
  const order = ['Web', 'HotPepper', 'Rakuten', 'Phone', 'WalkIn'];
  return order.map((src) => {
    const list = items.filter((r) => r.source === src);
    const active = list.filter((r) => r.status === 'Confirmed');
    const sales = active.reduce((a, r) => a + (menuById(r.menuId)?.price ?? 0) * r.partySize, 0);
    const rate = S.channels.find((c) => c.source === src)?.commission ?? 0;
    const commission = Math.round(sales * rate / 100);
    return { source: src, count: active.length, cancelled: list.length - active.length, sales, rate, commission, net: sales - commission };
  });
}

// CSV（Excel で文字化けしないよう BOM 付き。先頭の = などは無害にする）
export function toCsv(list) {
  const esc = (v) => {
    let s = v == null ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = ['予約番号', '日付', '開始', '終了', 'メニュー', '担当', '指名', '人数', 'お名前', '電話番号', 'メール', 'ご要望', '受け方', '外部の予約番号', '状態', '受付日時'];
  const rows = list.map((r) => [r.code, dkey(r.startAt), Fmt.time(r.startAt), Fmt.time(r.endAt), menuById(r.menuId)?.name, staffById(r.staffId)?.name ?? '',
    r.staffRequested ? '指名' : '', r.partySize, r.customerName, r.phone, r.email ?? '', r.note ?? '', sourceName(r.source), r.externalId ?? '',
    r.status === 'Cancelled' ? 'キャンセル' : '予約中', `${dkey(r.createdAt)} ${Fmt.time(r.createdAt)}`]);
  return '﻿' + [head, ...rows].map((row) => row.map(esc).join(',')).join('\r\n') + '\r\n';
}
