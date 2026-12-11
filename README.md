# viteauto-plugin-image

完全自包含的 Vite 构建期图片优化插件，不依赖也不导入任何 `@viteauto/*` 包。零配置时它只做两件事：压缩 `dist/` 下的图片，并清除 EXIF / ICC / GPS 元数据。文件名和 hash 保持不变，未变化的图片会被跳过。

## 安装

```bash
npm install -D viteauto-plugin-image
```

## 零配置用法

```ts
// vite.config.ts
import { defineConfig } from 'vite'
import { image } from 'viteauto-plugin-image'

export default defineConfig({
  plugins: [image()],
})
```

`sharp` 是可选依赖：不可用时插件只打印一次警告并安全跳过，不会中断构建。

完整配置项、缓存机制与进阶用法见 [docs/configuration.md](docs/configuration.md)。

## 贡献者

[科技酱](https://github.com/techjiang)
