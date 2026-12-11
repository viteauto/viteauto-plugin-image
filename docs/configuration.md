# 配置参考

## `image(options?)`

`image()` 不传参数即安全档：仅压缩 + 清理元数据。所有进阶功能默认关闭。

```ts
import { image, type ImagePluginOptions } from 'viteauto-plugin-image'

const options: ImagePluginOptions = { /* ... */ }
image(options)
```

## 配置表

| 字段 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `compress` | `boolean` | `true` | 重新编码栅格图片并原地覆盖；同时压缩 SVG（保守式精简）。仅当输出更小时才写回。设为 `false` 时完全不改动原文件。 |
| `cleanMetadata` | `boolean` | `true` | 输出时清除 EXIF（含 GPS）、XMP、IPTC 与 ICC profile，并转为 sRGB。设为 `false` 时保留输入元数据，需要 `compress: true`。 |
| `quality` | `number \| QualityMap` | `{}` | 全局质量或按格式覆盖。默认：`png: 100`（无损）、`gif: 100`、`jpeg: 82`、`webp: 82`、`avif: 60`。`QualityMap` 可用键：`png/jpg/jpeg/gif/svg/webp/avif`。 |
| `convert` | `ConvertOptions \| false` | `false` | 生成旁挂的 `.webp` / `.avif` 文件。见下表。 |
| `sizes` | `number[] \| boolean` | `false` | 生成宽度变体。`true` 表示 `[320, 640, 960, 1280]`；数组为自定义宽度。只生成小于原图宽度的尺寸，避免放大。 |
| `lqip` | `LqipOptions \| false` | `false` | 生成 `data:image/webp;base64,...` 占位图，写入清单；配合 `rewriteHtml` 才会注入页面。 |
| `rewriteHtml` | `boolean` | `false` | 把 HTML 中能匹配到清单的 `<img>` 改成 `<picture>` + `<source srcset>`，并注入 LQIP 背景。 |
| `include` | `string \| RegExp \| (string \| RegExp)[]` | 全部支持的图片 | 输出根目录相对路径。支持 glob：`*`、`**`、`?`、`[abc]`、`{a,b}`；前缀 `!` 表示排除。无 `/` 的模式也会匹配文件名。 |
| `exclude` | `string \| RegExp \| (string \| RegExp)[]` | 无 | 同上；命中的文件不处理。前缀 `!` 表示重新纳入。 |
| `cacheFile` | `string \| false` | `.viteauto-image-cache.json` | 缓存索引路径，绝对路径或相对 Vite `root`。`false` 关闭缓存。 |
| `verbose` | `boolean` | `false` | 打印逐文件明细。 |

### `ConvertOptions`

| 字段 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `to` | `('webp' \| 'avif')[]` | `['webp']` | 旁挂格式。 |
| `quality` | `number \| QualityMap` | 继承 `quality` | 旁挂文件的质量覆盖。 |
| `naming` | `'append' \| 'replace'` | `'append'` | `append` → `logo.png.webp`；`replace` → `logo.webp`。 |

### `LqipOptions`

| 字段 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `width` | `number` | `24` | 占位图宽度（像素）。 |
| `quality` | `number` | `30` | 占位图 WebP 质量。 |

## 扫描范围

只处理 `dist/` 下扩展名为 `png / jpg / jpeg / gif / svg / webp` 的文件，路径相对于输出根目录，使用 `/` 分隔。SVG 使用保守式文本精简（去注释、折叠空白），不重写路径与文本内容；`<metadata>` 元素仅在当前 `cleanMetadata` 为 `true` 时移除，设为 `false` 会保留。它也可以作为旁挂位图与变体的来源。

动画 GIF / WebP 会以 `animated: true` 解码，帧数与动画得以保留。

## 生成的文件

| 文件 | 触发条件 |
| --- | --- |
| `<name>.<ext>` | `compress` 且输出更小（原地覆盖，文件名与 hash 不变） |
| `<name>.<ext>.webp` / `.avif` | `convert`，`naming: 'append'` |
| `<name>.webp` / `.avif` | `convert`，`naming: 'replace'` |
| `<name>@320w.<ext>` 等 | `sizes`，原格式变体 |
| `<name>@320w.webp` 等 | `sizes` + `convert` |
| `<name>.srcset.json` | 存在旁挂文件、变体或 LQIP 时，逐图清单 |
| `image-manifest.json` | 输出根目录，清单汇总 |
| `<cacheFile>` 与同名无扩展名目录 | 缓存开启时 |

清单示例：

```json
{
  "src": "assets/hero.jpg",
  "widths": [320, 640, 960],
  "srcset": "assets/hero@320w.jpg 320w, assets/hero@640w.jpg 640w",
  "sources": {
    "original": "assets/hero@320w.jpg 320w, assets/hero@640w.jpg 640w",
    "webp": "assets/hero.jpg.webp 1200w, assets/hero@320w.webp 320w"
  },
  "lqip": "data:image/webp;base64,..."
}
```

所有路径相对输出根目录。HTML 改写时会再转换成相对当前 HTML 文件（或站点根目录）的路径。

## HTML 改写行为

- 跳过 `<!-- -->` 注释、`<script>` 与 `<style>` 内容。
- 跳过远程地址与 `data:` / `//` 开头的 `src`；`src` 中的百分号编码（如 `%20`）会先解码再匹配清单，便于处理原样复制的 `public/*.html`。
- 只有能在清单中找到的图片会被改写。
- 有旁挂格式时输出 `<picture>`，按 `avif`、`webp` 顺序插入 `<source>`；有变体时给内层 `<img>` 加 `srcset`。
- 如果作者已经写了 `<picture>`，不会重复嵌套：插件把自己的 `<source>` 插到该 `<picture>` 开头，原有 `<source>` 与 `<img>` 保持不动。
- LQIP 以 `style="background-image:url(data:…);background-size:cover;background-position:center"` 注入，不替换 `src`，因此无 JS 也能正常显示原图。已有 `style` 属性时前置保留原值。
- 每张 HTML 只在匹配到清单时写回，未匹配的 HTML 保持字节不变。
- 配置 Vite `base`（如 `/sub/`）时，匹配前会剥离 `src` 中的 base 前缀，生成的 srcset 会重新带上它；完整 URL 形式的 `base` 不会参与改写。

## 增量缓存

索引文件是 `.viteauto-image-cache.json`（可配置），结构为：

```json
{
  "version": 2,
  "fingerprint": "…",
  "entries": {
    "assets/hero.jpg": {
      "hash": "<sha256 of Vite output>",
      "outputs": ["assets/hero.jpg", "assets/hero.jpg.webp"],
      "blobs": [
        { "path": "assets/hero.jpg", "name": "<hash>/0.bin" },
        { "path": "assets/hero.jpg.webp", "name": "<hash>/1.bin" }
      ],
      "manifest": { "src": "assets/hero.jpg", "widths": [], "srcset": "", "sources": {} }
    }
  }
}
```

工作方式：

1. `closeBundle` 扫描输出目录，对每张图片计算 SHA-256。
2. 索引中的 `hash` 与当前文件一致时，从同名无扩展名缓存目录把 `blobs` 逐字节还原到 `dist/`，完全跳过 sharp。这一步是必要的：Vite 每次构建都会重新复制 `public/` 资源，单纯“不处理”会把未优化的原文件留在产物里。
3. 任一 blob 缺失或读取失败则回退为重新处理。
4. `fingerprint` 覆盖所有会改变输出或筛选范围的配置（含 `include`/`exclude`）；配置变更即整体失效。
5. 缓存按原子写（临时文件 + rename）落盘，索引只保留本次仍存在的图片。
6. 写入索引时会删除不再被引用的 blob 目录，避免缓存无限增长。
7. 缓存目录不在 `dist/` 内，建议加入 `.gitignore`：`.viteauto-image-cache.json` 与 `.viteauto-image-cache/`。

## sharp 与失败处理

`sharp` 同时列在 `peerDependencies` 与 `optionalDependencies`，通过动态 `import()` 加载，且被标记为 external（不会打进产物）。不可用时只警告一次，构建继续，产物保持 Vite 原样。单张图片处理失败也只警告并保留该文件，不会中断构建。

所有日志都带 `[viteauto-plugin-image]` 前缀；模块顶层没有副作用。

## 示例

零配置与安全档：

```ts
// examples/vite.config.zero.ts
import { defineConfig } from 'vite'
import { image } from 'viteauto-plugin-image'

export default defineConfig({ plugins: [image()] })
```

进阶配置见 `examples/vite.config.advanced.ts`：

```ts
import { defineConfig } from 'vite'
import { image } from 'viteauto-plugin-image'

export default defineConfig({
  plugins: [
    image({
      quality: { jpg: 84, png: 100, webp: 80 },
      convert: { to: ['webp', 'avif'], naming: 'append' },
      sizes: true,
      lqip: { width: 24, quality: 30 },
      rewriteHtml: true,
      include: ['**/*.{png,jpg,jpeg,webp}'],
      exclude: ['**/icons/**', '**/*.gif'],
      cacheFile: '.viteauto-image-cache.json',
      verbose: true,
    }),
  ],
})
```
