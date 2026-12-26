# 青岚浮屿（Qinglan Floating Isles）

云海浮岛与竹鸢滑翔 3D 主角冒险游戏（90 秒垂直切片）。

## 快速启动

```bash
npm run dev      # 开发模式 (http://127.0.0.1:5178)
npm run build    # TypeScript 类型检查 + 生产构建
npm run preview  # 预览生产构建 (http://127.0.0.1:4178)
```

## 重新生成 Blender 5.2.1 英雄资产

```bash
blender -b --factory-startup -P scripts/blender/build_assets.py
```

## 自动化视觉与玩法验收

```bash
# 启动 preview 后运行：
node scripts/qa_capture.mjs
python3 scripts/qa_analyze.py
```

## 操作说明

- `WASD` / 方向键：移动
- `Space`：跳跃（空中再次按 `Space` 展开/收起竹鸢滑翔）
- `Shift`：疾跑（消耗气韵）
- `E`：靠近铜风阀按住转动以贯通悬瀑 / 登顶敲响司风古塔风钟
- 鼠标拖动：环视视角
- `Esc`：暂停菜单（切换画质、减弱晃动、静音、重开）
- `R`：快速重开 / `M`：静音切换

## 许可与资产溯源

- 全部 7 个 3D 英雄模型（`public/assets/models/*.glb`）均由 `scripts/blender/build_assets.py` 在本地 Blender 5.2.1 LTS 原创生成。
- 环境贴图 `public/assets/env/kloofendal_48d_partly_cloudy_1k.hdr` 来自 Poly Haven（CC0-1.0）。
- 全部音频由 Web Audio API 实时程序化合成，无外部版权采样依赖。
