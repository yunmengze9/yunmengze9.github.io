// 歌单配置
// 把音频文件和专辑封面放进 site/music/（与发布版 site/index.html 同级），
// 然后按下面的格式填入 tracks 并重新打包即可，cover 可以省略：
//
// export const tracks = [
//   { title: '歌名', artist: '歌手', audio: 'song.mp3', cover: 'cover.jpg' },
//   { title: '另一首', artist: '歌手', audio: 'another.m4a' },
// ]
//
// 相对文件名在本地写作版（根目录 index.html）从 site/music/ 读取，
// 在发布后的阅读版（site/index.html）从 music/ 读取。
// audio 支持 mp3 / m4a / ogg / wav / flac；cover 支持 jpg / jpeg / png / webp / svg。
// 本地试听生成的临时对象地址和 data:image/ 封面也会被接受。
export const tracks = [
  {
    title: '閃光',
    artist: '[Alexandros]',
    audio: 'senkou.mp3',
    cover: 'senkou.webp',
  },
  {
    title: 'M@STERPIECE',
    artist: '765PRO ALLSTARS',
    audio: 'masterpiece.mp3',
    cover: 'masterpiece.webp',
  },
  {
    title: 'READY!!',
    artist: '765PRO ALLSTARS',
    audio: 'ready.mp3',
    cover: 'ready.webp',
  },
  {
    title: 'Snow halation',
    artist: "μ's",
    audio: 'snow-halation.mp3',
    cover: 'snow-halation.webp',
  },
  {
    title: 'Polestar',
    artist: 'スタァライト九九組',
    audio: 'polestar.mp3',
    cover: 'polestar.webp',
  },
  {
    title: '儚くも永久のカナシ',
    artist: 'UVERworld',
    audio: 'hakanaku-mo-towa-no-kanashi.mp3',
    cover: 'hakanaku-mo-towa-no-kanashi.webp',
  },
]

// 安全校验规则：仅允许单层文件名（禁止路径穿越 ../ 或协议注入）或受控的 blob:/data:image 地址
const relativeName = /^[^/\\?#"'<>:]+$/
const audioExtension = /\.(?:mp3|m4a|ogg|wav|flac)$/i
const imageExtension = /\.(?:jpe?g|png|webp|svg)$/i
const dataImage = /^data:image\/(?:png|jpe?g|webp|gif|svg\+xml);base64,[A-Za-z0-9+/]+=*$/i
const blobScheme = 'blob'
const blobUrl = new RegExp('^' + blobScheme + ':[A-Za-z0-9:/.+_-]+$')

/** 按当前运行模式（本地写作版 vs 线上阅读版）解析并校验音频或封面资源的最终相对路径 */
export function resolveMusicAsset(value, reader, kind = 'audio') {
  if (typeof value !== 'string') return ''
  const name = value.trim()
  if (!name) return ''
  if (blobUrl.test(name)) return name
  if (kind === 'cover' && dataImage.test(name)) return name
  if (!relativeName.test(name)) return ''
  if (!(kind === 'cover' ? imageExtension : audioExtension).test(name)) return ''
  return (reader ? 'music/' : 'site/music/') + encodeURIComponent(name)
}
