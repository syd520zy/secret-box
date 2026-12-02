# 信息管理阶段最终验收

日期：2026-12-02。工作分支：`develop`，基于已推送阶段提交 `01db5a1` 继续开发。此次结果位于工作区，没有自行 commit 或 push。

## 自动化与构建

| 检查 | 实际结果 |
| --- | --- |
| `python -m pytest backend/tests -q` | 28 passed / 4 skipped，跳过项为旧无登录 MVP 接口 |
| `npm test --prefix frontend` | 37 passed，执行实际页面脚本和请求模块，使用模拟 API 注入故障 |
| `npm run build:h5 --prefix frontend` | 通过 |
| `npx --prefix frontend tsc --noEmit -p frontend/tsconfig.json` | 通过；普通 tsc 不替代 Vue 模板完整类型检查 |
| `git diff --check` | 通过，仅有 Windows 换行转换提示 |

本机 Python 使用已有虚拟环境 `D:\workspace\python\workspace\secretApp-test\.venv\Scripts\python.exe`；前端复用既有依赖。测试与浏览器操作均使用隔离模拟数据，未导入用户真实私密资料。

## 场景结果

| 计划场景 | 验证方法与结果 |
| --- | --- |
| 1. 新账户与空资料库 | 浏览器首次初始化和一次性邀请码加入均进入空资料库；旧账户重启不重置、修改密码撤销全部旧会话由 API 回归验证 |
| 2. 账号生成、搜索、验证、复制、改名 | 既有浏览器密码生成/复制新建记录；本轮补识别字段搜索和排除隐藏内容，恢复后修改标题再验证密码不丢；剪贴板拒绝有反馈 |
| 3. 证件 OCR、手工修正、取消编辑 | 测试覆盖只保留手填字段、OCR 失败仍可保存和取消不误删原附件；OCR 本地识别能力保留，未声称每种真实证件均识别正确 |
| 4. 保单、PDF 与多条提醒 | 实际浏览器上传 PDF/TXT、为同一保单维护两条提醒，编辑第二条不影响第一条；恢复文件逐字节一致 |
| 5. 银行卡与隐藏自定义字段 | 浏览器默认掩码、验证显示、离页隐藏；七类模板逐字段保存的页面脚本测试通过 |
| 6. 文件夹、收藏与组合查找 | P3 浏览器完成新增/改名/删除文件夹、收藏、组合筛选；1,000 条模拟资料结果计数一致；新增账号/平台/持有人等识别字段搜索 |
| 7. 批量归档、恢复、永久删除 | P3 浏览器归档/恢复三条、批量删除七条、单条永久删除及清空；文件/关联清理、越权拒绝与延迟创建请求不得重建已删除资料由 API 回归验证 |
| 8. 家庭授权与撤销 | 浏览器生成邀请码、加入、按条授权只读、接收方看到来源与只读且无编辑/删除入口、所有者键盘撤销；随后原接收方的资料和两个附件接口均返回 403。查看/编辑能力及越权更新由接口测试覆盖 |
| 9. 保存中断与单文件重试 | 浏览器在 XHR 请求层对第二个附件注入错误事件：第一文件成功、第二文件显示失败；单独重试后保存得到一条资料和两个附件。属于故障注入，不是断开真实 Wi-Fi；请求丢失去重另有自动化测试 |
| 10. 完整备份恢复 | 浏览器导出、错误口令、预览、导入到受邀空账户，实际恢复 9 条资料、2 个附件、5 条提醒。另在不同数据目录/密钥的空环境自动恢复，核对密码、自定义字段、附件字节、收藏、文件夹、归档/回收站和提醒；损坏包不写资料，写入失败可回滚，同预览重试不重复 |
| 11. 手机/PC 与异常/长内容 | 浏览器设备调试、横竖屏和缩小键盘可视区；七类实际完整数据编辑保存，长笔记/长文件夹名/长列表，Tab/Enter/Escape、焦点回归、连接失败与会话失效反馈通过 |

## 浏览器设备调试的范围

用户提出使用浏览器调试功能完成移动端验收，本轮据此执行，不再以连接真实设备为前置条件。

- iPhone 15 预设：393×852、触点数 5、`pointer: coarse`；另检查 390×844、768×1024、1440×1000。
- 在页面 DOM 上派发触摸开始/结束及兼容点击序列，验证筛选与保存动作。部分 Orca 自动点击在移动模式下没有触发，使用明确的事件序列或键盘操作复核，没有将工具的点击成功回执直接当作业务成功。
- 输入聚焦后把可视高度缩小到 430px 模拟键盘遮挡。曾发现备注框下沿超出视口，修复后备注框位于约 151～279px，完整可见，并完成保存。
- 844×390 横屏无横向溢出；720px CSS 宽度检查桌面放大的等效响应式布局。
- 75 字符文件夹名曾撑宽页面，修复后 390/768/1440px 的 `scrollWidth` 均未超过有效视口宽度。长笔记详情增加顶部编辑入口。
- 最终重新加载 1,000 条隔离模拟资料，1,000 行均具有键盘按钮语义；列表请求一次约 224ms，账号识别字段搜索得到 1 条、密码内容搜索得到 0 条。新增控件只处理新增 DOM 子树，避免长列表反复扫描整个容器；该单次本机请求耗时不是 1 核 1GB 部署测量。
- 真实 Android/iOS 系统键盘、Safari 引擎、系统剪贴板权限弹窗和原生安装包未测试。此记录也不宣称 WCAG 完整合规或无障碍认证。

## 证据与交付边界

恢复字段/附件核对见 [restore-verification.json](evidence/final/restore-verification.json)，撤销访问检查见 [sharing-verification.json](evidence/final/sharing-verification.json)。截图使用模拟账户、测试卡号、模拟证件和示例文件。

- [桌面资料库](evidence/final/library-desktop.png)、[手机资料库](evidence/final/library-mobile.png)
- [备份预览](evidence/final/backup-preview.png)、[恢复结果](evidence/final/backup-restored.png)
- [家庭共享](evidence/final/family-overview.png)、[手机只读权限](evidence/final/sharing-readonly-mobile.png)
- [模拟键盘后的输入布局](evidence/final/mobile-keyboard-layout.png)、[手机横屏](evidence/final/mobile-landscape.png)
- [长文件夹名手机布局](evidence/final/long-folder-mobile.png)、[桌面布局](evidence/final/long-folder-desktop.png)、[平板布局](evidence/final/tablet-layout.png)
- [第二附件失败](evidence/final/upload-interruption.png)、[单文件重试后恢复](evidence/final/upload-recovered.png)

信息管理功能与本轮浏览器验收已完成。传承触发与投递、原生 App、跨设备同步、HTTPS/公网部署、端到端加密架构仍按原计划独立处理。当前源码的服务端密钥和运行服务可以解密资料，不宣传为零知识托管。

仓库保留未被当前 `pages.json` 注册的旧 `pages/index/index.vue`；本轮未删改该旧页面，以免将历史代码清理混入功能交付。
