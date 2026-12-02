// Fake data for local demo (MOCK=1). No external calls.

const h = (n) => new Date(Date.now() - n * 3.6e6).toISOString();
const pic = (seed) => `https://picsum.photos/seed/${seed}/400/500`;

export function posts() {
  const rows = [
    ['cat', 'tiktok', 'POV: you said the word "vet" out loud 😾 #cat', 2100000, 310000, 9, 4200, 'Oh No - Kreepa', 'video'],
    ['cat', 'tiktok', 'my cat when I open ANY can 🥫 #funnycat', 860000, 120000, 14, 1200000, 'original sound', 'video'],
    ['cat', 'instagram', "Me pretending I didn't knock that over 👀", 900000, 88000, 18, null, 'Oh No - Kreepa', 'video'],
    ['cat', 'reddit', 'He fits, therefore he sits (a 3-inch box)', null, 42000, 10, null, null, 'image'],
    ['cat', 'reddit', 'Zoomies at 3am, a documentary', null, 18000, 8, null, null, 'gif'],
    ['cat', 'x', 'POV: you said "vet" 😾', 800000, 21000, 6, 30000, null, 'video'],
    ['meme', 'tiktok', 'the "talk to me" button trend but it escalates', 3400000, 520000, 20, 15000, 'Talking Buttons', 'video'],
    ['meme', 'tiktok', 'Espresso dance but office edition', 4500000, 700000, 12, 800000, 'Espresso - Sabrina Carpenter', 'video'],
    ['meme', 'x', 'nobody: / me at 2am:', 1200000, 80000, 5, 200000, null, 'gif'],
    ['meme', 'reddit', 'This is how every group project goes', null, 55000, 9, null, null, 'image'],
    ['cat', 'tiktok', 'OLD post that should be dropped', 9000000, 900000, 40, 1000, null, 'video'],
  ];
  return rows.map(([column, platform, text, views, likes, age, followers, music, mediaType], i) => ({
    id: 'm' + i, column, platform, url: `https://example.com/${platform}/${i}`, text, author: `${platform}_user_${i}`,
    followers, views, likes, comments: Math.round(likes / 20), shares: Math.round(likes / 30),
    createdAt: h(age), thumb: pic('cat' + i), music, hashtags: ['cat'],
    mediaType, mediaUrl: i < 3 || i === 6 ? 'mock:svg' : null,
  }));
}

export function ideas(cat, meme, n) {
  const ref = (arr, i) => (arr[i] ? [arr[i].ref] : []);
  return {
    cat: [
      { title: 'POV: you said "vet"', title_zh: '说出“兽医”两个字时', why_hot: 'TikTok 小号 4 千粉拍出 210 万播放，X 上刚出现一条，处于早期。',
        cat_version: '猫放松躺着时，镜头外清楚说一句 "vet"，切到猫瞬间警觉/逃跑。先拍猫自然跑开的素材再配音，3-5 秒。',
        sound: 'Oh No - Kreepa', difficulty: 1, x_status: 'emerging', caption_en: 'I said one word. ONE. 😾', hashtags: ['cats', 'CatsOfX'],
        refs: [...ref(cat, 0), ...ref(cat, 1)] },
      { title: 'If I fits I sits: tiny box', title_zh: '再小的盒子也要坐', why_hot: 'Reddit 当天 4 万赞，X 上同类不多。',
        cat_version: '准备一个明显太小的盒子放在地上，固定机位等猫自己挤进去，最后定格在猫一脸满足。', sound: '', difficulty: 1,
        x_status: 'none', caption_en: 'Engineering has no explanation for this', hashtags: ['cats'], refs: ref(cat, 2) },
    ].slice(0, n),
    meme: [
      { title: 'Talk to me buttons', title_zh: '会说话的按钮', why_hot: '按钮对话是全平台热梗，猫版在 X 上几乎没有。',
        cat_version: '买 2-3 个录音按钮，录 "FOOD" "NO" "HUMAN"，用零食引导猫踩按钮，剪成“猫在和你吵架”。', sound: '',
        difficulty: 2, x_status: 'none', caption_en: 'She learned exactly one word and uses it to bully me', hashtags: ['cats'], refs: ref(meme, 0) },
    ].slice(0, n),
  };
}
