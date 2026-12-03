// Fake data for local demo (MOCK=1). No external calls.
const h = (n) => new Date(Date.now() - n * 3.6e6).toISOString();

export function posts() {
  const rows = [
    ['tt_search', 'tiktok', 'AI cat chef makes ramen at 3am 🍜 #aicat #sora', 2100000, 310000, 9, 4200, 'Lo-fi kitchen'],
    ['tt_search', 'tiktok', 'cat soap opera ep.12: the betrayal 😾 (ai)', 5600000, 820000, 14, 120000, 'Dramatic violin'],
    ['tt_creators', 'tiktok', 'Office cat gets fired #aianimation', 900000, 88000, 18, 30000, 'original sound'],
    ['x_search', 'x', 'This AI cat drama is better than most TV 😭', 1200000, 41000, 6, 80000, null],
    ['tt_search', 'tiktok', 'my REAL cat knocking things over (not ai)', 300000, 40000, 10, 900, null],
    ['ig_tags', 'instagram', 'Kitten astronaut lands on the moon 🌙 #aicat', 400000, 52000, 12, null, null],
    ['tt_search', 'tiktok', 'OLD ai cat video', 9000000, 900000, 40, 1000, null],
  ];
  return rows.map(([source, platform, text, views, likes, age, followers, music], i) => ({
    id: 'm' + i, source, platform, url: `https://example.com/${platform}/${i}`, text, author: `${platform}_creator_${i}`,
    followers, views, likes, comments: Math.round(likes / 20), shares: Math.round(likes / 30),
    createdAt: h(age), thumb: null, music, hashtags: ['aicat'], mediaType: 'video', mediaUrl: i === 3 ? 'mock:svg' : null,
  }));
}

export function analysis(posts, n) {
  const ai = posts.filter((p) => !/not ai/i.test(p.text));
  return {
    aiRefs: ai.map((p) => p.ref),
    picks: ai.slice(0, n).map((p, i) => ({
      ref: p.ref,
      title: p.text.slice(0, 40),
      title_zh: ['深夜猫厨师', '猫咪狗血剧', '办公室猫被炒', 'AI 猫剧比电视好看', '小猫宇航员'][i] || '示例',
      why_hot: '小号爆款，题材新，评论区在催更。',
      storyboard: ['镜头1：深夜厨房，橘猫系着围裙', '镜头2：猫爪熟练地切葱', '镜头3：端出一碗拉面，对镜头眨眼'],
      prompts: ['A fluffy orange cat wearing a tiny apron in a dim cozy kitchen at 3am, cinematic lighting, photorealistic, 9:16',
        'Close-up of cat paws chopping green onions on a wooden board, shallow depth of field',
        'The cat presents a steaming bowl of ramen and winks at the camera, warm light'],
      style: '写实电影感', sound: 'Lo-fi', difficulty: 2, x_status: 'emerging',
      caption_en: 'He cooks better than me and he is a cat', hashtags: ['AIcat'], similar: [],
    })),
  };
}
