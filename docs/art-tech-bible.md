# 《青岚浮屿》美术与技术圣经（Art & Tech Bible v1.0）

- **项目**：《青岚浮屿》（Qinglan Floating Isles）
- **引擎**：Three.js 0.187.0 (WebGL2 Forward) + Rapier3D (`@dimforge/rapier3d-compat` 0.21.0) + Vite 8 + TypeScript
- **资产管线**：Blender 5.2.1 LTS 参数化/精细建模 GLB + Poly Haven CC0 HDRI + 自研 Stylized Toon-PBR / 活世界 Shader
- **定位**：90 秒云海浮岛滑翔垂直切片（跑跳攀爬 + 热气流滑翔 + 转水车风阀贯通悬瀑 + 18 枚风鸣片 + 司风古塔登顶巡礼）

---

## 1. 核心视觉命题（60 / 30 / 10 色板契约）

> 一句话命题：**晴朗午后斜阳下的东方云海浮岛——明快通透、草浪青翠、远塔黛青、朱砂点睛、绝不泛白。**

| 角色 | 比例 | 主色 Hex | 职责 |
|---|---|---|---|
| **主色（天海与草崖）** | 60% | 天穹 `#1E6FA8 → #64B5D9 → #DDF0EA`；草海 `#226A4F → #3CA36A → #9ED65D` | 建立明快开放感与冷暖景深层次 |
| **辅色（岩崖、云影与古建）** | 30% | 浮崖青灰 `#546874`；阴面岩蓝 `#364A5B`；杉木栈道 `#9C6B43`；云海暖顶 `#ECE8DF` / 冷影 `#7A9EBD` | 锚定体量感、材质区分与阴面暗部 |
| **点缀色（主角、机关与风道）** | 10% | 阿鸢朱砂围巾 `#D8432E`；竹鸢暖绢 `#F2E3BE`；热气流/水阀玉青 `#24D6C0`；风鸣金铃 `#F4B844` | 1 秒可辨的视线锚点与玩法功能信号 |

---

## 2. 渲染与亮度硬红线（杜绝《紫微归墟》过曝事故）

- `renderer.toneMapping = THREE.ACESFilmicToneMapping`
- `renderer.toneMappingExposure = 0.96`
- `renderer.outputColorSpace = THREE.SRGBColorSpace`
- **选择性泛光（Selective Bloom）**：`UnrealBloomPass` 参数锁定 `threshold = 1.18`, `strength = 0.26`, `radius = 0.42`。普通表面亮度严格 ≤ 0.95，**仅**风阀符文、风鸣片、风铃加速环与石灯焰心通过 `emissiveIntensity >= 1.8` 触发柔和辉光。
- **太阳光与冷暖比**：
  - 主太阳方向光：暖午后金白 `#FFF0D4`，强度 `2.45`，方向 `normalize(0.55, 0.72, 0.42)`，投射 `2048×2048` 跟随式 PCFSoft 软阴影（草海只接收不投射）。
  - 半球天光：天蓝 `#7AC2E8` / 地面暖苔 `#4E6B55`，强度 `0.65`。
  - 环境反射：Poly Haven CC0 `kloofendal_48d_partly_cloudy_1k.hdr`（`envMapIntensity = 0.45`，禁止拉爆洗平暗部）。
- **DSH C3 量化门禁**：
  - 主画面近白像素（sRGB Y ≥ 235）**≤ 5%**
  - 平均亮度控制在 `95–155 / 255`（明快晴空但不刺眼）
  - 色彩饱和度均值 ≥ `0.22`（杜绝灰白发粉）

---

## 3. 世界空间与 90 秒垂直切片坐标契约（Y-Up，米制）

| 区域 | 世界坐标中心 `(X, Y, Z)` | 高度 / 尺寸 | 玩法节拍 |
|---|---|---|---|
| **云海基底** | `(0, -14, -20)` | 480m × 480m（3 层视差） | 视觉深渊与云海翻涌，跌落自动乘风托回最近检查点 |
| **岛 1 · 迎风坪（起点）** | `(0, 0, 42)` | R ≈ 22m，高差 0→5.5m | 开场 3 秒远眺古塔；交互草海；浅水涟漪池 `(6, 0.35, 36)`；青石拱桥与悬崖起跳台 `(0, 4.5, 22)` |
| **风道峡谷 #1** | `(0, 2→14, 14→-2)` | 间距 24m | 展翼滑翔 + 热气流柱 #1 `(0, -2, 11)`（升力至 Y=14）+ 空中风鸣片 |
| **岛 2 · 悬木栈道与水车崖** | `(-2, 8→21, -22)` | 双层浮岛，下台 Y=9，顶台 Y=21 | **双路线选择**：① 峭壁白粉岩壁 + 悬木脚手架攀爬（消耗气韵，藏 3 枚风鸣片与古碑）；② 右侧绕崖热气流滑翔风道 |
| **核心机关 · 水车风阀与悬瀑** | 水车 `(-7.5, 21.8, -22.5)`；风阀 `(-2.5, 21.0, -21.0)`；瀑口 `(-6.5, 21.0, -32.5)` | 悬瀑落差 32m | `E` 转动铜风阀 2.5s → 水车轰鸣旋转 → 石渠涌水化作巨型悬瀑 + 彩虹 + 觉醒大热气流与 3 道风铃加速环 + 驱散主塔锁岛云障 |
| **岛 3 · 司风古塔巅** | `(0, 31, -78)` | R ≈ 20m，古塔高 26m | 穿越瀑雾彩虹与风铃环登顶；敲响古塔风钟完成 90 秒核心循环并解锁高空环岛滑翔巡礼 |

---

## 4. 确定性测试与协同审核契约（`window.__QINGLAN__`）

为便于 Hermes 独立审核与 DSH 批量像素复盘，运行时暴露全局只读/测试钩子 `window.__QINGLAN__`：
- `startGame()`：跳过标题直接进入实玩态
- `setCameraShot(name)`：切换至 8 个固定验收机位（`title` / `lookdev_hero` / `isle1_meadow` / `pool_ripples` / `glide_chasm` / `climb_scaffold` / `waterwheel_pre` / `waterfall_active` / `pagoda_summit` / `ayuan_closeup`）
- `teleport(preset)`：瞬移主角至对应里程碑状态（含测试态开关如 `activateWaterfall(true)`、`setGliding(true)`）
- `getTelemetry()`：返回 FPS、Draw Calls、Triangles、Player Position、State、Stamina、Chimes Collected、Waterfall Flow、Console Errors 计数
