# 安装和还原说明

## 先运行桌面程序

Windows x64，Python 3.12。建议在解压或克隆出的仓库根目录使用 PowerShell。直接聊天、主动填写、档案、调节练习和复测可独立运行。DeepSeek 本机网关需要 Node.js，建议 Node 22 或更新版本。以下命令不安装整套深度学习模型。

```powershell
py -3.12 -m venv .venv
& .\.venv\Scripts\python.exe -m pip install -r requirements-base.txt
.\start.cmd
```

`start.cmd --demo` 直达演示中心。含数据的版本可以播放六条课堂样例，用「语音实测」观看合成发言与真实推理回放。程序里的本机模型检查会提示缺失的依赖，读不到样例时不会伪造识别结果。

## 还原原开发机配置

| 资源 | 位置与用途 |
| --- | --- |
| 桌面宿主 | 原机把此项目放在同级目录「人工智能」旁边，已有环境由 `start.cmd` 自动识别。也可以将本项目作为独立根目录准备 `.venv`、`models` 和 `.runtime`。 |
| C2 | 冻结策略与推理逻辑在 `emotion_assistant/c2`。本机真实推理还需要原机器的 `models`、`.runtime/light-mer-stage2`、`.runtime/chsims-teacher`、`.runtime/model-deps` 等模型环境，按原目录结构还原。只有基础依赖时无法运行完整识别。 |
| 语音 | `regulation/src/media` 包含音乐、合成样例和引导音频，署名见 [音频说明](../regulation/src/media/CREDITS.md)。本地动态朗读可按 [Serena 说明](../regulation/voice-kit/README.md) 准备，缺少时会尝试系统中文语音。 |
| 演示中心 | `data/demo` 含六组同名媒体及经核验的 JSON。也可用 [主说明中的复算命令](../README.md#实测与回放) 从原实验封存输出重新生成。 |
| 课堂材料 | `答辩材料` 含自带样例的离线 HTML、录屏、语音实测和速查。离线 HTML 需下载到本机再用浏览器打开。 |
| 联网对话 | 从「直接聊聊 → 连接 DeepSeek」本次输入密钥。也可参考 `regulation/.env.example` 自行配置。不要将密钥、会话数据库或个人档案提交到 Git。 |

原机可在项目上级目录使用「启动观颜听语.cmd」和「答辩演示.cmd」。它们分别等价于在项目内运行 `start.cmd` 和 `start.cmd --demo`。

## 版本留存

`v1.0.0` 为原始源码快照。`v1.0.0-demo` 是加入课堂数据后的完整快照，两个标签都保留了新增评估中心、决策可视化和沉浸式语音前的代码。按标签单独克隆可以和后续版本并排使用。

```powershell
git clone --branch v1.0.0-demo --single-branch https://github.com/dianxingaoshou/GuanYanTingYu.git GuanYanTingYu-v1
```

情绪调节部分基于 [emotion-regulation-studio](https://github.com/li-111111/emotion-regulation-studio/tree/deac0fdc3a5dc4855098f31f7cea58b50f676b93)，本仓库保留其原始说明和媒体署名。使用各数据集、音频和模型时请分别遵循来源方条件。
