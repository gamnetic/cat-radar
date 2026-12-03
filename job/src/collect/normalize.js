// Apify actors differ in field names; map defensively into one shape:
// { id, platform, url, text, author, followers, views, likes, comments, shares,
//   createdAt (ISO), thumb, music, hashtags[], mediaType:'video'|'gif'|'image'|null, mediaUrl }
// mediaUrl = direct downloadable file if the source gives one; otherwise yt-dlp uses `url`.

export function get(o, p) {
  return p.split('.').reduce((a, k) => (a == null ? undefined : a[k]), o);
}
function first(o, paths) {
  for (const p of paths) {
    const v = get(o, p);
    if (v !== undefined && v !== null && v !== '') return v;
  }
  return null;
}
const n = (v) => (v == null || v === '' || isNaN(+v) ? null : +v);
function iso(v) {
  if (v == null) return null;
  if (typeof v === 'number') return new Date(v < 1e12 ? v * 1000 : v).toISOString();
  const d = new Date(v);
  return isNaN(d) ? null : d.toISOString();
}
const tags = (arr) =>
  Array.isArray(arr) ? arr.map((h) => (typeof h === 'string' ? h : h?.name || h?.title || h?.text)).filter(Boolean) : [];

export function fromTikTok(o) {
  const musicName = first(o, ['musicMeta.musicName', 'music.title', 'musicName', 'song.title']);
  const musicAuthor = first(o, ['musicMeta.musicAuthor', 'music.authorName', 'music.author']);
  const slideshow = !!(o.isSlideshow || o.imagePost || (Array.isArray(o.slideshowImageLinks) && o.slideshowImageLinks.length));
  return {
    id: String(first(o, ['id', 'videoId', 'aweme_id']) ?? first(o, ['webVideoUrl', 'url'])),
    platform: 'tiktok',
    url: first(o, ['webVideoUrl', 'url', 'videoUrl']),
    text: first(o, ['text', 'desc', 'description', 'caption', 'title']) || '',
    author: first(o, ['authorMeta.name', 'author.uniqueId', 'author.username', 'channel.username', 'authorName']),
    followers: n(first(o, ['authorMeta.fans', 'author.followerCount', 'authorStats.followerCount', 'channel.followers'])),
    views: n(first(o, ['playCount', 'stats.playCount', 'views'])),
    likes: n(first(o, ['diggCount', 'stats.diggCount', 'likes', 'likeCount'])),
    comments: n(first(o, ['commentCount', 'stats.commentCount', 'comments'])),
    shares: n(first(o, ['shareCount', 'stats.shareCount', 'shares'])),
    createdAt: iso(first(o, ['createTimeISO', 'createTime', 'createdAt', 'publishedAt', 'uploadedAt'])),
    thumb: first(o, ['videoMeta.coverUrl', 'covers.default', 'video.cover', 'coverUrl', 'thumbnail', 'video.thumbnail']),
    music: [musicName, musicAuthor].filter(Boolean).join(' - ') || null,
    hashtags: tags(first(o, ['hashtags', 'challenges'])),
    mediaType: slideshow ? 'image' : 'video',
    mediaUrl: slideshow
      ? first(o, ['slideshowImageLinks.0.downloadLink', 'slideshowImageLinks.0.tiktokLink'])
      : first(o, ['mediaUrls.0', 'videoMeta.downloadAddr', 'downloadUrl']), // often empty -> yt-dlp
  };
}

export function fromInstagram(o) {
  const song = first(o, ['musicInfo.song_name', 'musicInfo.title', 'audio.title']);
  const artist = first(o, ['musicInfo.artist_name', 'musicInfo.artist', 'audio.artist']);
  const isVideo = /video|reel|clip/i.test(String(o.type || o.productType || '')) || !!o.videoUrl;
  return {
    id: String(first(o, ['id', 'shortCode', 'shortcode', 'url'])),
    platform: 'instagram',
    url: first(o, ['url', 'postUrl']) || (o.shortCode ? `https://www.instagram.com/p/${o.shortCode}/` : null),
    text: first(o, ['caption', 'text', 'description']) || '',
    author: first(o, ['ownerUsername', 'owner.username', 'username']),
    followers: n(first(o, ['ownerFollowers', 'owner.followersCount', 'followersCount'])),
    views: n(first(o, ['videoPlayCount', 'videoViewCount', 'playCount', 'viewCount'])),
    likes: n(first(o, ['likesCount', 'likeCount', 'likes'])),
    comments: n(first(o, ['commentsCount', 'commentCount', 'comments'])),
    shares: null,
    createdAt: iso(first(o, ['timestamp', 'takenAt', 'createdAt'])),
    thumb: first(o, ['displayUrl', 'thumbnailUrl', 'images.0', 'thumbnail']),
    music: [song, artist].filter(Boolean).join(' - ') || null,
    hashtags: tags(o.hashtags),
    mediaType: isVideo ? 'video' : 'image',
    mediaUrl: isVideo ? first(o, ['videoUrl', 'video_url']) : first(o, ['displayUrl', 'images.0']),
  };
}

export function fromX(o) {
  const m0 = first(o, ['extendedEntities.media.0', 'extended_entities.media.0', 'media.0', 'entities.media.0']);
  const m = m0 && typeof m0 === 'object' ? m0 : null;
  const mtype = m?.type || null; // photo | video | animated_gif
  const variants = m?.video_info?.variants || m?.videoInfo?.variants || [];
  const bestMp4 = variants
    .filter((v) => (v.content_type || v.contentType) === 'video/mp4')
    .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))[0]?.url;
  return {
    id: String(first(o, ['id', 'id_str', 'tweetId']) ?? first(o, ['url'])),
    platform: 'x',
    url: first(o, ['url', 'twitterUrl', 'tweetUrl']),
    text: first(o, ['text', 'fullText', 'full_text']) || '',
    author: first(o, ['author.userName', 'author.username', 'authorUsername', 'user.screen_name', 'username']),
    followers: n(first(o, ['author.followers', 'author.followersCount', 'authorFollowers', 'user.followers_count'])),
    views: n(first(o, ['viewCount', 'views', 'view_count'])),
    likes: n(first(o, ['likeCount', 'favoriteCount', 'favorite_count'])),
    comments: n(first(o, ['replyCount', 'reply_count'])),
    shares: (n(first(o, ['retweetCount', 'retweet_count'])) || 0) + (n(first(o, ['quoteCount', 'quote_count'])) || 0),
    createdAt: iso(first(o, ['createdAt', 'created_at'])),
    thumb: m?.media_url_https || m?.media_url || m?.thumbnail || m?.preview_image_url || m?.previewUrl
      || first(o, ['thumbnailUrl', 'imageUrls.0', 'mediaUrls.0']) || null,
    music: null,
    hashtags: tags(first(o, ['entities.hashtags', 'hashtags'])),
    mediaType: o.videoUrls?.length ? 'video' : mtype === 'photo' ? 'image' : mtype === 'animated_gif' ? 'gif' : mtype === 'video' ? 'video' : null,
    mediaUrl: first(o, ['videoUrls.0']) || (mtype === 'photo' ? (m.media_url_https || m.media_url) : bestMp4 || null),
  };
}

export function fromReddit(d) {
  const preview = get(d, 'preview.images.0.source.url');
  const rv = get(d, 'media.reddit_video') || get(d, 'secure_media.reddit_video');
  const gifPreview = get(d, 'preview.reddit_video_preview');
  let mediaType = null;
  let mediaUrl = null;
  if (d.is_video && rv?.fallback_url) {
    mediaType = rv.is_gif ? 'gif' : 'video';
    mediaUrl = rv.fallback_url; // note: reddit splits audio; this file is video-only
  } else if (gifPreview?.fallback_url) {
    mediaType = 'gif';
    mediaUrl = gifPreview.fallback_url;
  } else if (/\.(gif)$/i.test(d.url || '')) {
    mediaType = 'gif';
    mediaUrl = d.url;
  } else if (d.post_hint === 'image' || /\.(jpe?g|png|webp)$/i.test(d.url || '')) {
    mediaType = 'image';
    mediaUrl = d.url;
  }
  return {
    id: d.id,
    platform: 'reddit',
    url: `https://www.reddit.com${d.permalink}`,
    text: d.title || '',
    author: d.subreddit_name_prefixed || d.author,
    followers: null,
    views: null,
    likes: n(d.score),
    comments: n(d.num_comments),
    shares: null,
    createdAt: iso(d.created_utc),
    thumb: preview ? preview.replace(/&amp;/g, '&') : (d.thumbnail?.startsWith('http') ? d.thumbnail : null),
    music: null,
    hashtags: [],
    mediaType,
    mediaUrl: mediaUrl ? mediaUrl.replace(/&amp;/g, '&') : null,
  };
}
