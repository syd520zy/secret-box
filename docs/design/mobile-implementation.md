# APP 设计落地说明

前端仍使用 uni-app / Vue 3 / TypeScript，后端接口保持不变。当前呈现为手机 APP 布局的 H5；本次没有生成 Android/iOS 原生安装包。

## 入口

真实应用：`http://localhost:5173/#/pages/home/home`。
登录页：`http://localhost:5173/#/pages/login/login`，有有效会话时会按原逻辑进入首页。

## 结构

- `AppIcon.vue`：统一 Phosphor 图标映射。
- `AppHeader.vue`：手机返回栏。
- `AppNav.vue`：资料 / 提醒 / 家庭 / 我的；编辑页离开前有未保存确认。
- `styles.css`：移动端视觉 token、卡片、表单、导航与各业务页面样式。
- 插画保存在 `frontend/src/static/design/`，由构建系统打包。

## 独立生成素材

使用内置 image_gen，根据六屏设计稿生成，不是从整张图裁出 UI。

1. `vault-hero.png`：3:1 墨绿背景，右侧暖金色文件夹、奶油色纸张、小锁与鼠尾草绿叶片；左侧留干净空间供实际 UI 文本覆盖；无文字。
2. `family-card.png`：3:1 浅鼠尾草与奶油色背景，右侧信封、金色爱心和叶片，左侧保留实时文案空间；无文字。
3. `calendar.png`：4:3 奶油色翻页日历，暖金装订、鼠尾草绿叶片，米白背景；无文字或数字。

以上提示词均要求匹配参考稿的温暖、私密、轻纸张插画风格。

## 验收

根目录 `design-qa.md` 为验收记录。真实浏览器截图及六屏并排对比位于 `docs/evidence/app-mobile/`。截图只包含独立测试环境的虚构数据。

代码尚未提交或推送，保留在当前 `zhaoyue` 工作区。
