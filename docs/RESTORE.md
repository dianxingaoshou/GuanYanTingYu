# 安装和还原说明

[教师阅览指南](TEACHER.md) · [复算论文表格](../research/paper/README.md) · [项目首页](../README.md)

**只看论文和演示可停在第一节。** 桌面基础环境、真实识别模型、语音朗读包、在线对话均按需准备。已有可运行环境时，先核对当前目录和文件，避免重复安装或复制。

## 不安装模型就能做的事

- **离线演示**　从 `main` 下载[互动演示单文件](../答辩材料/观颜听语-离线互动演示.html)，用新版 Edge 或 Chrome 打开。选「查看整段结果 → 一键调节与复测 → 沉浸陪伴」体验语音回放。[算法评估页](../答辩材料/观颜听语-算法评估.html)可独立使用。两个文件都不连接外部服务。
- **复核算法**　下载整个仓库后，在根目录运行 `py -3.12 -S -m scripts.check_release`。该命令只读校验 6 条原片、分支分数、评估汇总和模型参数。详见[实验复现说明](EVALUATION.md)。
- **复核论文扩展表和调节逻辑**　运行 `py -3.12 -B -S -m docs.verify_paper` 和 `node research/paper/check-regulation.mjs --verify`。这两项分别需要 Python 3.12 和 Node.js 22 或更新版本。
- **回到升级前**　[原版源码和课堂样例](https://github.com/dianxingaoshou/GuanYanTingYu/tree/v1.0.0-demo) 保留在独立标签中。

## 先运行桌面程序

Windows x64，Python 3.12。建议在解压或克隆出的仓库根目录使用 PowerShell。直接聊天、主动填写、档案、调节练习和复测可独立运行。DeepSeek 本机网关需要 Node.js，建议 Node 22 或更新版本。以下命令不安装整套深度学习模型。

```powershell
py -3.12 -m venv .venv
& .\.venv\Scripts\python.exe -m pip install -r requirements-base.txt
.\start.cmd
```

`start.cmd --demo` 直达演示中心。可以播放六条课堂样例、逐步展示 C2 复核、在算法评估页做实验，或用「语音实测」观看合成发言与真实推理回放。基础桌面环境下，沉浸式语音的现场识别仍需下文模型。没有独立 GPU 的教室电脑可用答辩包里的离线语音样例。

## 还原原开发机配置

| 资源 | 位置与用途 |
| --- | --- |
| 桌面宿主 | 原机把此项目放在同级目录「人工智能」旁边，已有环境由 `start.cmd` 自动识别。也可以将本项目作为独立根目录准备 `.venv`、`models` 和 `.runtime`。 |
| C2 | 冻结策略在 `emotion_assistant/c2`。原分类头、教师融合参数与三份模型清单在 `research/runtime`。下载或复制基础权重并还原 Python 环境后可运行现场识别。 |
| 语音 | `regulation/src/media` 包含音乐、合成样例和引导音频，署名见 [音频说明](../regulation/src/media/CREDITS.md)。本地动态朗读可按 [Serena 说明](../regulation/voice-kit/README.md) 准备，缺少时会尝试系统中文语音。 |
| 演示中心 | `data/demo` 含六组同名媒体及经核验的 JSON。也可用 [主说明中的复算命令](../README.md#实测与回放) 从原实验封存输出重新生成。 |
| 课堂材料 | `答辩材料` 含两个单文件 HTML、四段视频、一条回复音频、双页速查和 Markdown、两组 PDF 和 CSV 报告。HTML 需下载到本机再用浏览器打开。 |
| 联网对话 | 从「直接聊聊 → 连接 DeepSeek」本次输入密钥。也可参考 `regulation/.env.example` 自行配置。不要将密钥、会话数据库或个人档案提交到 Git。 |

原机可在项目上级目录使用「启动观颜听语.cmd」和「答辩演示.cmd」。它们分别等价于在项目内运行 `start.cmd` 和 `start.cmd --demo`。

## 需要现场推理时

**原电脑已能识别时可跳过安装。** 只检查模型文件时，在仓库根目录运行 `python -m scripts.prepare_c2`。无参数时会检查当前程序选用的模型根目录，不下载、不改写。原机默认使用同级「人工智能」中的环境。迁移到新电脑时，建议先按前文准备干净的 `.venv`，然后在仓库根目录执行以下步骤。

### 1. 还原模型文件

如果已有环境，先执行下列只读检查。使用原机共享环境时省略 `--root .`。看到 43/43 可以跳过模型文件还原。此检查只核对文件内容，未加载 GPU 或重新推理。

```powershell
py -3.12 -B -S -m scripts.prepare_c2 --root .
```

新机需要准备现场推理时，下面两种方式只选一种。`--root .` 指向新项目，`--source` 指向包含 `models` 和 `.runtime` 的原机模型根目录。方式 A 会在目标目录复制缺少的文件，同样会占用磁盘。方式 B 从上游取齐最多约 14.4 GB 的基础模型文件，此外还需预留 Python 环境和安装缓存的空间。

```powershell
# A. 已持有原机环境
& .\.venv\Scripts\python.exe -m scripts.prepare_c2 --root . --source "..\人工智能"

# B. 也可按已固定的版本从上游下载，外部模型文件约 14.4 GB
& .\.venv\Scripts\python.exe -m scripts.prepare_c2 --root . --download
```

仅还原随项目打包的两份参数和三份清单可以使用 `--bundled`。项目内的[文件索引](../research/runtime/index.json)包含目标位置、大小、SHA-256 和外部来源。复制与下载会跳过已通过校验的文件，保留并报告不一致的旧文件。下载中断后，重跑同一命令可复用已完成的文件。服务器支持分段请求时会从同版本的 `.part` 临时文件续传，不支持时重新下载当前文件。新文件通过长度及摘要校验才会安装。

Light-MER 使用原 Stage 2 模型和固定版本配置。Qwen2.5-Omni-3B 使用识别分支所需的两个权重分片及配置。项目保留原实验的魔搭版本清单，下载地址使用文件摘要相同的 Hugging Face 版本。第三个语音生成分片不参与 C2 识别。Serena 朗读另用独立语音包。模型参数恢复后，用 `python -m scripts.prepare_c2 --root .` 检查全部 43 个文件。

### 2. 分开准备桌面与 CUDA 环境

原机使用 Windows x64、Python 3.12 和支持 CUDA 的 NVIDIA 显卡。以下为原机关键依赖组合。声画预处理要用到桌面环境的 FunASR、SentencePiece 和 OpenCV。教师进程单独使用 GPU 版 PyTorch 和 ONNX Runtime。请在新环境使用这些命令，避免覆盖正在工作的旧环境。

```powershell
$app = ".\.venv\Scripts\python.exe"
& $app -m pip install -r requirements-base.txt -r requirements-models.txt sentencepiece==0.2.3
py -3.12 -m venv .runtime\chsims-teacher\venv
$gpu = ".\.runtime\chsims-teacher\venv\Scripts\python.exe"
& $gpu -m pip install torch==2.8.0 torchvision==0.23.0 torchaudio==2.8.0 --index-url https://download.pytorch.org/whl/cu128
& $gpu -m pip install -r requirements-c2.txt
& $gpu -m pip install --no-deps --target .runtime\chsims-teacher\ocr rapidocr-onnxruntime==1.4.4 pyclipper==1.3.0.post6 shapely==2.1.2
& $gpu -c "import torch; print(torch.cuda.is_available(), torch.version.cuda)"
```

原机还在 `.runtime/model-deps` 追加 PEFT、SoundFile 和 soxr 搜索路径。新环境的依赖表把这些包装到教师环境中。原机已经安装好的目录可继续复用。GPU 驱动、设备内存和 Python 包的兼容性会影响运行。在新机上应以实际推理验证为准。

### 3. 从识别测到调节

```powershell
& $app -m scripts.check_chat --inference
& $app -m scripts.prepare_serena --gpu vulkan
& $app -m scripts.check_mic --immersive
```

第一项用「入伏之前」真的转写、推理，再通过测试网关检查调节与复测。第二项按需下载本机 Serena 语音包，约 2.4 GB。第三项用合成发言检查沉浸式语音，不会打开真人麦克风。两项检查均不需要 DeepSeek 密钥。真实在线对话需在桌面程序中另行授权。

## 版本留存

`v1.0.0` 为原始源码快照。`v1.0.0-demo` 是加入课堂数据后的完整快照，两个标签都保留了新增评估中心、决策可视化和沉浸式语音前的代码。`v1.1.0` 收录这三项功能、公开复算数据和更新后的课堂材料。按标签单独克隆可以和后续版本并排使用。

```powershell
git clone --branch v1.0.0-demo --single-branch https://github.com/dianxingaoshou/GuanYanTingYu.git GuanYanTingYu-v1
```

情绪调节部分基于 [emotion-regulation-studio](https://github.com/li-111111/emotion-regulation-studio/tree/deac0fdc3a5dc4855098f31f7cea58b50f676b93)，本仓库保留其原始说明和媒体署名。使用各数据集、音频和模型时请分别遵循来源方条件。
