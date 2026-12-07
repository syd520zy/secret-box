# 1 核 1GB 服务器资源评估

2026-12-07 更新：以下为旧服务器 OCR 架构的历史测量。当前 OCR/备份加解密在设备运行，0856 云端密文业务负载、CPU/内存限制及边界见 [安全阶段实测](security-acceptance.md#甲骨文-0856-隔离测试)。不要用下方旧接口/线程结论替代当前结果。

日期：2026-12-02。结论：个人或家庭低并发的信息管理，可以把 1 核 1GB 的精简 Linux 主机作为部署候选。使用已构建的 H5 静态文件、一个 Uvicorn worker 和 SQLite。OCR 单任务、单线程执行。资源可行不代表当前版本已通过公网安全验收；正式账户体系和其他计划项仍未完成。

## 实测方法与边界

在当前 Windows 开发机上，使用 Python 3.12 虚拟环境，把独立测试进程的 CPU 亲和性限制为一个逻辑 CPU。所有资料均在自动清理的临时目录中生成，不读取真实资料。未设置 1GB 内存硬限制，未在目标 Linux 云主机运行，也未包含操作系统、反向代理和其他服务的内存。

复现命令（需要开发测试依赖，包括 httpx 和 Pillow）：

```powershell
python backend/tests/profile_resources.py --ocr
```

脚本创建 1000 条约 1KB 的模拟笔记，连续读取完整列表 10 次；OCR 使用生成的 1280×800、8 行英文模拟图片。此测试不代表身份证识别准确率，也不是最大尺寸图片或并发压测。

## 结果

| 场景 | 结果 |
| --- | --- |
| 后端导入后 | 约 76MB RSS |
| 1000 条资料及列表请求后 | 约 96MB RSS，进程峰值约 99MB |
| 列表读取，优化前 | 2826～2986ms |
| 列表读取，分批查询优化后 | 305～331ms |
| OCR 默认线程配置，首次/再次 | 39.45s / 23.88s |
| OCR 单线程配置，首次/再次 | 2.97s / 2.19s |
| 单线程 OCR 后 | 约 215MB RSS，进程累计峰值约 377MB |

列表优化将每条资料单独读取附件和共享信息，改为每批最多 400 条的集中读取，保留原有权限和响应格式。OCR 线程数设为 1，避免在少量 CPU 配额下创建过多计算线程。

RSS 不是整台服务器的内存。1GB 方案还要给系统、HTTPS 入口、上传临时文件和峰值请求留空间。其他图片、Linux 内存分配器、云主机 CPU 和磁盘性能都会改变结果，因此这里不承诺任意场景不超内存。

## 部署时的资源约束

1. 前端在开发机或 CI 构建，部署 `frontend/dist/build/h5` 静态产物。生产服务器不运行 Vite 开发服务器，不必安装 Node.js。
2. 后端先用一个 worker，不使用 `--reload`。多 worker 会分别保有 Python 进程和 OCR 模型，内存会增加。
3. SQLite 与数据放在持久化磁盘，不另起 PostgreSQL、Redis；避免在 1GB 主机上叠加完整运维面板和构建服务。
4. 运行依赖使用 `backend/requirements-runtime.txt`；测试与资源脚本仍使用完整的 `backend/requirements.txt`。
5. `SECRET_APP_OCR_THREADS` 默认 1；同时只处理一个 OCR 请求，其余请求返回 429，请用户稍后重试。图片最大 10MB、1200 万像素；这些上限不能代替最大图片实测。
6. OCR 客户端超时为 120 秒，普通 API 请求仍为 15 秒。反向代理如启用，也需为 OCR 设置匹配的超时和请求体大小。
7. 正式上线前在目标主机重跑脚本和实际图片流程，查看整机可用内存、OOM 记录和请求耗时。若还同时运行其他服务、频繁批量识别或处理大附件，选择更大内存或拆分 OCR。

候选后端启动方式（仅描述进程参数，不是已执行的服务器部署）：

```sh
SECRET_APP_DATA_DIR=/srv/secret-box/data SECRET_APP_OCR_THREADS=1 \
  python -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000 --workers 1
```

HTTPS 入口、系统服务、证书、备份和账户安全配置需要在确定部署环境后补齐。当前评估没有更改任何远端服务器，也没有开放公网端口。

## 新增备份功能的资源边界

信息管理后续增加了便携加密备份：采用逐附件处理，同一进程的备份生成/校验/导入互斥；单附件 10MB、容器 512MB、明文清单 4MB。该约束用于控制资源增长，尚未在 1GB Linux 目标机上实测新增备份流程的峰值。部署时还需给加密暂存、上传和导出容器预留磁盘空间；本节前面的旧测量值不作为新增备份功能的资源测量。

## 参考

- [FastAPI 部署与内存说明](https://fastapi.tiangolo.com/deployment/concepts/)
- [ONNX Runtime CPU 线程管理](https://onnxruntime.ai/docs/performance/tune-performance/threading.html)
- [RapidOCR 参数说明](https://github.com/RapidAI/RapidOCRDocs/blob/main/docs/install_usage/rapidocr/parameters.en.md)
