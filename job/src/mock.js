// Fake data for local demo (MOCK=1). No external calls.
const h = (n) => new Date(Date.now() - n * 3.6e6).toISOString();

export function posts() {
  const rows = [
    ['x_search', 'x', 'This AI cat chef is too realistic 😭 #aicat #sora', 1200000, 41000, 6, 80000],
    ['x_search', 'x', 'cat soap opera ep.12: the betrayal (ai)', 900000, 38000, 10, 12000],
    ['x_search', 'x', 'AI kitten firefighter saves the day — made with Veo', 300000, 9000, 3, 2500],
    ['x_search', 'x', 'my REAL cat knocking things over (not ai)', 300000, 4000, 8, 900],
    ['x_search', 'x', 'Pixar-style cartoon cat dance (ai animation)', 500000, 20000, 9, 50000],
    ['ig_tags', 'instagram', 'Office cat gets fired #aicat #aianimals', null, 15000, 12, null],
    ['ig_tags', 'instagram', 'tiny cat astronaut 🌙 #aicat', null, 60, 5, null], // below IG like threshold
    ['x_search', 'x', 'OLD ai cat video', 9000000, 900000, 40, 1000],
  ];
  return rows.map(([source, platform, text, views, likes, age, followers], i) => ({
    id: 'm' + i, source, platform, url: `https://example.com/${platform}/${i}`, text, author: `${platform}_creator_${i}`,
    followers, views, likes, comments: Math.round(likes / 20), shares: Math.round(likes / 30),
    createdAt: h(age), thumb: null, music: null, hashtags: ['aicat'], mediaType: 'video', mediaUrl: null,
  }));
}

export const classify = (posts) => ({
  ai: posts.filter((p) => !/not ai/i.test(p.text)).map((p) => p.ref),
  cartoon: posts.filter((p) => /pixar|cartoon/i.test(p.text)).map((p) => p.ref),
});

export const vision = (p) => ({ cat: true, realistic: !/pixar|cartoon/i.test(p.text), style: 'cinematic' });

export const items = (posts) => posts.map((p) => ({
  ref: p.ref,
  title: p.text.slice(0, 40),
  title_zh: '示例：' + p.text.slice(0, 12),
  why_hot: '小号爆款，题材新，评论区在催更。',
  storyboard: ['镜头1：深夜厨房，橘猫系着围裙', '镜头2：猫爪熟练地切葱', '镜头3：端出一碗拉面，对镜头眨眼'],
  prompts: ['Photorealistic fluffy orange cat wearing a tiny apron in a dim cozy kitchen at 3am, cinematic lighting, 35mm, 9:16',
    'Close-up of real cat paws chopping green onions on a wooden board, shallow depth of field',
    'The cat presents a steaming bowl of ramen and winks at the camera, warm practical light'],
  sound: 'Lo-fi', difficulty: 2, caption_en: 'He cooks better than me and he is a cat', hashtags: ['AIcat'],
}));
